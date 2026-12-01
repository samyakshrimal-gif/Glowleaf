import "server-only";
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { ServiceError } from "./services/workflow";
import { StoreError } from "./store/types";

/** Consistent JSON envelope: { ok: true, data } or { ok: false, error: { code, message, details? } }. */
export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true, data }, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json({ ok: false, error: { code, message, ...(details !== undefined ? { details } : {}) } }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Maps known errors to HTTP responses. Never leaks stack traces or secrets. */
export function handleError(err: unknown) {
  if (err instanceof ServiceError) return fail(err.status, err.code, err.message, err.details);
  if (err instanceof StoreError) return fail(err.code === "SCHEMA_MISSING" ? 503 : 500, err.code, err.message);
  console.error(JSON.stringify({ app: "glowleaf", stage: "unhandled", name: (err as Error)?.name, message: (err as Error)?.message }));
  return fail(500, "INTERNAL_ERROR", "Something went wrong on the server. Please try again.");
}

// Best-effort per-instance rate limiting (serverless instances do not share memory).
const buckets = new Map<string, { count: number; reset: number }>();

export function rateLimit(req: Request, key: string, limit: number, windowMs = 60000) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
  const id = `${key}:${ip}`;
  const now = Date.now();
  const b = buckets.get(id);
  if (!b || b.reset < now) {
    buckets.set(id, { count: 1, reset: now + windowMs });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
    return null;
  }
  b.count++;
  if (b.count > limit) return fail(429, "RATE_LIMITED", "Too many requests. Please wait a minute and try again.");
  return null;
}

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    throw new ServiceError(400, "INVALID_JSON", "Request body must be a JSON object.");
  }
}
