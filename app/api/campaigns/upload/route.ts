import { config } from "@/lib/config";
import { isOwnerRequest } from "@/lib/google/owner";
import { fail, handleError, ok, rateLimit } from "@/lib/http";
import { defaultDeps } from "@/lib/services/default-deps";
import { uploadCampaign } from "@/lib/services/workflow";
import { MAX_UPLOAD_BYTES } from "@/lib/workbook/parse";

export const runtime = "nodejs";

/**
 * POST multipart/form-data { file: .xlsx, mode?: "demo" | "live" }.
 * Validates the whole workbook. On success stores a VALIDATED campaign (no emails sent).
 * 201 on success, 422 with every error on an invalid workbook.
 */
export async function POST(req: Request) {
  const limited = rateLimit(req, "upload", 30);
  if (limited) return limited;
  try {
    const length = Number(req.headers.get("content-length") ?? 0);
    if (length > MAX_UPLOAD_BYTES + 64 * 1024) return fail(413, "FILE_TOO_LARGE", "The file is larger than the 5 MB limit.");
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail(400, "INVALID_REQUEST", "Send the workbook as multipart/form-data with a 'file' field.");
    }
    const file = form.get("file");
    if (!(file instanceof File)) return fail(400, "MISSING_FILE", "No file was uploaded. Attach the workbook in a 'file' field.");
    if (file.size > MAX_UPLOAD_BYTES) return fail(413, "FILE_TOO_LARGE", "The file is larger than the 5 MB limit.");
    const modeRaw = String(form.get("mode") ?? "demo").toLowerCase();
    if (modeRaw !== "demo" && modeRaw !== "live") return fail(400, "INVALID_MODE", 'mode must be "demo" or "live".');
    if (modeRaw === "live" && !isOwnerRequest(req) && !config.publicLiveMode()) {
      return fail(401, "OWNER_REQUIRED", "Live campaigns send real email from the connected Gmail. Click “Connect Gmail” in this browser (as the allowed account) first.");
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const result = await uploadCampaign(defaultDeps(), { fileName: file.name || "upload.xlsx", bytes, mode: modeRaw });
    return ok(result, 201);
  } catch (err) {
    return handleError(err);
  }
}
