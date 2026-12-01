"use client";

export interface ApiError {
  code: string;
  message: string;
  details?: unknown;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/** Fetch wrapper that always resolves to the API envelope, even on network failure or a 60s timeout. */
export async function api<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60000) });
    const body = await res.json().catch(() => null);
    if (body && typeof body === "object" && "ok" in body) return body as ApiResult<T>;
    return { ok: false, error: { code: `HTTP_${res.status}`, message: `Unexpected server response (${res.status}).` } };
  } catch (err) {
    const timeout = (err as Error)?.name === "TimeoutError";
    return { ok: false, error: { code: timeout ? "TIMEOUT" : "NETWORK", message: timeout ? "The server took too long to respond. Please retry." : "Could not reach the server. Check your connection and retry." } };
  }
}
