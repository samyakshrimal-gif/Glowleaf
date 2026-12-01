import { config } from "../config";

export const GMAIL_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

export function googleConfigured(): boolean {
  return Boolean(config.googleClientId() && config.googleClientSecret() && config.googleAllowedEmail());
}

export function redirectUri(): string {
  return `${config.appBaseUrl().replace(/\/$/, "")}/api/auth/google/callback`;
}

export function authUrl(state: string): string {
  const p = new URLSearchParams({
    client_id: config.googleClientId()!,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  if (config.googleAllowedEmail()) p.set("login_hint", config.googleAllowedEmail()!);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse & { error?: string; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(`Google token request failed: ${json.error ?? res.status}${json.error_description ? ` (${json.error_description})` : ""}`);
  }
  return json;
}

export function exchangeCode(code: string): Promise<TokenResponse> {
  return tokenRequest({
    code,
    client_id: config.googleClientId()!,
    client_secret: config.googleClientSecret()!,
    redirect_uri: redirectUri(),
    grant_type: "authorization_code",
  });
}

export function refreshAccessToken(refreshToken: string): Promise<TokenResponse> {
  return tokenRequest({
    refresh_token: refreshToken,
    client_id: config.googleClientId()!,
    client_secret: config.googleClientSecret()!,
    grant_type: "refresh_token",
  });
}

/** Reads the email from an id_token received directly from Google's token endpoint over TLS. */
export function emailFromIdToken(idToken: string | undefined): { email: string; verified: boolean } | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    if (typeof payload.email !== "string") return null;
    return { email: payload.email.toLowerCase(), verified: payload.email_verified === true || payload.email_verified === "true" };
  } catch {
    return null;
  }
}
