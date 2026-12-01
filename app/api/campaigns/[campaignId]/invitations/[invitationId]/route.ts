import { fail, handleError, ok } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";

export const runtime = "nodejs";

/** GET — full history for one invitation: emails out, replies in, AI readings, state events, escalation. */
export async function GET(_req: Request, ctx: RouteContext<"/api/campaigns/[campaignId]/invitations/[invitationId]">) {
  try {
    const { campaignId, invitationId } = await ctx.params;
    const { repo } = defaultDeps();
    const all = await repo.listInvitations(campaignId);
    const inv = all.find((i) => i.id === invitationId || i.invite_code.toUpperCase() === invitationId.toUpperCase());
    if (!inv) return fail(404, "NOT_FOUND", "Invitation not found in this campaign.");
    const [emails, inbound, events, escalations] = await Promise.all([
      repo.listEmails({ invitationId: inv.id }),
      repo.listInbound({ invitationId: inv.id }),
      repo.listEvents({ invitationId: inv.id }),
      repo.listEscalations({ invitationId: inv.id }),
    ]);
    return ok({ invitation: inv, emails, inbound, events, escalation: escalations[0] ?? null });
  } catch (err) {
    return handleError(err);
  }
}
