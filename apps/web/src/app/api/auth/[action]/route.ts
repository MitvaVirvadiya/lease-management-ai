import { NextRequest, NextResponse } from "next/server";
import { apiBase, clientIpHeader, cookieOptions, sameOrigin, SESSION_COOKIE } from "@/lib/session";

// POST /api/auth/login | register | logout. The only place the token is turned into a cookie.
export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (!sameOrigin(req.headers)) return NextResponse.json({ message: "Cross-site request refused" }, { status: 403 });

  if (action === "logout") {
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE);
    return res;
  }
  if (action !== "login" && action !== "register") return NextResponse.json({ message: "Not found" }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: "Send JSON" }, { status: 400 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBase()}/auth/${action}`, { method: "POST", headers: { "Content-Type": "application/json", ...clientIpHeader(req.headers) }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  } catch {
    return NextResponse.json({ message: "The service is not reachable right now. Try again in a minute." }, { status: 503 });
  }

  const data = (await upstream.json().catch(() => ({}))) as { token?: string; user?: unknown; message?: string | string[] };
  if (!upstream.ok || !data.token) {
    const message = Array.isArray(data.message) ? data.message.join("; ") : (data.message ?? "Could not sign in");
    return NextResponse.json({ message }, { status: upstream.status === 200 ? 502 : upstream.status });
  }
  const res = NextResponse.json({ user: data.user });
  res.cookies.set(SESSION_COOKIE, data.token, cookieOptions()); // the token never goes back to the browser's JavaScript
  return res;
}
