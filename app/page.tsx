import Link from "next/link";
import { connection } from "next/server";
import { ModeBadge, Notice, PageHeader, Progress, Stat } from "@/components/ui";
import { formatINR, formatTimestamp } from "@/lib/format";
import { getRepo } from "@/lib/store";
import { campaignStats } from "@/lib/services/workflow";
import type { Campaign, Invitation } from "@/lib/types";

export default async function Dashboard() {
  await connection();
  let rows: { campaign: Campaign; invitations: Invitation[] }[] = [];
  let error: string | null = null;
  try {
    const repo = getRepo();
    const campaigns = await repo.listCampaigns(25);
    rows = await Promise.all(campaigns.map(async (campaign) => ({ campaign, invitations: await repo.listInvitations(campaign.id) })));
  } catch (err) {
    error = (err as Error).message;
  }
  const all = rows.flatMap((r) => r.invitations);
  const s = campaignStats(all);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Creator outreach"
        subtitle="Every invitation ends Confirmed, Declined, No response or Escalated — nothing goes unaccounted for."
        actions={<Link href="/campaigns/new" className="btn btn-primary">Upload roster</Link>}
      />

      {error ? <Notice tone="error" title="Database unavailable">{error}</Notice> : null}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8" aria-label="Totals across recent campaigns">
        <Stat label="Creators" value={s.creators} />
        <Stat label="Invitations" value={s.invitations} />
        <Stat label="Confirmed" value={s.confirmed} tone="leaf" />
        <Stat label="Declined" value={s.declined} />
        <Stat label="No response" value={s.noResponse} />
        <Stat label="Escalated" value={s.escalated} tone="red" />
        <Stat label="In progress" value={s.inProgress} tone="amber" />
        <Stat label="Confirmed value" value={formatINR(s.confirmedValue)} tone="leaf" />
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Campaigns</h2>
          <span className="text-xs text-muted">{rows.length} most recent</span>
        </div>
        {rows.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm font-medium">No campaigns yet.</p>
            <p className="mt-1 text-sm text-muted">Upload the Excel roster to validate it and start outreach.</p>
            <Link href="/campaigns/new" className="btn btn-primary mt-4">Upload roster</Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Mode</th>
                  <th>Status</th>
                  <th className="min-w-40">Progress</th>
                  <th className="text-right">Confirmed</th>
                  <th className="text-right">Declined</th>
                  <th className="text-right">No resp.</th>
                  <th className="text-right">Escalated</th>
                  <th className="text-right">Value</th>
                  <th>Uploaded</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ campaign, invitations }) => {
                  const cs = campaignStats(invitations);
                  return (
                    <tr key={campaign.id}>
                      <td>
                        <Link href={`/campaigns/${campaign.id}`} className="font-medium text-leaf-strong hover:underline">{campaign.name}</Link>
                        <div className="text-xs text-muted">{campaign.file_name} · {campaign.invitation_count} invitations</div>
                      </td>
                      <td><ModeBadge mode={campaign.mode} /></td>
                      <td className="text-xs font-semibold">{campaign.status === "VALIDATED" ? "Ready to start" : campaign.status === "RUNNING" ? "Running" : "Completed"}</td>
                      <td>
                        <Progress value={cs.progress} />
                        <div className="mt-1 text-xs text-muted">{cs.completed}/{cs.invitations} resolved</div>
                      </td>
                      <td className="text-right tabular-nums">{cs.confirmed}</td>
                      <td className="text-right tabular-nums">{cs.declined}</td>
                      <td className="text-right tabular-nums">{cs.noResponse}</td>
                      <td className="text-right tabular-nums">{cs.escalated}</td>
                      <td className="text-right tabular-nums">{formatINR(cs.confirmedValue)}</td>
                      <td className="text-xs text-muted whitespace-nowrap">{formatTimestamp(campaign.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
