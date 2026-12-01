import type { ReactNode } from "react";
import type { EmailStatus, InvitationState } from "@/lib/types";

/** Minimal status indicator: 1px forest border, 8px square dot, mono uppercase label. */
export function StatusBadge({ label, dot = "var(--forest)", tone = "forest" }: { label: string; dot?: string; tone?: "forest" | "coral" | "gold" | "muted" }) {
  const border = tone === "coral" ? "border-coral/50" : tone === "gold" ? "border-gold/70" : tone === "muted" ? "border-grid/20" : "border-forest/20";
  const text = tone === "coral" ? "text-red" : tone === "gold" ? "text-amber" : tone === "muted" ? "text-muted" : "text-forest";
  return (
    <span className={`inline-flex items-center gap-2 border bg-paper px-3 py-1 font-mono text-[10px] uppercase tracking-widest whitespace-nowrap ${border} ${text}`}>
      <span className="h-2 w-2 shrink-0" style={{ background: dot }} aria-hidden />
      {label}
    </span>
  );
}

const STATE_STYLE: Record<InvitationState, { label: string; dot: string; tone: "forest" | "coral" | "gold" | "muted" }> = {
  VALIDATED: { label: "Validated", dot: "#c4c4bf", tone: "muted" },
  OUTREACH_SENT: { label: "Outreach sent", dot: "var(--grid)", tone: "muted" },
  REMINDER_SENT: { label: "Reminder sent", dot: "var(--grid)", tone: "muted" },
  AWAITING_FEE_CONFIRMATION: { label: "Awaiting confirm", dot: "var(--gold)", tone: "gold" },
  MAX_OFFER_SENT: { label: "Max offer sent", dot: "var(--gold)", tone: "gold" },
  CLARIFICATION_SENT: { label: "Clarifying", dot: "var(--gold)", tone: "gold" },
  CONFIRMED: { label: "Confirmed", dot: "var(--forest)", tone: "forest" },
  DECLINED: { label: "Declined", dot: "#9a9a94", tone: "muted" },
  NO_RESPONSE: { label: "No response", dot: "#c4c4bf", tone: "muted" },
  ESCALATED: { label: "Escalated", dot: "var(--coral)", tone: "coral" },
};

export function StateBadge({ state }: { state: InvitationState }) {
  const s = STATE_STYLE[state];
  return <StatusBadge label={s.label} dot={s.dot} tone={s.tone} />;
}

const EMAIL_STYLE: Record<EmailStatus, { label: string; dot: string; tone: "forest" | "coral" | "gold" | "muted" }> = {
  queued: { label: "Queued", dot: "#c4c4bf", tone: "muted" },
  sending: { label: "Sending", dot: "var(--gold)", tone: "gold" },
  sent: { label: "Sent", dot: "var(--forest)", tone: "forest" },
  simulated: { label: "Simulated · not sent", dot: "#3fcf7a", tone: "muted" },
  failed: { label: "Retrying", dot: "var(--gold)", tone: "gold" },
  dead: { label: "Failed", dot: "var(--coral)", tone: "coral" },
  suppressed: { label: "Suppressed", dot: "#9a9a94", tone: "muted" },
};

export function EmailStatusBadge({ status }: { status: EmailStatus }) {
  const s = EMAIL_STYLE[status];
  return <StatusBadge label={s.label} dot={s.dot} tone={s.tone} />;
}

export function ModeBadge({ mode }: { mode: "demo" | "live" }) {
  return mode === "demo" ? <StatusBadge label="Demo · simulated email" dot="#3fcf7a" tone="muted" /> : <StatusBadge label="Live · real email" />;
}

