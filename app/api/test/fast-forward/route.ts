import { config } from "@/lib/config";
import { fail, handleError, ok, rateLimit, readJson } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { fastForward } from "@/lib/services/workflow";

export const runtime = "nodejs";

/**
 * POST (demo mode only) — { campaignId, minutes }. Moves a demo campaign's clock forward
 * (reminder and response-window deadlines become due sooner), then runs due work.
 */
export async function POST(req: Request) {
  if (!config.demoMode()) return fail(404, "NOT_FOUND", "Demo mode is disabled on this deployment.");
  const limited = rateLimit(req, "fast-forward", 60);
  if (limited) return limited;
  try {
    const body = await readJson(req);
    const campaignId = typeof body.campaignId === "string" ? body.campaignId : "";
    const minutes = Number(body.minutes);
    if (!campaignId) return fail(400, "MISSING_FIELD", "campaignId is required.");
    if (!Number.isFinite(minutes)) return fail(400, "MISSING_FIELD", "minutes must be a number.");
    const result = await fastForward(defaultDeps(), campaignId, minutes);
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
