"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api, type ApiError } from "./api-client";
import { CornerFrame } from "./ui";

interface Issue {
  code: string;
  message: string;
  sheet?: string;
  row?: number;
  field?: string;
}
interface Validation {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  creatorCount: number;
  invitationCount: number;
}
interface UploadData {
  validation: Validation;
  campaign: { id: string; name: string; mode: "demo" | "live"; reminder_delay_minutes: number; final_window_minutes: number } | null;
}

export function UploadForm({ resendConfigured, demoEnabled, defaults }: { resendConfigured: boolean; demoEnabled: boolean; defaults: { reminder: number; final: number } }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [mode, setMode] = useState<"demo" | "live">(demoEnabled ? "demo" : "live");
  const [phase, setPhase] = useState<"idle" | "validating" | "starting">("idle");
  const [result, setResult] = useState<UploadData | null>(null);
  const [errors, setErrors] = useState<Issue[]>([]);
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [reminder, setReminder] = useState(String(defaults.reminder));
  const [finalWin, setFinalWin] = useState(String(defaults.final));
  const [adminToken, setAdminToken] = useState("");

  function pick(f: File | undefined | null) {
    setResult(null);
    setErrors([]);
    setApiError(null);
    if (!f) return setFile(null);
    if (!/\.xlsx$/i.test(f.name)) {
      setFile(null);
      setApiError({ code: "INVALID_FILE_TYPE", message: `"${f.name}" is not an .xlsx workbook.` });
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      setFile(null);
      setApiError({ code: "FILE_TOO_LARGE", message: "The file is larger than the 5 MB limit." });
      return;
    }
    setFile(f);
  }

  async function validate() {
    if (!file) return;
    setPhase("validating");
    setResult(null);
    setErrors([]);
    setApiError(null);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("mode", mode);
    const res = await api<UploadData>("/api/campaigns/upload", { method: "POST", body: fd });
    setPhase("idle");
    if (res.ok) {
      setResult(res.data);
    } else {
      const details = res.error.details as Partial<Validation> | { existingCampaignId?: string } | undefined;
      if (details && "errors" in details && Array.isArray(details.errors)) setErrors(details.errors);
      setApiError(res.error);
    }
  }

  async function start() {
    if (!result?.campaign) return;
    setPhase("starting");
    setApiError(null);
    const body = result.campaign.mode === "demo" ? { reminderDelayMinutes: Number(reminder), finalWindowMinutes: Number(finalWin) } : {};
    const res = await api(`/api/campaigns/${result.campaign.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(adminToken ? { "x-admin-token": adminToken } : {}) },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      router.push(`/campaigns/${result.campaign.id}`);
      router.refresh();
    } else {
      setPhase("idle");
      setApiError(res.error);
    }
  }

  const v = result?.validation;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-4">
        <div
          role="button"
          tabIndex={0}
          aria-label="Upload Excel workbook"
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
          className={`flex cursor-pointer flex-col items-center justify-center border border-dashed bg-paper px-6 py-14 text-center transition-colors ${drag ? "border-forest bg-white" : "border-grid/40 hover:border-forest"}`}
        >
          <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <div className="grid h-11 w-11 place-items-center border border-forest/30 text-forest" aria-hidden>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" /></svg>
          </div>
          {file ? (
            <>
              <p className="mt-3 text-sm font-semibold">{file.name}</p>
              <p className="text-xs text-muted">{(file.size / 1024).toFixed(1)} KB · click to choose a different file</p>
            </>
          ) : (
            <>
              <p className="display mt-4 text-lg font-semibold text-forest">Drop the roster workbook here, or click to browse</p>
              <p className="mt-1 font-mono text-[10px] uppercase tracking-wide text-muted">.xlsx · Creators + Invitations sheets · max 5 MB</p>
            </>
          )}
        </div>

        <CornerFrame className="space-y-4 p-6">
          <div className="label">Delivery mode</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${mode === "demo" ? "border-forest bg-white" : "border-line"} ${!demoEnabled ? "opacity-50" : ""}`}>
              <input type="radio" name="mode" checked={mode === "demo"} disabled={!demoEnabled} onChange={() => setMode("demo")} className="mt-1 accent-[var(--leaf)]" />
              <span>
                <span className="block text-sm font-semibold">Demo</span>
                <span className="block text-xs text-muted">Same validation, AI and rules. Emails are simulated (shown, never delivered); you play the creators.</span>
              </span>
            </label>
            <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${mode === "live" ? "border-forest bg-white" : "border-line"} ${!resendConfigured ? "opacity-50" : ""}`}>
              <input type="radio" name="mode" checked={mode === "live"} disabled={!resendConfigured} onChange={() => setMode("live")} className="mt-1 accent-[var(--leaf)]" />
              <span>
                <span className="block text-sm font-semibold">Live</span>
                <span className="block text-xs text-muted">{resendConfigured ? "Real emails via Resend; replies arrive through the inbound webhook." : "Unavailable: Resend is not configured on this deployment."}</span>
              </span>
            </label>
          </div>
          <button className="btn btn-primary w-full sm:w-auto" disabled={!file || phase !== "idle"} onClick={validate}>
            {phase === "validating" ? "Validating…" : "Validate workbook"}
          </button>
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Validation checks the whole file first. If anything is wrong, nothing is stored and no creator is emailed.</p>
        </CornerFrame>

        {apiError && errors.length === 0 ? (
          <div className="rounded-lg border border-red/30 bg-red-soft px-4 py-3 text-sm text-red" role="alert">
            <div className="font-semibold">{apiError.code === "DUPLICATE_UPLOAD" ? "Duplicate upload" : "Could not continue"}</div>
            <div className="mt-1">{apiError.message}</div>
          </div>
        ) : null}

        {errors.length > 0 ? (
          <div className="card overflow-hidden border-red/30">
            <div className="border-b border-red/20 bg-red-soft px-4 py-3 text-sm text-red" role="alert">
              <div className="font-semibold">Workbook rejected — {errors.length} problem{errors.length === 1 ? "" : "s"}. No emails were sent.</div>
              <div className="mt-0.5">Fix the rows below and upload the corrected file.</div>
            </div>
            <div className="overflow-x-auto">
              <table className="data">
                <thead><tr><th>Sheet</th><th>Row</th><th>Field</th><th>Problem</th></tr></thead>
                <tbody>
                  {errors.map((e, i) => (
                    <tr key={i}>
                      <td>{e.sheet ?? "—"}</td>
                      <td className="tabular-nums">{e.row ?? "—"}</td>
                      <td className="font-mono text-xs">{e.field ?? "—"}</td>
                      <td>{e.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {v?.ok && result?.campaign ? (
          <div className="card space-y-4 p-4">
            <div className="rounded-lg border border-leaf/30 bg-leaf-soft px-4 py-3 text-sm text-leaf-strong" role="status">
              <div className="font-semibold">Workbook is valid — {v.creatorCount} creator{v.creatorCount === 1 ? "" : "s"}, {v.invitationCount} invitation{v.invitationCount === 1 ? "" : "s"}.</div>
              <div className="mt-0.5">Nothing has been sent yet. Review and start the campaign.</div>
            </div>
            {v.warnings.length ? (
              <ul className="list-disc space-y-1 pl-5 text-sm text-amber">
                {v.warnings.map((w, i) => <li key={i}>{w.message}</li>)}
              </ul>
            ) : null}
            {result.campaign.mode === "demo" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="label">Reminder after (minutes)</span>
                  <input className="input mt-1" type="number" min={0} step="any" value={reminder} onChange={(e) => setReminder(e.target.value)} />
                </label>
                <label className="block">
                  <span className="label">Mark no-response after (minutes)</span>
                  <input className="input mt-1" type="number" min={0} step="any" value={finalWin} onChange={(e) => setFinalWin(e.target.value)} />
                </label>
                <p className="text-xs text-muted sm:col-span-2">Defaults follow the two-hour brief (reminder at 60 min, close at 120 min). Shorten them to test quickly, or use fast-forward on the campaign page.</p>
              </div>
            ) : (
              <label className="block">
                <span className="label">Admin token (if required)</span>
                <input className="input mt-1" type="password" value={adminToken} onChange={(e) => setAdminToken(e.target.value)} autoComplete="off" />
              </label>
            )}
            <button className="btn btn-primary" onClick={start} disabled={phase !== "idle"}>
              {phase === "starting" ? "Sending outreach…" : `Start campaign · email ${v.invitationCount} creator${v.invitationCount === 1 ? "" : "s"}`}
            </button>
            {apiError ? <p className="text-sm text-red" role="alert">{apiError.message}</p> : null}
          </div>
        ) : null}
      </div>

      <aside className="card h-fit space-y-3 p-4 text-sm">
        <h2 className="label accent-forest">Expected workbook</h2>
        <div>
          <div className="label">Sheet “Creators”</div>
          <p className="mt-1 font-mono text-xs text-muted">creator_id · name · email · niche · standard_fee · max_fee</p>
        </div>
        <div>
          <div className="label">Sheet “Invitations”</div>
          <p className="mt-1 font-mono text-xs text-muted">invite_id · creator_id · campaign · deliverables · post_deadline · manager_email</p>
        </div>
        <a href="/Glowleaf_Input_Template.xlsx" className="btn btn-secondary w-full" download>Download template</a>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
          <li>Header names are case-insensitive; extra columns are ignored.</li>
          <li>Dates: YYYY-MM-DD, DD/MM/YYYY or Excel dates.</li>
          <li>Fees in rupees; max_fee must be ≥ standard_fee.</li>
        </ul>
      </aside>
    </div>
  );
}
