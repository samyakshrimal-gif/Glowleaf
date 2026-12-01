import { config } from "@/lib/config";
import { fail, handleError, ok, safeEqual } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { runDueWork } from "@/lib/services/workflow";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Scheduler heartbeat: sends due outreach, reminders, no-response decisions, retries failed emails
 * and sends completed summaries. Idempotent. Called by the GitHub Actions schedule (every 5 min)
 * and Vercel Cron, both with `Authorization: Bearer $CRON_SECRET`.
 */
async function tick(req: Request) {
  const secret = config.cronSecret();
  if (!secret) return fail(503, "CRON_NOT_CONFIGURED", "CRON_SECRET is not set.");
  const auth = req.headers.get("authorization") ?? "";
  if (!safeEqual(auth, `Bearer ${secret}`)) return fail(401, "UNAUTHORIZED", "Invalid scheduler credentials.");
  try {
    const result = await runDueWork(defaultDeps());
    console.log(JSON.stringify({ app: "glowleaf", stage: "tick", ...result }));
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}

export const GET = tick;
export const POST = tick;
