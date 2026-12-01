import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Small crypto helpers for the Gmail connection.
 * Keys are derived from GOOGLE_CLIENT_SECRET (server-only), so no extra secret is needed.
 * Rotating the client secret invalidates stored tokens and owner cookies: reconnect Gmail afterwards.
 */

function key(secret: string, purpose: string): Buffer {
  return createHash("sha256").update(`glowleaf:${purpose}:${secret}`).digest();
}

/** AES-256-GCM. Output: base64url(iv).base64url(tag).base64url(ciphertext) */
export function encrypt(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret, "token"), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(blob: string, secret: string): string | null {
  try {
    const [iv, tag, enc] = blob.split(".").map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", key(secret, "token"), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", key(secret, "cookie")).update(payload).digest("base64url");
}

/** Signed value "payload.signature" for cookies. */
export function signValue(payload: string, secret: string): string {
  const p = Buffer.from(payload, "utf8").toString("base64url");
  return `${p}.${sign(p, secret)}`;
}

export function verifyValue(value: string | undefined, secret: string): string | null {
  if (!value) return null;
  const [p, s] = value.split(".");
  if (!p || !s) return null;
  const expected = Buffer.from(sign(p, secret));
  const got = Buffer.from(s);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  return Buffer.from(p, "base64url").toString("utf8");
}

/** Owner cookie payload: "email|expiresAtMs". */
export function ownerCookieValue(email: string, secret: string, days = 30): string {
  return signValue(`${email.toLowerCase()}|${Date.now() + days * 86400000}`, secret);
}

export function readOwnerCookie(value: string | undefined, secret: string): string | null {
  const payload = verifyValue(value, secret);
  if (!payload) return null;
  const [email, exp] = payload.split("|");
  if (!email || !(Number(exp) > Date.now())) return null;
  return email;
}
