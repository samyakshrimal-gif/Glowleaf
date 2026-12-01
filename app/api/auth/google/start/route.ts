import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { authUrl, googleConfigured } from "@/lib/google/oauth";
import { STATE_COOKIE } from "@/lib/google/owner";
import { rateLimit } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — starts "Connect Gmail": redirects to Google's consent screen with a CSRF state cookie. */
export async function GET(req: Request) {
  const limited = rateLimit(req, "google-start", 20);
  if (limited) return limited;
  const base = new URL(req.url);
  if (!googleConfigured()) return NextResponse.redirect(new URL("/campaigns/new?gmail=not_configured", base));
  const state = randomBytes(24).toString("base64url");
  const res = NextResponse.redirect(authUrl(state));
  res.cookies.set(STATE_COOKIE, state, { httpOnly: true, secure: base.protocol === "https:", sameSite: "lax", path: "/api/auth/google", maxAge: 600 });
  return res;
}
