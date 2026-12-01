import { config } from "@/lib/config";
import { fail, handleError, ok, rateLimit, safeEqual } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { startCampaign } from "@/lib/services/workflow";

export const runtime = "nodejs";

/**
 * POST — start a VALIDATED campaign: individual outreach to every creator.
 * Optional JSON body (demo campaigns only): { reminderDelayMinutes, finalWindowMinutes }.
 * Live campaigns require header `x-admin-token` when ADMIN_TOKEN is set.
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
    const adminToken = config.adminToken();
    if (campaign.mode === "live" && adminToken && !safeEqual(req.headers.get("x-admin-token") ?? "", adminToken)) {
      return fail(401, "ADMIN_TOKEN_REQUIRED", "Starting a live campaign sends real emails and needs the admin token.");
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
