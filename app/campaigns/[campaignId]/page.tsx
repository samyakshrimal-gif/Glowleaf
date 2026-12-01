import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CampaignControls } from "@/components/campaign-controls";
import { SimulateReply } from "@/components/simulate-reply";
import { EmailStatusBadge, ModeBadge, Notice, PageHeader, Progress, StateBadge, Stat } from "@/components/ui";
import { config } from "@/lib/config";
import { formatINR, formatTimestamp } from "@/lib/format";
import { defaultDeps } from "@/lib/services/default-deps";
import { pollGmailReplies } from "@/lib/services/gmail-inbound";
import { campaignDetail, runDueWork, ServiceError, summaryLines } from "@/lib/services/workflow";
import { isTerminal } from "@/lib/types";

export const metadata = { title: "Campaign · Glowleaf" };

export default async function CampaignPage({ params }: PageProps<"/campaigns/[campaignId]">) {
  await connection();
  const { campaignId } = await params;
  const deps = defaultDeps();
  let detail;
  let schedulerError: string | null = null;
  try {
    detail = await campaignDetail(deps, campaignId);
    if (detail.campaign.status === "RUNNING") {
      try {
        if (detail.campaign.mode === "live") await pollGmailReplies(deps);
        await runDueWork(deps, campaignId);
      } catch (err) {
        schedulerError = (err as Error).message;
      }
      detail = await campaignDetail(deps, campaignId);
    }
  } catch (err) {
    if (err instanceof ServiceError && err.status === 404) notFound();
    return <Notice tone="error" title="Could not load this campaign">{(err as Error).message}</Notice>;
  }
  const { campaign, invitations, emails, stats } = detail;
  const emailsByInv = new Map<string, number>();
  for (const e of emails) if (e.invitation_id && (e.status === "sent" || e.status === "simulated")) emailsByInv.set(e.invitation_id, (emailsByInv.get(e.invitation_id) ?? 0) + 1);
  const failed = emails.filter((e) => e.status === "dead" || e.status === "failed");
  const summaryEmails = emails.filter((e) => e.kind === "SUMMARY");
  const demo = campaign.mode === "demo" && config.demoMode();

  return (
    <div className="space-y-6">
      <div className="text-sm"><Link href="/" className="text-muted hover:text-ink">← Dashboard</Link></div>
      <PageHeader
        index="Campaign"
        title={campaign.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <ModeBadge mode={campaign.mode} />
            <span>{campaign.file_name}</span>
            <span aria-hidden>·</span>
            <span>Uploaded {formatTimestamp(campaign.created_at)}</span>
            {campaign.started_at ? <><span aria-hidden>·</span><span>Started {formatTimestamp(campaign.started_at)}</span></> : null}
            <span aria-hidden>·</span>
            <span>Reminder {campaign.reminder_delay_minutes} min · close {campaign.final_window_minutes} min</span>
          </span>
        }
        actions={<CampaignControls campaignId={campaign.id} status={campaign.status} mode={campaign.mode} />}
      />

      {schedulerError ? <Notice tone="error" title="Scheduler error">{schedulerError}</Notice> : null}
      {campaign.status === "VALIDATED" ? <Notice title="Validated — not started">The workbook passed validation. No creator has been contacted yet. Start the campaign to send individual outreach emails.</Notice> : null}
      {failed.length ? (
        <Notice tone={failed.some((e) => e.status === "dead") ? "error" : "warn"} title={`${failed.length} email${failed.length === 1 ? "" : "s"} not delivered`}>
          {failed.slice(0, 3).map((e) => <div key={e.id}>{e.subject} → {e.to_email}: {e.last_error}</div>)}
          {failed.some((e) => e.status === "failed") ? <div className="mt-1">Temporary failures are retried automatically with backoff.</div> : null}
        </Notice>
      ) : null}
      {campaign.warnings.length ? <Notice tone="warn" title="Upload warnings">{campaign.warnings.map((w, i) => <div key={i}>{w}</div>)}</Notice> : null}

      <section className="bento grid-cols-2 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Creators" value={stats.creators} />
        <Stat label="Invitations" value={stats.invitations} />
        <Stat label="Confirmed" value={stats.confirmed} accent="mint" />
        <Stat label="Declined" value={stats.declined} />
        <Stat label="No response" value={stats.noResponse} />
        <Stat label="Escalated" value={stats.escalated} accent="coral" />
        <Stat label="Emails sent" value={stats.emailsSent} hint={campaign.mode === "demo" ? "simulated" : "via Resend"} />
        <Stat label="Confirmed value" value={formatINR(stats.confirmedValue)} accent="gold" />
      </section>

      <section className="card p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">Processing progress</span>
          <span className="text-muted">{stats.completed} of {stats.invitations} resolved · {stats.inProgress} in progress</span>
        </div>
        <div className="mt-2"><Progress value={stats.progress} /></div>
      </section>

      <div className={`grid gap-6 ${demo && campaign.status === "RUNNING" ? "2xl:grid-cols-[1fr_360px]" : ""}`}>
        <div className="min-w-0 space-y-6">
          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3"><h2 className="text-sm font-semibold">Campaign activity</h2></div>
            <div className="overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>Invite</th>
                    <th>Creator</th>
                    <th>Campaign</th>
                    <th className="text-right">Standard</th>
                    <th className="text-right">Max</th>
                    <th className="text-right">Requested / agreed</th>
                    <th>Status</th>
                    <th>Last activity</th>
                    <th className="text-right">Emails</th>
                    <th>Escalation</th>
                  </tr>
                </thead>
                <tbody>
                  {invitations.map((i) => (
                    <tr key={i.id}>
                      <td><Link href={`/campaigns/${campaign.id}/invitations/${i.id}`} className="font-mono text-xs font-semibold whitespace-nowrap text-leaf-strong hover:underline">{i.invite_code}</Link></td>
                      <td>
                        <div className="font-medium whitespace-nowrap">{i.creator_name}</div>
                        <div className="text-xs text-muted">{i.creator_email}</div>
                      </td>
                      <td className="min-w-36 text-xs">{i.campaign_name}<div className="text-muted">{i.deliverables}</div></td>
                      <td className="text-right tabular-nums">{formatINR(i.standard_fee)}</td>
                      <td className="text-right tabular-nums">{formatINR(i.max_fee)}</td>
                      <td className="text-right tabular-nums whitespace-nowrap">
                        {i.state === "CONFIRMED" && i.agreed_fee !== null ? (
                          <span className="font-semibold text-leaf-strong">{formatINR(i.agreed_fee)} agreed</span>
                        ) : i.requested_fee !== null ? (
                          <span>{formatINR(i.requested_fee)} asked{!isTerminal(i.state) && i.offered_fee !== null ? <div className="text-xs text-muted">offered {formatINR(i.offered_fee)}</div> : null}</span>
                        ) : i.offered_fee !== null && !isTerminal(i.state) ? (
                          <span className="text-muted">{formatINR(i.offered_fee)} offered</span>
                        ) : "—"}
                      </td>
                      <td><StateBadge state={i.state} />{i.opted_out ? <div className="mt-1 text-xs text-muted">Opted out</div> : null}</td>
                      <td className="text-xs text-muted whitespace-nowrap">{formatTimestamp(i.last_activity_at)}</td>
                      <td className="text-right tabular-nums">{emailsByInv.get(i.id) ?? 0}</td>
                      <td>{i.escalated ? <span className="text-xs font-semibold text-red">Yes</span> : <span className="text-xs text-muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Final summary · “Creator outreach summary”</h2>
              {summaryEmails.map((e) => (
                <span key={e.id} className="flex items-center gap-2 text-xs text-muted">to {e.to_email} <EmailStatusBadge status={e.status} /></span>
              ))}
            </div>
            {campaign.status === "COMPLETED" ? (
              <pre className="mt-3 overflow-x-auto bg-forest p-5 font-mono text-sm leading-7 text-mint">{summaryLines(invitations).join("\n")}</pre>
            ) : (
              <p className="mt-2 text-sm text-muted">Sent once, automatically, when every invitation is confirmed, declined, escalated or marked no response. {stats.inProgress} still in progress.</p>
            )}
          </section>

          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-sm font-semibold">Outgoing emails</h2>
              <span className="text-xs text-muted">{emails.length} total{campaign.mode === "demo" ? " · simulated, not delivered" : ""}</span>
            </div>
            {emails.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted">No emails yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {[...emails].reverse().map((e) => (
                  <li key={e.id}>
                    <details className="group px-4 py-3">
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm">
                        <span className="rounded bg-[#f1f1ec] px-1.5 py-0.5 font-mono text-[11px] text-muted">{e.kind}</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{e.subject}</span>
                        <span className="text-xs text-muted">→ {e.to_email}</span>
                        <EmailStatusBadge status={e.status} />
                        <span className="text-xs text-muted">{formatTimestamp(e.sent_at ?? e.created_at)}</span>
                      </summary>
                      <pre className="email mt-3 rounded-lg border border-line bg-bg p-3">{e.text_body}</pre>
                      {e.last_error ? <p className="mt-2 text-xs text-red">Error: {e.last_error}</p> : null}
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {demo && campaign.status === "RUNNING" ? (
          <aside className="order-first space-y-4 2xl:order-none">
            <SimulateReply
              campaignId={campaign.id}
              options={invitations.map((i) => ({ invite: i.invite_code, name: i.creator_name, state: i.state, open: !isTerminal(i.state) }))}
            />
          </aside>
        ) : null}
      </div>
    </div>
  );
}
