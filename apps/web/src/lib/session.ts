// The login token (a JWT issued by the API) lives in an httpOnly cookie set by THIS server. Browser JavaScript can never read it,
// so a script injected into a page cannot steal it. The browser only ever talks to this Next server (same origin), which adds
// the token when it forwards a request to the API. That also means no CORS and no cross-site cookies.

export const SESSION_COOKIE = "lease_session";
export const SESSION_MAX_AGE_S = 8 * 60 * 60; // same as the token's own 8 h life

export type SessionInfo = { email: string; role: "user" | "admin"; expiresAt: number };

/**
 * Reads who is logged in from the token WITHOUT verifying the signature (this server does not know the signing secret, on purpose).
 * Use it only for convenience: redirecting to the login page and deciding which links to show.
 * It is never a permission check. The API verifies the signature on every request and decides what is allowed.
 */
export function decodeSession(token: string | undefined | null, now = Date.now()): SessionInfo | null {
  if (!token) return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const p = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { email?: unknown; role?: unknown; exp?: unknown };
    if (typeof p.email !== "string" || (p.role !== "user" && p.role !== "admin") || typeof p.exp !== "number") return null;
    if (p.exp * 1000 <= now) return null; // expired
    return { email: p.email, role: p.role, expiresAt: p.exp * 1000 };
  } catch {
    return null;
  }
}

export const cookieOptions = () => ({ httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_MAX_AGE_S });

export const apiBase = () => (process.env.API_URL ?? "http://localhost:4005").replace(/\/$/, "");

/**
 * Cross-site request forgery guard for anything that changes data. Browsers always send `Origin` on fetch POST/PATCH,
 * and it must match the host the browser used to reach us. (SameSite=Lax on the cookie is the second layer.)
 */
export function sameOrigin(headers: { get(name: string): string | null }): boolean {
  const origin = headers.get("origin");
  if (!origin) return false;
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * The chain in production is browser -> Caddy -> this web server -> API. The API rate-limits logins per client address, but it only sees
 * THIS server's address unless we pass the visitor's on: without this every visitor would share one bucket and 30 logins by anyone would lock everybody out.
 * Caddy puts the address it saw as the LAST entry of X-Forwarded-For (and does not trust what the client wrote), so we forward exactly that entry;
 * the API then reads the last entry too (`trust proxy` = 1). Returns no header when there is none (local dev without Caddy).
 */
export function clientIpHeader(headers: { get(name: string): string | null }): Record<string, string> {
  const last = headers.get("x-forwarded-for")?.split(",").pop()?.trim();
  return last ? { "X-Forwarded-For": last } : {};
}
