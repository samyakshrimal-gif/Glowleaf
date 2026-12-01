"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { api } from "./api-client";

interface Option {
  invite: string;
  name: string;
  state: string;
  open: boolean;
}

const PRESETS: { label: string; text: string }[] = [
  { label: "Accept", text: "Yes, sounds good. Happy to collaborate." },
  { label: "Ask ₹12,000", text: "My usual rate is ₹12,000. Can you do that?" },
  { label: "Confirm ₹12,000", text: "Great, I confirm ₹12,000. Let's do it." },
  { label: "Ask ₹18,000", text: "I charge ₹18,000 for this type of collaboration." },
  { label: "Accept max", text: "Okay, ₹14,000 works for me. Deal." },
  { label: "Push higher", text: "I have 400k followers and another brand offered more. I need at least ₹16,000." },
  { label: "Decline", text: "Sorry, I'm not interested in this campaign." },
  { label: "Unclear", text: "Let me think about it." },
  { label: "Exclusivity", text: "I can do this, but I require category exclusivity for 30 days." },
  { label: "Ad usage", text: "I would also like additional payment for usage rights in paid advertisements." },
  { label: "Fee + conditions", text: "I can do ₹15,000, but I also need exclusivity and permission to reuse the video in ads." },
  { label: "Opt out", text: "Please remove me from your mailing list. Do not contact me again." },
];

interface Outcome {
  status: string;
  message: string;
  inviteCode: string | null;
  classification: { intent: string; acceptance_status: string; requested_fee: number | null; confidence: number; source: string; ai_error: string | null } | null;
  decision: { action: string; from: string; to: string } | null;
}

export function SimulateReply({ campaignId, options }: { campaignId: string; options: Option[] }) {
  const router = useRouter();
  const firstOpen = options.find((o) => o.open)?.invite ?? options[0]?.invite ?? "";
  const [invite, setInvite] = useState(firstOpen);
  const [text, setText] = useState("");
  const [messageId, setMessageId] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function send() {
    setBusy(true);
    setError(null);
    setOutcome(null);
    const res = await api<Outcome>("/api/test/simulate-reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId, inviteId: invite, text, ...(messageId.trim() ? { messageId: messageId.trim() } : {}) }),
    });
    setBusy(false);
    if (res.ok) {
      setOutcome(res.data);
      setText("");
    } else setError(res.error.message);
    startTransition(() => router.refresh());
  }

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Simulate a creator reply</h2>
        <span className="rounded-full bg-blue-soft px-2 py-0.5 text-xs font-semibold text-blue">Demo</span>
      </div>
      <p className="mt-1 text-xs text-muted">Runs the same pipeline as a real inbound email: matching, Gemini reading, business rules, emails.</p>
      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="label">Invitation</span>
          <select className="input mt-1" value={invite} onChange={(e) => setInvite(e.target.value)}>
            {options.map((o) => (
              <option key={o.invite} value={o.invite}>
                {o.invite} · {o.name} · {o.state.replaceAll("_", " ").toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.label} type="button" onClick={() => setText(p.text)} className="rounded-full border border-line px-2.5 py-1 text-xs hover:border-leaf hover:text-leaf-strong">
              {p.label}
            </button>
          ))}
        </div>
        <label className="block">
          <span className="label">Reply text</span>
          <textarea className="input mt-1 min-h-24" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type what the creator writes back…" />
        </label>
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">Advanced: message ID (reuse one to test duplicate delivery)</summary>
          <input className="input mt-2" value={messageId} onChange={(e) => setMessageId(e.target.value)} placeholder="<reply-1@creator.example>" />
        </details>
        <button className="btn btn-primary w-full" disabled={busy || !text.trim() || !invite} onClick={send}>
          {busy ? "Processing reply…" : "Send reply as creator"}
        </button>
        {error ? <p className="text-sm text-red" role="alert">{error}</p> : null}
        {outcome ? (
          <div className="rounded-lg border border-line bg-bg p-3 text-xs" role="status">
            <div className="font-semibold text-ink">{outcome.status === "duplicate" ? "Duplicate — ignored" : outcome.decision ? `${outcome.decision.from.replaceAll("_", " ")} → ${outcome.decision.to.replaceAll("_", " ")}` : outcome.status}</div>
            <p className="mt-1 text-muted">{outcome.message}</p>
            {outcome.classification ? (
              <p className="mt-1 font-mono text-[11px] text-muted">
                {outcome.classification.source === "gemini" ? "Gemini" : "Rules fallback"} · {outcome.classification.intent} · {outcome.classification.acceptance_status}
                {outcome.classification.requested_fee !== null ? ` · fee ${outcome.classification.requested_fee}` : ""} · conf {outcome.classification.confidence.toFixed(2)}
                {outcome.classification.ai_error ? ` · AI: ${outcome.classification.ai_error}` : ""}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
