import { handleError, ok } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";

export const runtime = "nodejs";

/** GET — list recent campaigns. */
export async function GET() {
  try {
    const campaigns = await defaultDeps().repo.listCampaigns(50);
    return ok({ campaigns: campaigns.map((c) => ({ ...c, creators: undefined })) });
  } catch (err) {
    return handleError(err);
  }
}
