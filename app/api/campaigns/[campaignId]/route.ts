import { handleError, ok } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { pollGmailReplies } from "@/lib/services/gmail-inbound";
import { campaignDetail, runDueWork } from "@/lib/services/workflow";

export const runtime = "nodejs";

/** GET — campaign details, per-invitation state, emails and progress. Also runs any due scheduled work first. */
export async function GET(_req: Request, ctx: RouteContext<"/api/campaigns/[campaignId]">) {
  try {
    const { campaignId } = await ctx.params;
    const deps = defaultDeps();
    const detail = await campaignDetail(deps, campaignId);
    if (detail.campaign.status === "RUNNING") {
      if (detail.campaign.mode === "live") await pollGmailReplies(deps);
      await runDueWork(deps, campaignId);
      return ok(await campaignDetail(deps, campaignId));
    }
    return ok(detail);
  } catch (err) {
    return handleError(err);
  }
}
