import { createHmac, timingSafeEqual } from "node:crypto";
import { Resend } from "resend";
import { z } from "zod";
import type { InboundInput } from "../services/workflow";
import { ServiceError } from "../services/workflow";

/**
 * Inbound webhook adapters. Two signed formats are accepted:
 *  1. Resend inbound (`email.received`), signed with Svix headers (svix-id / svix-timestamp / svix-signature).
 *     The full body is fetched from Resend's Receiving API.
 *  2. A provider-neutral JSON payload signed with HMAC-SHA256 in `x-glowleaf-signature: sha256=<hex>`,
 *     so any other email service (or a forwarding script) can be plugged in.
 */

export const GenericInboundSchema = z.object({
  from: z.string().min(3).max(320),
  subject: z.string().max(1000).default(""),
  text: z.string().max(100000),
  messageId: z.string().max(998).nullish(),
  inReplyTo: z.string().max(998).nullish(),
  references: z.union([z.array(z.string().max(998)).max(100), z.string().max(20000)]).nullish(),
  receivedAt: z.string().max(64).nullish(),
});

export function hmacSignature(secret: string, rawBody: string) {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

function splitRefs(v: string | string[] | null | undefined): string[] {
  if (!v) return [];
  const list = Array.isArray(v) ? v : v.split(/\s+/);
  return list.map((s) => s.trim()).filter(Boolean);
}

function header(headers: Record<string, string> | null | undefined, name: string): string | null {
  if (!headers) return null;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : null;
}

export async function parseInboundRequest(rawBody: string, headers: Headers, secret: string, resendApiKey: string | undefined): Promise<InboundInput | { ignored: string }> {
  const svixId = headers.get("svix-id");
  if (svixId) {
    if (!resendApiKey) throw new ServiceError(503, "EMAIL_NOT_CONFIGURED", "RESEND_API_KEY is required to receive Resend inbound email.");
    const resend = new Resend(resendApiKey);
    let evt: { type: string; data?: { email_id?: string } };
    try {
      evt = resend.webhooks.verify({
        payload: rawBody,
        headers: { id: svixId, timestamp: headers.get("svix-timestamp") ?? "", signature: headers.get("svix-signature") ?? "" },
        webhookSecret: secret,
      }) as typeof evt;
    } catch {
      throw new ServiceError(401, "INVALID_SIGNATURE", "Webhook signature verification failed.");
    }
    if (evt.type !== "email.received") return { ignored: `Event type ${evt.type} is not an inbound email.` };
    const emailId = evt.data?.email_id;
    if (!emailId) throw new ServiceError(400, "INVALID_PAYLOAD", "email.received event has no email_id.");
    const { data, error } = await resend.emails.receiving.get(emailId);
    if (error || !data) throw new ServiceError(502, "PROVIDER_ERROR", "Could not fetch the received email from Resend; the webhook will be retried.");
    return {
      provider: "resend",
      providerMessageId: data.message_id || emailId,
      from: data.from,
      subject: data.subject ?? "",
      text: data.text ?? (data.html ? data.html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ") : ""),
      inReplyTo: header(data.headers, "in-reply-to"),
      references: splitRefs(header(data.headers, "references")),
      receivedAt: data.created_at,
    };
  }

  const sig = headers.get("x-glowleaf-signature") ?? "";
  const expected = hmacSignature(secret, rawBody);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new ServiceError(401, "INVALID_SIGNATURE", "Webhook signature verification failed.");
  }
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new ServiceError(400, "INVALID_JSON", "Webhook body must be JSON.");
  }
  const parsed = GenericInboundSchema.safeParse(json);
  if (!parsed.success) throw new ServiceError(400, "INVALID_PAYLOAD", "Webhook payload is missing required fields (from, text).", parsed.error.issues.map((i) => i.path.join(".")));
  const p = parsed.data;
  return {
    provider: "generic",
    providerMessageId: p.messageId ?? null,
    from: p.from,
    subject: p.subject,
    text: p.text,
    inReplyTo: p.inReplyTo ?? null,
    references: splitRefs(p.references),
    receivedAt: p.receivedAt ?? undefined,
  };
}
