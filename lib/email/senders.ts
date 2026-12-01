import { Resend } from "resend";
import { config, resendConfigured } from "../config";
import type { EmailMessage } from "../types";
import type { Repo } from "../store/types";
import { GmailError, sendViaGmail } from "../google/gmail";

export type SendResult = { ok: true; providerId: string } | { ok: false; error: string; retryable: boolean };

export interface EmailSender {
  send(email: EmailMessage): Promise<SendResult>;
}

/** Demo transport: records the email, delivers nothing. Shown as "Simulated" everywhere in the UI. */
export const simulatedSender: EmailSender = {
  async send(email) {
    return { ok: true, providerId: `simulated_${email.id}` };
  },
};

let resendClient: Resend | null = null;

/** Real delivery through Resend. Never reports success unless Resend returns an email id. */
export const resendSender: EmailSender = {
  async send(email) {
    if (!resendConfigured()) return { ok: false, error: "Resend is not configured (RESEND_API_KEY / EMAIL_FROM).", retryable: false };
    resendClient ??= new Resend(config.resendApiKey());
    const headers: Record<string, string> = { "Message-ID": email.message_id, "X-Glowleaf-Kind": email.kind };
    if (email.in_reply_to) headers["In-Reply-To"] = email.in_reply_to;
    if (email.reference_ids.length) headers["References"] = email.reference_ids.join(" ");
    try {
      const { data, error } = await resendClient.emails.send(
        {
          from: config.emailFrom()!,
          to: [email.to_email],
          subject: email.subject,
          text: email.text_body,
          ...(config.emailReplyTo() ? { replyTo: config.emailReplyTo() } : {}),
          headers,
        },
        { idempotencyKey: email.idempotency_key.slice(0, 256) },
      );
      if (error || !data?.id) {
        const status = (error as { statusCode?: number } | null)?.statusCode ?? 0;
        return { ok: false, error: `Resend: ${error?.message ?? "no email id returned"}`, retryable: status === 0 || status === 429 || status >= 500 };
      }
      return { ok: true, providerId: data.id };
    } catch (err) {
      return { ok: false, error: `Resend request failed (${(err as Error)?.name ?? "error"})`, retryable: true };
    }
  },
};

/** Real delivery from the connected Gmail account. Success only when Gmail returns a message id. */
export function gmailSender(repo: Repo): EmailSender {
  return {
    async send(email) {
      try {
        const r = await sendViaGmail(repo, email);
        return { ok: true, providerId: `gmail:${r.id}` };
      } catch (err) {
        if (err instanceof GmailError) return { ok: false, error: err.message, retryable: err.retryable };
        return { ok: false, error: `Gmail send failed (${(err as Error)?.name ?? "error"})`, retryable: true };
      }
    },
  };
}
