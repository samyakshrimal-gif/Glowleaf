import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import { fail, handleError, ok, rateLimit, readJson } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { processInbound } from "@/lib/services/workflow";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST (demo mode only) — inject a creator reply into a DEMO campaign.
 * Body: { campaignId, inviteId | invitationId, text, subject?, messageId? }
 * Runs the exact same pipeline as real inbound email: matching, Gemini classification,
 * deterministic rules, state transition, emails. Reuse `messageId` to test duplicate delivery.
 */
export async function POST(req: Request) {
  if (!config.demoMode()) return fail(404, "NOT_FOUND", "Demo mode is disabled on this deployment.");
  const limited = rateLimit(req, "simulate", 120);
  if (limited) return limited;
  try {
    const body = await readJson(req);
    const campaignId = typeof body.campaignId === "string" ? body.campaignId : "";
    const text = typeof body.text === "string" ? body.text : "";
    if (!campaignId) return fail(400, "MISSING_FIELD", "campaignId is required.");
    if (!text.trim()) return fail(400, "MISSING_FIELD", "text (the creator's reply) is required.");
    if (text.length > 20000) return fail(400, "TEXT_TOO_LONG", "text must be under 20,000 characters.");

    const deps = defaultDeps();
    const campaign = await deps.repo.getCampaign(campaignId);
    if (!campaign) return fail(404, "NOT_FOUND", "Campaign not found.");
    if (campaign.mode !== "demo") return fail(409, "NOT_DEMO", "Replies can only be simulated for demo campaigns.");
    const invitations = await deps.repo.listInvitations(campaignId);
    const key = String(body.invitationId ?? body.inviteId ?? "").trim();
    if (!key) return fail(400, "MISSING_FIELD", "inviteId (e.g. INV-001) or invitationId is required.");
    const inv = invitations.find((i) => i.id === key || i.invite_code.toUpperCase() === key.toUpperCase());
    if (!inv) return fail(404, "NOT_FOUND", `Invitation ${key} is not in this campaign.`);

    const subject = typeof body.subject === "string" && body.subject.trim() ? body.subject : `Re: [${inv.invite_code}] Glowleaf Creator Collaboration — ${inv.campaign_name}`;
    const messageId = typeof body.messageId === "string" && body.messageId.trim() ? body.messageId.trim() : `<sim-${randomUUID()}@creator.example>`;
    const outcome = await processInbound(deps, {
      provider: "simulated",
      providerMessageId: messageId,
      from: inv.creator_email,
      subject,
      text,
      inReplyTo: inv.thread_message_ids[inv.thread_message_ids.length - 1] ?? null,
      references: inv.thread_message_ids,
      invitationId: inv.id,
    });
    const after = await deps.repo.getInvitation(inv.id);
    return ok({ ...outcome, simulated: true, invitation: after });
  } catch (err) {
    return handleError(err);
  }
}
