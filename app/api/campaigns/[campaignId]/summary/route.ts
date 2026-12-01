import { handleError, ok } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { runDueWork, ServiceError, summaryLines } from "@/lib/services/workflow";
import { isTerminal } from "@/lib/types";

export const runtime = "nodejs";

/**
 * GET — one outcome line per invitation in workbook order ("INV-001 | CONFIRMED | 12000").
 * `complete` is true once every invitation has a final status and the summary email has been queued.
 * Invitations still in progress are listed with their current internal state.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/campaigns/[campaignId]/summary">) {
  try {
    const { campaignId } = await ctx.params;
    const deps = defaultDeps();
    let campaign = await deps.repo.getCampaign(campaignId);
    if (!campaign) throw new ServiceError(404, "NOT_FOUND", "Campaign not found.");
    if (campaign.status === "RUNNING") {
      await runDueWork(deps, campaignId);
      campaign = (await deps.repo.getCampaign(campaignId))!;
    }
    const invitations = await deps.repo.listInvitations(campaignId);
    const emails = (await deps.repo.listEmails({ campaignId })).filter((e) => e.kind === "SUMMARY");
    const complete = campaign.status === "COMPLETED";
    return ok({
      campaignId,
      status: campaign.status,
      complete,
      subject: "Creator outreach summary",
      lines: complete ? summaryLines(invitations) : [],
      text: complete ? summaryLines(invitations).join("\n") : "",
      outcomes: invitations.map((i) => ({
        invite_id: i.invite_code,
        status: isTerminal(i.state) ? i.state : null,
        current_state: i.state,
        agreed_fee: i.state === "CONFIRMED" ? i.agreed_fee : null,
      })),
      summaryEmails: emails.map((e) => ({ to: e.to_email, subject: e.subject, status: e.status, transport: e.transport, sent_at: e.sent_at })),
    });
  } catch (err) {
    return handleError(err);
  }
}
