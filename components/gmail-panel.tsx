import { CornerFrame, Notice, StatusBadge } from "./ui";

export interface GmailState {
  configured: boolean;
  connectedEmail: string | null;
  allowedEmail: string | null;
  isOwner: boolean;
  lastError: string | null;
  lastPolledAt: string | null;
  /** Result of a live call to Gmail made while rendering this page. */
  live: { ok: true; email: string } | { ok: false; error: string } | null;
  /** Live campaigns open to every visitor (PUBLIC_LIVE_MODE). */
  publicLive?: boolean;
}

/** Status of the Gmail (Google sign-in) connection used for live campaigns. */
export function GmailPanel({ state, flash }: { state: GmailState; flash: { status: string; reason?: string } | null }) {
  const connected = Boolean(state.connectedEmail);
  return (
    <CornerFrame className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="label accent-coral">Live email · Gmail</div>
        {!state.configured ? (
          <StatusBadge label="Not set up" dot="#c4c4bf" tone="muted" />
        ) : connected ? (
          state.live && !state.live.ok ? (
            <StatusBadge label="Not working" dot="var(--coral)" tone="coral" />
          ) : (
            <StatusBadge label={state.live?.ok ? "Verified · working" : "Connected"} dot="var(--forest)" tone="forest" />
          )
        ) : (
          <StatusBadge label="Not connected" dot="var(--gold)" tone="gold" />
        )}
      </div>

      {flash?.status === "connected" ? <Notice tone="success" title="Gmail connected">Live campaigns will now send from your Gmail and read creator replies from your inbox.</Notice> : null}
      {flash?.status === "error" ? <Notice tone="error" title="Couldn't connect Gmail">{flash.reason ?? "Please try again."}</Notice> : null}

      {!state.configured ? (
        <p className="text-sm text-muted">
          Live email isn&apos;t set up on this deployment yet (needs <span className="font-mono text-xs">GOOGLE_CLIENT_ID</span>, <span className="font-mono text-xs">GOOGLE_CLIENT_SECRET</span> and <span className="font-mono text-xs">GOOGLE_ALLOWED_EMAIL</span>). Demo mode works without it.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">
            {connected ? (
              <>Sending from <span className="font-semibold text-forest">{state.connectedEmail}</span>. Replies from invited creators are picked up from the inbox every few minutes.</>
            ) : (
              <>Sign in with <span className="font-semibold text-forest">{state.allowedEmail}</span> to send outreach from that Gmail and read creators&apos; replies.</>
            )}
          </p>
          {state.live && !state.live.ok ? (
            <Notice tone="error" title="Gmail can't send right now">
              {state.live.error} Click “Reconnect Gmail” below and sign in again.
            </Notice>
          ) : null}
          {state.live?.ok ? (
            <p className="font-mono text-[10px] uppercase tracking-wide text-leaf-strong">Checked with Google just now: sending and inbox access OK.</p>
          ) : null}
          {state.lastPolledAt ? (
            <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Inbox last checked for replies: {new Date(state.lastPolledAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} IST</p>
          ) : null}
          {connected && !state.isOwner && !state.publicLive ? (
            <p className="font-mono text-[10px] uppercase tracking-wide text-amber">Live campaigns can only be started from a browser that signed in as {state.allowedEmail}.</p>
          ) : null}
          <a href="/api/auth/google/start" className={`btn ${connected && state.isOwner && !state.lastError ? "btn-secondary" : "btn-primary"}`}>
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden fill="currentColor"><path d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z" /><path d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z" /><path d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3.1a10 10 0 0 0 0 9l3.3-2.6Z" /><path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.5l3.3 2.6C7.2 7.8 9.4 6 12 6Z" /></svg>
            {connected ? (state.isOwner ? "Reconnect Gmail" : "Sign in with Google") : "Connect Gmail"}
          </a>
        </>
      )}
    </CornerFrame>
  );
}
