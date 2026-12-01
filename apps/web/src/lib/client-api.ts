"use client";

// Browser -> same-origin proxy -> API. The token is in an httpOnly cookie that this code cannot see.

export type CallResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; message: string; retryAfter?: number };

/** Nest sends `message` as a string, a list of strings, or (for unusable PDFs) an object with `message`. Make it one readable string. */
export function errorMessage(data: unknown, fallback: string): string {
  const m = (data as { message?: unknown } | null)?.message;
  if (typeof m === "string") return m;
  if (Array.isArray(m)) return m.join("; ");
  if (m && typeof m === "object" && typeof (m as { message?: unknown }).message === "string") return (m as { message: string }).message;
  return fallback;
}

export async function call<T>(path: string, init: RequestInit = {}): Promise<CallResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) } });
  } catch {
    return { ok: false, status: 0, message: "Could not reach the server. Check your connection and try again." };
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith("/api/auth/")) {
    window.location.assign("/login?expired=1"); // session ended: back to login
    return { ok: false, status: 401, message: "Your session ended. Please sign in again." };
  }
  if (!res.ok) return { ok: false, status: res.status, message: errorMessage(data, `Something went wrong (${res.status}).`), retryAfter: Number(res.headers.get("retry-after")) || undefined };
  return { ok: true, status: res.status, data: data as T };
}

export const proxy = (path: string) => `/api/proxy/${path.replace(/^\//, "")}`;
