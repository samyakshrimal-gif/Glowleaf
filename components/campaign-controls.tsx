"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { api } from "./api-client";

/** Start / refresh / fast-forward controls. While running, polls the campaign (which also runs due scheduled work). */
export function CampaignControls({ campaignId, status, mode }: { campaignId: string; status: "VALIDATED" | "RUNNING" | "COMPLETED"; mode: "demo" | "live" }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [auto, setAuto] = useState(true);
  const [, startTransition] = useTransition();

  useEffect(() => {
    if (status !== "RUNNING" || !auto) return;
    const id = setInterval(async () => {
      await api(`/api/campaigns/${campaignId}`);
      startTransition(() => router.refresh());
    }, 10000);
    return () => clearInterval(id);
  }, [status, auto, campaignId, router]);

  async function run(label: string, fn: () => Promise<{ ok: boolean; error?: { message: string } }>, success: string) {
    setBusy(label);
    setMessage(null);
    const res = await fn();
    setBusy(null);
    setMessage(res.ok ? { tone: "ok", text: success } : { tone: "err", text: res.error?.message ?? "Request failed." });
    startTransition(() => router.refresh());
  }

  const post = (url: string, body: unknown) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <div className="flex flex-wrap gap-2">
        {status === "VALIDATED" ? (
          <button className="btn btn-primary" disabled={busy !== null} onClick={() => run("start", () => post(`/api/campaigns/${campaignId}/start`, {}), "Outreach sent.")}>
            {busy === "start" ? "Starting…" : "Start campaign"}
          </button>
        ) : null}
        {status === "RUNNING" ? (
          <button className="btn btn-secondary" disabled={busy !== null} onClick={() => run("tick", () => api(`/api/campaigns/${campaignId}`), "Checked for due reminders and deadlines.")}>
            {busy === "tick" ? "Checking…" : "Run scheduler now"}
          </button>
        ) : null}
        {status === "RUNNING" && mode === "demo"
          ? [30, 60].map((m) => (
              <button key={m} className="btn btn-secondary" disabled={busy !== null} onClick={() => run(`ff${m}`, () => post("/api/test/fast-forward", { campaignId, minutes: m }), `Fast-forwarded ${m} minutes.`)}>
                {busy === `ff${m}` ? "…" : `Fast-forward ${m} min`}
              </button>
            ))
          : null}
      </div>
      {status === "RUNNING" ? (
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-[var(--leaf)]" /> Auto-refresh every 10 s
        </label>
      ) : null}
      {message ? <p className={`text-xs ${message.tone === "ok" ? "text-leaf-strong" : "text-red"}`} role="status">{message.text}</p> : null}
    </div>
  );
}