export function Stat({ label, value, hint, accent = "forest" }: { label: string; value: ReactNode; hint?: string; accent?: "forest" | "coral" | "mint" | "gold"; tone?: string }) {
  return (
    <div className="p-5">
      <div className={`label accent-${accent}`}>{label}</div>
      <div className="display mt-3 text-3xl font-semibold tabular-nums text-forest">{value}</div>
      {hint ? <div className="mt-1 font-mono text-[10px] uppercase tracking-widest text-muted">{hint}</div> : null}
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full border border-forest/20 bg-paper" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full bg-forest transition-all" style={{ width: `${value}%` }} />
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "error" | "warn" | "success"; title?: string; children?: ReactNode }) {
  const accent = tone === "error" ? "border-l-coral" : tone === "warn" ? "border-l-gold" : tone === "success" ? "border-l-[#3fcf7a]" : "border-l-forest";
  const text = tone === "error" ? "text-red" : tone === "warn" ? "text-amber" : "text-ink";
  return (
    <div className={`border border-line border-l-2 bg-paper px-4 py-3 text-sm ${accent} ${text}`} role={tone === "error" ? "alert" : "status"}>
      {title ? <div className="font-mono text-[11px] font-semibold uppercase tracking-widest">{title}</div> : null}
      {children ? <div className={title ? "mt-1.5" : ""}>{children}</div> : null}
    </div>
  );
}

export function PageHeader({ index, title, subtitle, actions }: { index?: string; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {index ? <div className="label mb-3">{index}</div> : null}
        <h1 className="text-4xl font-semibold leading-[0.95] tracking-tight text-forest sm:text-5xl">{title}</h1>
        {subtitle ? <div className="mt-3 text-sm text-muted">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** Container with four 10px L-shaped forest corner markers. */
export function CornerFrame({ children, className = "" }: { children: ReactNode; className?: string }) {
  const c = "pointer-events-none absolute h-2.5 w-2.5 border-forest";
  return (
    <div className={`relative border border-line bg-paper ${className}`}>
      <span className={`${c} -left-px -top-px border-l border-t`} aria-hidden />
      <span className={`${c} -right-px -top-px border-r border-t`} aria-hidden />
      <span className={`${c} -bottom-px -left-px border-b border-l`} aria-hidden />
      <span className={`${c} -bottom-px -right-px border-b border-r`} aria-hidden />
      {children}
    </div>
  );
}

/** Abstract network: the manager at the centre, AI / rules / email orbiting on dashed paths. */
export function TopologyGraph() {
  const nodes = [
    { a: -90, label: "GEMINI", color: "var(--mint)" },
    { a: 30, label: "RULES", color: "var(--gold)" },
    { a: 150, label: "EMAIL", color: "var(--coral)" },
  ];
  const r = 140;
  return (
    <div className="r-full mx-auto aspect-square w-full max-w-[450px] border border-line bg-paper">
      <svg viewBox="0 0 400 400" className="h-full w-full" role="img" aria-label="Manager at the centre, connected to AI, rules and email">
        <circle cx="200" cy="200" r={r} fill="none" stroke="var(--grid)" strokeOpacity="0.35" strokeDasharray="4 6" />
        <circle cx="200" cy="200" r="70" fill="none" stroke="var(--grid)" strokeOpacity="0.2" strokeDasharray="2 6" />
        <g className="orbit">
          {nodes.map((n) => {
            const x = 200 + r * Math.cos((n.a * Math.PI) / 180);
            const y = 200 + r * Math.sin((n.a * Math.PI) / 180);
            return (
              <g key={n.label}>
                <line x1="200" y1="200" x2={x} y2={y} stroke="var(--forest)" strokeOpacity="0.2" />
                <rect x={x - 9} y={y - 9} width="18" height="18" fill={n.color} stroke="var(--forest)" strokeWidth="1" />
              </g>
            );
          })}
        </g>
        <rect x="192" y="192" width="16" height="16" fill="var(--forest)" />
        <text x="200" y="232" textAnchor="middle" fontFamily="var(--font-mono-face), monospace" fontSize="10" letterSpacing="1.5" fill="var(--forest)">MANAGER</text>
        {nodes.map((n, i) => (
          <g key={`legend-${n.label}`} transform={`translate(${128 + i * 56} 372)`}>
            <rect width="8" height="8" y="-7" fill={n.color} stroke="var(--forest)" strokeWidth="0.75" />
            <text x="12" fontFamily="var(--font-mono-face), monospace" fontSize="8" letterSpacing="1" fill="var(--forest)">{n.label}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
