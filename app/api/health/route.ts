import { configStatus } from "@/lib/config";
import { ok } from "@/lib/http";
import { getRepo } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — which integrations are configured (no secrets) and whether the database is reachable. */
export async function GET() {
  let database: "ok" | "error" = "ok";
  let databaseMessage: string | null = null;
  try {
    await getRepo().listCampaigns(1);
  } catch (err) {
    database = "error";
    databaseMessage = (err as Error).message;
  }
  return ok({ ...configStatus(), database, databaseMessage });
}
