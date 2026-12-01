import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { EmailStatusBadge, ModeBadge, Notice, PageHeader, StateBadge } from "@/components/ui";
import { formatDateLong, formatINR, formatTimestamp } from "@/lib/format";
import { getRepo } from "@/lib/store";
import type { EmailMessage, InboundEmail } from "@/lib/types";

export const metadata = { title: "Invitation · Glowleaf" };

type Item = { at: string; kind: "out"; email: EmailMessage } | { at: string; kind: "in"; email: InboundEmail };

export default async function InvitationPage({ params }: PageProps<"/campaigns/[campaignId]/invitations/[invitationId]">) {
  await connection();
  const { campaignId, invitationId } = await params;
  const repo = getRepo();
  let data;
  try {
    const [campaign, inv] = await Promise.all([repo.getCampaign(campaignId), repo.getInvitation(invitationId)]);
    if (!campaign || !inv || inv.campaign_id !== campaign.id) notFound();
    const [emails, inbound, events, escalations] = await Promise.all([
      repo.listEmails({ invitationId: inv.id }),
      repo.listInbound({ invitationId: inv.id }),
      repo.listEvents({ invitationId: inv.id }),
      repo.listEscalations({ invitationId: inv.id }),
    ]);
    data = { campaign, inv, emails, inbound, events, escalation: escalations[0] ?? null };
  } catch (err) {
    unstable_rethrow(err);
    return <Notice tone="error" title="Could not load this invitation">{(err as Error).message}</Notice>;
  }
  const { campaign, inv, emails, inbound, events, escalation } = data;
  const timeline: Item[] = [
    ...emails.map((e) => ({ at: e.created_at, kind: "out" as const, email: e })),
    ...inbound.map((e) => ({ at: e.received_at, kind: "in" as const, email: e })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const facts: [string, React.ReactNode][] = [
    ["Creator", <span key="c">{inv.creator_name} <span className="text-muted">({inv.creator_id})</span></span>],
    ["Email", inv.creator_email],
    ["Niche", inv.niche || "—"],
    ["Campaign", inv.campaign_name],
    ["Deliverables", inv.deliverables],
    ["Posting deadline", formatDateLong(inv.post_deadline)],
    ["Manager", inv.manager_email],
    ["Standard fee", formatINR(inv.standard_fee)],
    ["Maximum approved", formatINR(inv.max_fee)],
    ["Current offer", inv.offered_fee !== null ? formatINR(inv.offered_fee) : "—"],
    ["Creator asked", inv.requested_fee !== null ? formatINR(inv.requested_fee) : "—"],
    ["Agreed fee", inv.agreed_fee !== null ? <span key="a" className="font-semibold text-leaf-strong">{formatINR(inv.agreed_fee)}</span> : "—"],
    ["Reminder sent", inv.reminder_sent ? "Yes" : "No"],
    ["Clarification used", inv.clarification_used ? "Yes" : "No"],
    ["Max counteroffer used", inv.max_offer_used ? "Yes" : "No"],
    ["Replies received", inv.reply_count],
  ];

  return (
    <div className="space-y-6">
      <div className="text-sm"><Link href={`/campaigns/${campaign.id}`} className="text-muted hover:text-ink">← {campaign.name}</Link></div>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3"><span className="font-mono">{inv.invite_code}</span><StateBadge state={inv.state} /></span>}
        subtitle={<span className="flex flex-wrap items-center gap-2"><ModeBadge mode={campaign.mode} /> {inv.creator_name} · {inv.campaign_name}</span>}
      />

      {escalation ? (
        <Notice tone="error" title="Escalated to the brand manager">
          <p>{escalation.reason}</p>
          <p className="mt-2 italic">“{escalation.creator_quote}”</p>
          <p className="mt-2">Unresolved: {escalation.conditions.join(", ")}</p>
        </Notice>
      ) : null}
      {inv.opted_out ? <Notice tone="warn" title="Opted out">This creator asked not to be contacted. They are on the suppression list and will not be emailed again.</Notice> : null}

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <aside className="card h-fit p-4">
          <h2 className="text-sm font-semibold">Details</h2>
          <dl className="mt-3 space-y-2 text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-muted">{k}</dt>
                <dd className="text-right">{v}</dd>
              </div>
            ))}
          </dl>
        </aside>

        <div className="min-w-0 space-y-6">
          <section className="card p-4">
            <h2 className="text-sm font-semibold">Conversation</h2>
            {timeline.length === 0 ? <p className="mt-2 text-sm text-muted">No messages yet.</p> : null}
            <ol className="mt-3 space-y-3">
              {timeline.map((item) =>
                item.kind === "out" ? (
                  <li key={`o${item.email.id}`} className="rounded-lg border border-line p-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-leaf-strong">Glowleaf → {item.email.to_email}</span>
                      <span className="rounded bg-[#f1f1ec] px-1.5 py-0.5 font-mono text-[11px] text-muted">{item.email.kind}</span>
                      <EmailStatusBadge status={item.email.status} />
                      <span className="ml-auto text-muted">{formatTimestamp(item.at)}</span>
                    </div>
                    <div className="mt-2 text-sm font-medium">{item.email.subject}</div>
                    <pre className="email mt-2 text-muted">{item.email.text_body}</pre>
                    {item.email.last_error ? <p className="mt-2 text-xs text-red">Delivery error: {item.email.last_error}</p> : null}
                  </li>
                ) : (
                  <li key={`i${item.email.id}`} className="ml-0 rounded-lg border border-blue/20 bg-blue-soft/40 p-3 sm:ml-8">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-blue">{item.email.from_email} → Glowleaf</span>
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-muted">{item.email.provider === "simulated" ? "SIMULATED REPLY" : "INBOUND"}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-muted">{item.email.status}</span>
                      <span className="ml-auto text-muted">{formatTimestamp(item.at)}</span>
                    </div>
                    <pre className="email mt-2">{item.email.text_body}</pre>
                    {item.email.classification ? (
                      <div className="mt-3 rounded-md border border-line bg-white p-2.5 text-xs">
                        <div className="font-semibold">AI reading <span className="font-normal text-muted">({item.email.classification.source === "gemini" ? "Gemini Flash + guard-rails" : "deterministic fallback"})</span></div>
                        <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 font-mono text-[11px] text-muted sm:grid-cols-3">
                          <span>intent: {item.email.classification.intent}</span>
                          <span>acceptance: {item.email.classification.acceptance_status}</span>
                          <span>confidence: {item.email.classification.confidence.toFixed(2)}</span>
                          <span>requested: {item.email.classification.requested_fee ?? "—"}</span>
                          <span>accepted fee: {item.email.classification.explicitly_accepted_fee ?? "—"}</span>
                          <span>exclusivity: {String(item.email.classification.exclusivity_requested)}</span>
                          <span>paid ads: {String(item.email.classification.paid_ad_usage_requested)}</span>
                          <span>opt-out: {String(item.email.classification.opt_out)}</span>
                          <span>other terms: {String(item.email.classification.other_unapproved_terms)}</span>
                        </div>
                        <p className="mt-1 text-muted">{item.email.classification.explanation}</p>
                        {item.email.classification.ai_error ? <p className="mt-1 text-amber">AI unavailable: {item.email.classification.ai_error} — deterministic rules used.</p> : null}
                        {item.email.decision ? <p className="mt-1 font-medium text-ink">Rule applied: {String(item.email.decision.explanation)}</p> : null}
                      </div>
                    ) : item.email.error ? <p className="mt-2 text-xs text-red">{item.email.error}</p> : null}
                  </li>
                ),
              )}
            </ol>
          </section>

          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3"><h2 className="text-sm font-semibold">State history</h2></div>
            {events.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted">No state changes yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="data">
                  <thead><tr><th>When</th><th>Event</th><th>From</th><th>To</th><th>Detail</th></tr></thead>
                  <tbody>
                    {events.map((e) => (
                      <tr key={e.id}>
                        <td className="text-xs text-muted whitespace-nowrap">{formatTimestamp(e.created_at)}</td>
                        <td className="font-mono text-xs">{e.type}</td>
                        <td className="text-xs">{e.from_state ?? "—"}</td>
                        <td className="text-xs">{e.to_state ?? "—"}</td>
                        <td className="text-xs text-muted">{String(e.detail.explanation ?? e.detail.reason ?? (e.detail.offered_fee !== undefined ? `Offered ${formatINR(Number(e.detail.offered_fee))}` : ""))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
