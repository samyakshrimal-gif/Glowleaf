import { connection } from "next/server";
import { PageHeader } from "@/components/ui";
import { configStatus } from "@/lib/config";

export const metadata = { title: "How it works · Glowleaf" };

const RULES: [string, string][] = [
  ["Accepts the offer", "CONFIRMED at the fee on the table; confirmation email."],
  ["Asks more, within max", "Agree to that amount and ask for explicit confirmation. Confirmed only on a clear yes to that exact fee."],
  ["Asks more than max", "One counteroffer at exactly the max. Accept → CONFIRMED at max. Still more, or no → polite DECLINED."],
  ["Declines", "DECLINED, polite acknowledgement, no further contact."],
  ["Unclear", "One clarification. Still unclear → DECLINED."],
  ["No reply", "One reminder (default 60 min). No reply by the window (default 120 min) → NO_RESPONSE."],
  ["Exclusivity / paid-ad usage / other new terms", "Neither agreed nor refused: ESCALATED, separate email “ESCALATION [INV-…]” to the manager."],
  ["Asks not to be emailed", "DECLINED, added to a permanent suppression list; never emailed again."],
];

const API: [string, string, string][] = [
  ["POST", "/api/campaigns/upload", "multipart: file (.xlsx), mode (demo|live). Validates everything; 201 with campaign, or 422 with every error (sheet/row/field). Sends nothing."],
  ["POST", "/api/campaigns/{id}/start", "Individual outreach to every creator. Demo body may set reminderDelayMinutes / finalWindowMinutes."],
  ["GET", "/api/campaigns/{id}", "Campaign, invitations, emails, progress (also runs due scheduled work)."],
  ["GET", "/api/campaigns/{id}/summary", "One line per invitation: INV-001 | CONFIRMED | 12000."],
  ["GET", "/api/campaigns/{id}/invitations/{inviteId}", "Emails, replies, AI readings, state history."],
  ["POST", "/api/webhooks/email/inbound", "Signed inbound email (Resend/Svix or HMAC JSON). Deduplicated."],
  ["POST", "/api/test/simulate-reply", "Demo only: { campaignId, inviteId, text, messageId? } through the real pipeline."],
  ["POST", "/api/test/fast-forward", "Demo only: { campaignId, minutes } to make reminders/deadlines due."],
  ["GET", "/api/jobs/tick", "Scheduler heartbeat (Bearer CRON_SECRET)."],
  ["GET", "/api/health", "Configured integrations and database status (no secrets)."],
];

export default async function Docs() {
  await connection();
  const s = configStatus();
  return (
    <div className="space-y-6">
      <PageHeader index="03 · How it works" title="How it works" subtitle="AI reads what creators mean. Deterministic code decides every fee and every state change." />

      <section className="bento md:grid-cols-4">
        {[
          ["1 · Upload & validate", "The whole workbook is checked first — sheets, columns, IDs, emails, fees, dates. One problem anywhere means nothing is sent."],
          ["2 · Outreach", "One email per invitation at the standard fee, subject “[INV-001] …”, threaded with Message-ID headers."],
          ["3 · Read & negotiate", "Gemini Flash extracts intent, fees and conditions as validated JSON. Rules apply the brief’s limits; AI cannot exceed max or confirm on its own."],
          ["4 · Account for everyone", "Reminders, escalations and no-response run from database deadlines. When all are resolved, one “Creator outreach summary” goes to the manager."],
        ].map(([t, d]) => (
          <div key={t} className="p-6">
            <div className="label accent-forest">{t}</div>
            <p className="mt-1 text-sm text-muted">{d}</p>
          </div>
        ))}
      </section>

      <section className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3"><h2 className="text-sm font-semibold">Negotiation rules</h2></div>
        <table className="data">
          <tbody>
            {RULES.map(([k, v]) => (
              <tr key={k}><td className="w-64 font-medium">{k}</td><td className="text-muted">{v}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card p-4 text-sm">
        <h2 className="font-semibold">Safeguards</h2>
        <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted md:grid-cols-2">
          <li>Fees named by the AI must appear in the creator’s own words, or they are discarded.</li>
          <li>Opt-out, exclusivity and ad-usage are detected by both AI and keyword rules; either one triggers.</li>
          <li>Low-confidence or failed AI readings never confirm a deal; a rules-only reader takes over.</li>
          <li>Database constraints reject any offer or agreed fee above max_fee.</li>
          <li>Every email has an idempotency key; reminders, clarifications, counteroffers, escalations and summaries can only be sent once.</li>
          <li>Optimistic locking serialises replies that arrive at the same moment.</li>
          <li>Quoted email history is stripped before reading, so our own “₹10,000” is not mistaken for theirs.</li>
          <li>Demo campaigns only accept simulated replies; live campaigns only real ones.</li>
        </ul>
      </section>

      <section className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3"><h2 className="text-sm font-semibold">API</h2></div>
        <div className="overflow-x-auto">
          <table className="data">
            <tbody>
              {API.map(([m, p, d]) => (
                <tr key={p}><td className="font-mono text-xs font-semibold">{m}</td><td className="font-mono text-xs whitespace-nowrap">{p}</td><td className="text-muted">{d}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-4 py-3 text-xs text-muted">Responses use {"{ ok: true, data }"} or {"{ ok: false, error: { code, message, details? } }"} with 200/201, 400, 401, 404, 409, 413, 422, 429, 500/503.</p>
      </section>

      <section className="card p-4 text-sm">
        <h2 className="font-semibold">This deployment</h2>
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-muted sm:grid-cols-2">
          <div>Storage: <span className="text-ink">{s.storage}</span></div>
          <div>AI: <span className="text-ink">{s.gemini ? `Gemini (${s.geminiModel})` : "Not configured — deterministic reader only"}</span></div>
          <div>Email: <span className="text-ink">{s.resend ? "Resend configured (live mode available)" : "Demo mode only"}</span></div>
          <div>Inbound webhook: <span className="text-ink">{s.inboundWebhook ? "Enabled" : "Not configured"}</span></div>
          <div>Default reminder: <span className="text-ink">{s.reminderDelayMinutes} min</span></div>
          <div>Default response window: <span className="text-ink">{s.finalResponseWindowMinutes} min</span></div>
        </dl>
      </section>
    </div>
  );
}
