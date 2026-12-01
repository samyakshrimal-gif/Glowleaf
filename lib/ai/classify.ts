import "server-only";
import type { Classification, Invitation } from "../types";
import { classifyWithGemini } from "./gemini";
import { mergeClassification } from "./merge";

export async function classifyReply(inv: Invitation, reply: string, subject: string): Promise<Classification> {
  let outcome: Awaited<ReturnType<typeof classifyWithGemini>>;
  try {
    outcome = await classifyWithGemini({
      reply,
      subject,
      campaign: inv.campaign_name,
      deliverables: inv.deliverables,
      currentOffer: inv.offered_fee,
    });
  } catch (err) {
    outcome = { ok: false, error: `Gemini call threw (${(err as Error)?.name ?? "error"})` };
  }
  if (!outcome.ok) console.warn(JSON.stringify({ app: "glowleaf", stage: "classify", ai_error: outcome.error, invitation: inv.invite_code }));
  return mergeClassification(reply, subject, inv.offered_fee, outcome);
}
