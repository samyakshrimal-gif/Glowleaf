import { config } from "@/lib/config";
import { fail, handleError, ok, safeEqual } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { pollGmailReplies } from "@/lib/services/gmail-inbound";
import { runDueWork } from "@/lib/services/workflow";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Scheduler heartbeat: reads new Gmail replies, sends due outreach, reminders, no-response decisions,
 * retries failed emails and sends completed summaries. Idempotent.
 * Callers: Supabase pg_cron every 2 minutes (Bearer = the key it generated in gl_settings.tick_key),
 * plus GitHub Actions / Vercel Cron as backups (Bearer = CRON_SECRET).
 */
async function authorised(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ") || auth.length < 20) return false;
  const secret = config.cronSecret();
  if (secret && safeEqual(auth, `Bearer ${secret}`)) return true;
  const dbKey = await defaultDeps().repo.getSetting("tick_key").catch(() => null);
  return Boolean(dbKey && dbKey.length >= 32 && safeEqual(auth, `Bearer ${dbKey}`));
}

async function tick(req: Request) {
  if (!(await authorised(req))) return fail(401, "UNAUTHORIZED", "Invalid scheduler credentials.");
  try {
    const deps = defaultDeps();
    const gmail = await pollGmailReplies(deps, { force: true });
    const result = await runDueWork(deps);
    console.log(JSON.stringify({ app: "glowleaf", stage: "tick", ...result, gmail }));
    return ok({ ...result, gmail });
  } catch (err) {
    return handleError(err);
  }
}

export const GET = tick;
export const POST = tick;
