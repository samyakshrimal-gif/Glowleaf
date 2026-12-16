import { config } from "@/lib/config";
import { isOwnerRequest } from "@/lib/google/owner";
import { fail, handleError, ok, rateLimit } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { startCampaign } from "@/lib/services/workflow";

export const runtime = "nodejs";

/**
 * POST — start a VALIDATED campaign: individual outreach to every creator.
 * Optional JSON body (demo campaigns only): { reminderDelayMinutes, finalWindowMinutes }.
 * Live campaigns require the owner cookie from “Connect Gmail” (or header `x-admin-token` = ADMIN_TOKEN).
 */
export async function POST(req: Request, ctx: RouteContext<"/api/campaigns/[campaignId]/start">) {
  const limited = rateLimit(req, "start", 30);
  if (limited) return limited;
  try {
    const { campaignId } = await ctx.params;
    let body: Record<string, unknown> = {};
    const text = await req.text();
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        return fail(400, "INVALID_JSON", "Request body must be JSON (or empty).");
      }
    }
    const deps = defaultDeps();
    const campaign = await deps.repo.getCampaign(campaignId);
    if (!campaign) return fail(404, "NOT_FOUND", "Campaign not found.");
    if (campaign.mode === "live" && !isOwnerRequest(req) && !config.publicLiveMode()) {
      return fail(401, "OWNER_REQUIRED", "Starting a live campaign sends real email. Connect Gmail in this browser (as the allowed account) first.");
    }
    const n = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number(v));
    const started = await startCampaign(deps, campaignId, {
      reminderDelayMinutes: n(body.reminderDelayMinutes),
      finalWindowMinutes: n(body.finalWindowMinutes),
    });
    const invitations = await deps.repo.listInvitations(campaignId);
    return ok({
      campaign: started,
      invitations: invitations.map((i) => ({ id: i.id, invite_id: i.invite_code, state: i.state, offered_fee: i.offered_fee })),
    });
  } catch (err) {
    return handleError(err);
  }
}
