import { bodyText, getAccessToken, getMessage, GmailError, header, listRecentInbox } from "../google/gmail";
import type { Deps } from "./deps";
import { processInbound } from "./workflow";

/** Minimum gap between polls (seconds) so page refreshes don't hammer the Gmail API. */
const MIN_GAP_MS = 20000;

function address(raw: string): string {
  const m = /<([^>]+)>/.exec(raw);
  return (m ? m[1] : raw).trim().toLowerCase();
}

/**
 * Reads recent inbox messages from the connected Gmail and feeds creator replies into the same
 * pipeline as every other inbound email. Privacy: only messages whose sender is a creator with an
 * invitation are fetched in full and stored; everything else is ignored and never saved.
 */
export async function pollGmailReplies(deps: Deps, opts: { force?: boolean } = {}) {
  const result = { checked: 0, processed: 0, skipped: 0, error: null as string | null };
  if (deps.settings.liveTransport !== "gmail") return result;
  const acct = await deps.repo.getGmailAccount();
  if (!acct) return result;
  if (!opts.force && acct.last_polled_at && Date.now() - Date.parse(acct.last_polled_at) < MIN_GAP_MS) return result;
  const previous = acct.last_polled_at ? Date.parse(acct.last_polled_at) : Date.now() - 3 * 86400000;
  const since = Math.floor((Math.max(previous, Date.now() - 3 * 86400000) - 15 * 60000) / 1000);
  await deps.repo.updateGmailAccount({ last_polled_at: new Date().toISOString() });

  try {
    const { token, email: me } = await getAccessToken(deps.repo);
    const ids = await listRecentInbox(token, `in:inbox -from:me after:${since}`);
    for (const id of ids) {
      result.checked++;
      if (await deps.repo.hasInbound(`gmail:${id}`)) continue;
      const meta = await getMessage(token, id, "metadata");
      const from = address(header(meta, "From") ?? "");
      if (!from || from === me) { result.skipped++; continue; }
      const known = (await deps.repo.findInvitations({ creatorEmail: from })).filter((i) => i.state !== "VALIDATED");
      let live = false;
      for (const i of known) {
        if ((await deps.repo.getCampaign(i.campaign_id))?.mode === "live") { live = true; break; }
      }
      if (!live) { result.skipped++; continue; }

      const full = await getMessage(token, id, "full");
      const refs = (header(full, "References") ?? "").split(/\s+/).filter(Boolean);
      const out = await processInbound(deps, {
        provider: "gmail",
        providerMessageId: id,
        from: header(full, "From") ?? from,
        subject: header(full, "Subject") ?? "",
        text: bodyText(full),
        inReplyTo: header(full, "In-Reply-To"),
        references: refs,
        receivedAt: full.internalDate ? new Date(Number(full.internalDate)).toISOString() : undefined,
      });
      if (out.status !== "duplicate") result.processed++;
    }
    await deps.repo.updateGmailAccount({ last_error: null });
  } catch (err) {
    result.error = err instanceof GmailError ? err.message : `Gmail polling failed (${(err as Error)?.message ?? "error"})`;
    await deps.repo.updateGmailAccount({ last_error: result.error.slice(0, 300) }).catch(() => {});
    console.error(JSON.stringify({ app: "glowleaf", stage: "gmail_poll", error: result.error }));
  }
  return result;
}
