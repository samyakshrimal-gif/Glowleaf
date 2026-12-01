import type { ReactNode } from "react";
import type { EmailStatus, InvitationState } from "@/lib/types";

const STATE_STYLE: Record<InvitationState, { label: string; cls: string }> = {
  VALIDATED: { label: "Validated", cls: "bg-[#f1f1ec] text-muted" },
  OUTREACH_SENT: { label: "Outreach sent", cls: "bg-blue-soft text-blue" },
  REMINDER_SENT: { label: "Reminder sent", cls: "bg-blue-soft text-blue" },
  AWAITING_FEE_CONFIRMATION: { label: "Awaiting fee confirmation", cls: "bg-amber-soft text-amber" },
  MAX_OFFER_SENT: { label: "Max offer sent", cls: "bg-amber-soft text-amber" },
  CLARIFICATION_SENT: { label: "Clarification sent", cls: "bg-amber-soft text-amber" },
  CONFIRMED: { label: "Confirmed", cls: "bg-leaf-soft text-leaf-strong" },
  DECLINED: { label: "Declined", cls: "bg-[#f1f1ec] text-ink" },
  NO_RESPONSE: { label: "No response", cls: "bg-[#f1f1ec] text-muted" },
  ESCALATED: { label: "Escalated", cls: "bg-red-soft text-red" },
};

export function StateBadge({ state }: { state: InvitationState }) {
  const s = STATE_STYLE[state];
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${s.cls}`}>{s.label}</span>;
}

const EMAIL_STYLE: Record<EmailStatus, string> = {
  queued: "bg-[#f1f1ec] text-muted",
  sending: "bg-blue-soft text-blue",
  sent: "bg-leaf-soft text-leaf-strong",
  simulated: "bg-blue-soft text-blue",
  failed: "bg-amber-soft text-amber",
  dead: "bg-red-soft text-red",
  suppressed: "bg-[#f1f1ec] text-muted",
};

export function EmailStatusBadge({ status }: { status: EmailStatus }) {
  const label = status === "simulated" ? "Simulated (not sent)" : status === "dead" ? "Failed" : status === "failed" ? "Retrying" : status[0].toUpperCase() + status.slice(1);
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${EMAIL_STYLE[status]}`}>{label}</span>;
}

export function ModeBadge({ mode }: { mode: "demo" | "live" }) {
  return mode === "demo" ? (
    <span className="inline-flex rounded-full border border-blue/30 bg-blue-soft px-2 py-0.5 text-xs font-semibold text-blue">Demo · simulated email</span>
  ) : (
    <span className="inline-flex rounded-full border border-leaf/30 bg-leaf-soft px-2 py-0.5 text-xs font-semibold text-leaf-strong">Live · real email</span>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: "leaf" | "red" | "amber" }) {
  const color = tone === "leaf" ? "text-leaf-strong" : tone === "red" ? "text-red" : tone === "amber" ? "text-amber" : "text-ink";
  return (
    <div className="card px-4 py-3">
      <div className="label">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-muted">{hint}</div> : null}
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-[#ecece6]" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-leaf transition-all" style={{ width: `${value}%` }} />
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "error" | "warn" | "success"; title?: string; children?: ReactNode }) {
  const cls =
    tone === "error" ? "border-red/30 bg-red-soft text-red" : tone === "warn" ? "border-amber/30 bg-amber-soft text-amber" : tone === "success" ? "border-leaf/30 bg-leaf-soft text-leaf-strong" : "border-blue/20 bg-blue-soft text-blue";
  return (
    <div className={`rounded-lg border px-4 py-3 text-sm ${cls}`} role={tone === "error" ? "alert" : "status"}>
      {title ? <div className="font-semibold">{title}</div> : null}
      {children ? <div className={title ? "mt-1" : ""}>{children}</div> : null}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle ? <div className="mt-1 text-sm text-muted">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
