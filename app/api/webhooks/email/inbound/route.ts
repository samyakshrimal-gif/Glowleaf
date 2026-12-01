import { config } from "@/lib/config";
import { parseInboundRequest } from "@/lib/email/inbound";
import { fail, handleError, ok, rateLimit } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { processInbound } from "@/lib/services/workflow";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST — inbound creator replies. Signature is always verified (Svix for Resend, HMAC for the generic format).
 * Duplicate deliveries return 200 with status "duplicate" and are not processed twice.
 * Unmatched emails return 200 with status "unmatched" so the provider does not retry forever.
 */
export async function POST(req: Request) {
  const limited = rateLimit(req, "webhook", 300);
  if (limited) return limited;
  try {
    const secret = config.inboundWebhookSecret();
    if (!secret) return fail(503, "WEBHOOK_NOT_CONFIGURED", "INBOUND_EMAIL_WEBHOOK_SECRET is not set; inbound email is disabled.");
    const raw = await req.text();
    if (raw.length > 1_000_000) return fail(413, "PAYLOAD_TOO_LARGE", "Webhook payload is too large.");
    const input = await parseInboundRequest(raw, req.headers, secret, config.resendApiKey());
    if ("ignored" in input) return ok({ status: "ignored", message: input.ignored });
    const outcome = await processInbound(defaultDeps(), input);
    return ok(outcome);
  } catch (err) {
    return handleError(err);
  }
}
