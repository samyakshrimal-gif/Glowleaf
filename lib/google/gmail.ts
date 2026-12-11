import { config } from "../config";
import type { Repo } from "../store/types";
import type { EmailMessage } from "../types";
import { decrypt, encrypt } from "./crypto";
import { refreshAccessToken } from "./oauth";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

/** Returns a valid access token for the connected account, refreshing (and re-storing) it when needed. */
export async function getAccessToken(repo: Repo): Promise<{ token: string; email: string }> {
  const secret = config.googleClientSecret();
  if (!secret || !config.googleClientId()) throw new GmailError("Google sign-in is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).", false);
  const acct = await repo.getGmailAccount();
  if (!acct) throw new GmailError("Gmail is not connected. Use “Connect Gmail” first.", false);

  if (acct.access_token_enc && acct.access_expires_at && Date.parse(acct.access_expires_at) - Date.now() > 60000) {
    const t = decrypt(acct.access_token_enc, secret);
    if (t) return { token: t, email: acct.email };
  }
  const refresh = decrypt(acct.refresh_token_enc, secret);
  if (!refresh) throw new GmailError("Stored Gmail token can't be read (client secret changed?). Reconnect Gmail.", false);
  try {
    const r = await refreshAccessToken(refresh);
    await repo.updateGmailAccount({
      access_token_enc: encrypt(r.access_token, secret),
      access_expires_at: new Date(Date.now() + r.expires_in * 1000).toISOString(),
      ...(r.refresh_token ? { refresh_token_enc: encrypt(r.refresh_token, secret) } : {}),
      last_error: null,
    });
    return { token: r.access_token, email: acct.email };
  } catch (err) {
    const msg = (err as Error).message;
    const revoked = /invalid_grant/.test(msg);
    await repo.updateGmailAccount({ last_error: revoked ? "Gmail access was revoked or expired. Reconnect Gmail." : msg.slice(0, 300) });
    throw new GmailError(revoked ? "Gmail access was revoked or expired. Reconnect Gmail." : msg, !revoked);
  }
}

async function gmailFetch<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new GmailError(`Gmail API ${res.status}: ${body.error?.message ?? res.statusText}`, res.status === 429 || res.status >= 500);
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------- sending

function encodeHeader(value: string): string {
  // RFC 2047 encoded-word when the header has non-ASCII characters (₹, —, names).
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function safeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/** Builds an RFC 2822 plain-text message with threading headers. */
export function buildMime(e: Pick<EmailMessage, "to_email" | "subject" | "text_body" | "message_id" | "in_reply_to" | "reference_ids">, from: string, fromName = "Glowleaf Team"): string {
  const headers = [
    `From: ${encodeHeader(fromName)} <${safeHeader(from)}>`,
    `To: <${safeHeader(e.to_email)}>`,
    `Subject: ${encodeHeader(safeHeader(e.subject))}`,
    `Message-ID: ${safeHeader(e.message_id)}`,
    ...(e.in_reply_to ? [`In-Reply-To: ${safeHeader(e.in_reply_to)}`] : []),
    ...(e.reference_ids.length ? [`References: ${e.reference_ids.map(safeHeader).join(" ")}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(e.text_body, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
}

export async function sendViaGmail(repo: Repo, e: EmailMessage): Promise<{ id: string; threadId: string }> {
  const { token, email } = await getAccessToken(repo);
  const raw = Buffer.from(buildMime(e, email), "utf8").toString("base64url");
  return gmailFetch<{ id: string; threadId: string }>(token, "/messages/send", { method: "POST", body: JSON.stringify({ raw }) });
}

// ---------------------------------------------------------------- reading

interface Part {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: Part[];
  headers?: { name: string; value: string }[];
}

export interface GmailMessage {
  id: string;
  threadId: string;
  internalDate?: string;
  payload?: Part;
}

export function header(msg: GmailMessage, name: string): string | null {
  const h = msg.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : null;
}

function findPart(part: Part | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
  for (const p of part.parts ?? []) {
    const found = findPart(p, mime);
    if (found) return found;
  }
  return null;
}

/** Plain-text body; falls back to stripped HTML. */
export function bodyText(msg: GmailMessage): string {
  const text = findPart(msg.payload, "text/plain");
  if (text) return text;
  const html = findPart(msg.payload, "text/html");
  if (!html) return "";
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .trim();
}

export async function listRecentInbox(token: string, query = "in:inbox -from:me newer_than:3d", max = 50): Promise<string[]> {
  const r = await gmailFetch<{ messages?: { id: string }[] }>(token, `/messages?${new URLSearchParams({ q: query, maxResults: String(max) })}`);
  return (r.messages ?? []).map((m) => m.id);
}

export function getMessage(token: string, id: string, format: "metadata" | "full"): Promise<GmailMessage> {
  const qs = format === "metadata" ? "?format=metadata&metadataHeaders=From&metadataHeaders=Subject" : "?format=full";
  return gmailFetch<GmailMessage>(token, `/messages/${encodeURIComponent(id)}${qs}`);
}

/** Live check used by the UI: can we get a token and read the mailbox profile right now? */
export async function checkGmail(repo: Repo): Promise<{ ok: true; email: string; messagesTotal: number } | { ok: false; error: string }> {
  try {
    const { token } = await getAccessToken(repo);
    const p = await gmailFetch<{ emailAddress: string; messagesTotal: number }>(token, "/profile");
    return { ok: true, email: p.emailAddress, messagesTotal: p.messagesTotal };
  } catch (err) {
    const msg = err instanceof GmailError ? err.message : (err as Error)?.message ?? "Gmail check failed";
    return { ok: false, error: msg };
  }
}
