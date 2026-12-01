import Link from "next/link";
import { connection } from "next/server";
import { ModeBadge, Notice, Progress, Stat, StatusBadge, TopologyGraph } from "@/components/ui";
import { formatINR, formatTimestamp } from "@/lib/format";
import { getRepo } from "@/lib/store";
import { campaignStats } from "@/lib/services/workflow";
import type { Campaign, Invitation } from "@/lib/types";

const RULES: { tag: string; accent: string; title: string; lines: [string, string][] }[] = [
  { tag: "01 · Validate", accent: "accent-forest", title: "Whole workbook checked first", lines: [["Creators row 3", "creator C002 has no email"], ["Invitations row 4", "unknown creator_id C009"], ["result", "0 emails sent"]] },
  { tag: "02 · Negotiate", accent: "accent-mint", title: "AI reads, rules decide", lines: [["asked", "₹18,000"], ["max_fee", "₹14,000"], ["action", "one counteroffer @ ₹14,000"]] },
  { tag: "03 · Escalate", accent: "accent-coral", title: "Outside the brief → manager", lines: [["request", "30-day exclusivity + ad usage"], ["agreed", "nothing"], ["email", "ESCALATION [INV-004]"]] },
  { tag: "04 · Account", accent: "accent-gold", title: "Every invitation resolved", lines: [["INV-001", "CONFIRMED | 12000"], ["INV-002", "DECLINED | -"], ["INV-003", "NO_RESPONSE | -"]] },
];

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
  const s = campaignStats(rows.flatMap((r) => r.invitations));

  return (
    <div className="space-y-12">
      {/* Hero */}
      <section className="grid items-center gap-10 border-b border-line pb-12 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <StatusBadge label={rows.some((r) => r.campaign.status === "RUNNING") ? "Campaign running" : "System ready"} />
          <h1 className="mt-6 text-6xl font-semibold leading-[0.9] tracking-tight text-forest sm:text-7xl xl:text-8xl">
            Creator deals,
            <br />
            closed in a day.
          </h1>
          <p className="mt-8 max-w-xl border-l border-forest/40 pl-4 font-mono text-sm uppercase leading-relaxed tracking-wide text-grid">
            Upload one roster. Gemini reads every reply. Fixed rules hold every fee to its approved maximum. The manager gets one summary.
          </p>
          <div className="mt-8 flex flex-wrap gap-2">
            <Link href="/campaigns/new" className="btn btn-primary">Upload roster →</Link>
            <Link href="/docs" className="btn btn-secondary">How it works</Link>
          </div>
        </div>
        <TopologyGraph />
      </section>

      {error ? <Notice tone="error" title="Database unavailable">{error}</Notice> : null}

      {/* Totals */}
      <section aria-label="Totals across recent campaigns">
        <div className="label mb-3">— Totals · last {rows.length} campaigns</div>
        <div className="bento grid-cols-2 md:grid-cols-4">
          <Stat label="Invitations" value={s.invitations} hint={`${rows.length} campaigns`} />
          <Stat label="Confirmed" value={s.confirmed} accent="mint" hint={formatINR(s.confirmedValue)} />
          <Stat label="Escalated" value={s.escalated} accent="coral" hint="manager decides" />
          <Stat label="Declined / No resp." value={`${s.declined} / ${s.noResponse}`} accent="gold" hint={`${s.inProgress} in progress`} />
        </div>
      </section>

      {/* Campaigns */}
      <section>
        <div className="mb-3 flex items-end justify-between">
          <div className="label">— Campaigns</div>
          <Link href="/campaigns/new" className="font-mono text-[10px] uppercase tracking-[0.1em] text-forest hover:underline">+ New campaign</Link>
        </div>
        <div className="card overflow-hidden">
          {rows.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="display text-2xl font-semibold text-forest">No campaigns yet.</p>
              <p className="mt-2 font-mono text-xs uppercase tracking-wide text-muted">Upload the Excel roster to validate it and start outreach.</p>
              <Link href="/campaigns/new" className="btn btn-primary mt-6">Upload roster</Link>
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
                          <Link href={`/campaigns/${campaign.id}`} className="font-semibold text-forest hover:underline">{campaign.name}</Link>
                          <div className="font-mono text-[10px] uppercase tracking-wide text-muted">{campaign.file_name} · {campaign.invitation_count} inv.</div>
                        </td>
                        <td><ModeBadge mode={campaign.mode} /></td>
                        <td>
                          <StatusBadge
                            label={campaign.status === "VALIDATED" ? "Ready" : campaign.status === "RUNNING" ? "Running" : "Completed"}
                            dot={campaign.status === "RUNNING" ? "var(--gold)" : campaign.status === "COMPLETED" ? "var(--forest)" : "#c4c4bf"}
                            tone={campaign.status === "RUNNING" ? "gold" : campaign.status === "COMPLETED" ? "forest" : "muted"}
                          />
                        </td>
                        <td>
                          <Progress value={cs.progress} />
                          <div className="mt-1 font-mono text-[10px] text-muted">{cs.completed}/{cs.invitations} resolved</div>
                        </td>
                        <td className="text-right tabular-nums">{cs.confirmed}</td>
                        <td className="text-right tabular-nums">{cs.escalated}</td>
                        <td className="text-right tabular-nums">{formatINR(cs.confirmedValue)}</td>
                        <td className="font-mono text-[11px] whitespace-nowrap text-muted">{formatTimestamp(campaign.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* How the agent behaves */}
      <section>
        <div className="label mb-3">— How the agent behaves</div>
        <div className="bento md:grid-cols-2">
          {RULES.map((r) => (
            <div key={r.tag} className="p-8">
              <div className={`label ${r.accent}`}>{r.tag}</div>
              <h3 className="mt-4 text-2xl font-semibold tracking-tight text-forest">{r.title}</h3>
              <div className="mt-5 border border-line bg-white p-4 font-mono text-[12px] leading-relaxed">
                {r.lines.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <span className="text-muted">{k}</span>
                    <span className="text-right text-forest">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
