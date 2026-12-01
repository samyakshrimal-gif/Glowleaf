import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { encrypt, ownerCookieValue } from "@/lib/google/crypto";
import { emailFromIdToken, exchangeCode, GMAIL_SCOPES, googleConfigured } from "@/lib/google/oauth";
import { OWNER_COOKIE, STATE_COOKIE } from "@/lib/google/owner";
import { rateLimit, safeEqual } from "@/lib/http";
import { getRepo } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — Google redirects here. Verifies state, checks the account is the allowed one, stores encrypted tokens. */
export async function GET(req: Request) {
  const limited = rateLimit(req, "google-callback", 20);
  if (limited) return limited;
  const url = new URL(req.url);
  const back = (status: string, reason?: string) => {
    const to = new URL("/campaigns/new", url);
    to.searchParams.set("gmail", status);
    if (reason) to.searchParams.set("reason", reason.slice(0, 200));
    const res = NextResponse.redirect(to);
    res.cookies.delete({ name: STATE_COOKIE, path: "/api/auth/google" });
    return res;
  };
  if (!googleConfigured()) return back("not_configured");
  if (url.searchParams.get("error")) return back("error", url.searchParams.get("error") === "access_denied" ? "You cancelled the Google sign-in." : "Google returned an error.");

  const state = url.searchParams.get("state") ?? "";
  const cookieState = req.headers.get("cookie")?.match(new RegExp(`${STATE_COOKIE}=([^;]+)`))?.[1] ?? "";
  if (!state || !cookieState || !safeEqual(state, decodeURIComponent(cookieState))) return back("error", "Sign-in expired or came from another browser. Please try again.");
  const code = url.searchParams.get("code");
  if (!code) return back("error", "Google didn't return an authorisation code.");

  try {
    const tokens = await exchangeCode(code);
    const who = emailFromIdToken(tokens.id_token);
    const allowed = config.googleAllowedEmail()!;
    if (!who || !who.verified) return back("error", "Couldn't confirm the Google account's email.");
    if (who.email !== allowed) return back("error", `Signed in as ${who.email}, but only ${allowed} may connect.`);
    const granted = (tokens.scope ?? "").split(/\s+/);
    const missing = GMAIL_SCOPES.filter((s) => s.startsWith("https://") && !granted.includes(s));
    if (missing.length) return back("error", "Please tick both Gmail permissions (send and read) on the Google screen.");
    if (!tokens.refresh_token) return back("error", "Google didn't return a refresh token. Remove Glowleaf at myaccount.google.com/permissions and connect again.");

    const secret = config.googleClientSecret()!;
    await getRepo().saveGmailAccount({
      email: who.email,
      refresh_token_enc: encrypt(tokens.refresh_token, secret),
      access_token_enc: encrypt(tokens.access_token, secret),
      access_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
      scopes: tokens.scope ?? "",
      connected_at: new Date().toISOString(),
      last_polled_at: null,
      last_error: null,
    });
    const res = back("connected");
    res.cookies.set(OWNER_COOKIE, ownerCookieValue(who.email, secret), { httpOnly: true, secure: url.protocol === "https:", sameSite: "lax", path: "/", maxAge: 30 * 86400 });
    return res;
  } catch (err) {
    console.error(JSON.stringify({ app: "glowleaf", stage: "google_callback", error: (err as Error).message }));
    return back("error", "Couldn't complete the Google sign-in. Please try again.");
  }
}
