import { config } from "../config";
import { safeEqual } from "../http";
import { readOwnerCookie } from "./crypto";

export const OWNER_COOKIE = "gl_owner";
export const STATE_COOKIE = "gl_oauth_state";

function cookieFrom(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return undefined;
}

/** The owner is whoever completed "Connect Gmail" as GOOGLE_ALLOWED_EMAIL in this browser (or holds ADMIN_TOKEN). */
export function ownerFromCookieValue(value: string | undefined): string | null {
  const secret = config.googleClientSecret();
  const allowed = config.googleAllowedEmail();
  if (!secret || !allowed) return null;
  const email = readOwnerCookie(value, secret);
  return email && email === allowed ? email : null;
}

export function isOwnerRequest(req: Request): boolean {
  const admin = config.adminToken();
  if (admin && safeEqual(req.headers.get("x-admin-token") ?? "", admin)) return true;
  return Boolean(ownerFromCookieValue(cookieFrom(req.headers.get("cookie"), OWNER_COOKIE)));
}
