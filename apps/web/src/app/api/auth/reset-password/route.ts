import { NextRequest, NextResponse } from "next/server";
import { apiBase, clientIpHeader, sameOrigin } from "@/lib/session";

// POST /api/auth/reset-password: public (the one-time token is the credential). Forwards {token, newPassword}; sets no cookie.
export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers)) return NextResponse.json({ message: "Cross-site request refused" }, { status: 403 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: "Send JSON" }, { status: 400 });
  }
  let upstream: Response;
  try {
    upstream = await fetch(`${apiBase()}/auth/reset-password`, { method: "POST", headers: { "Content-Type": "application/json", ...clientIpHeader(req.headers) }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  } catch {
    return NextResponse.json({ message: "The service is not reachable right now. Try again in a minute." }, { status: 503 });
  }
  const data = (await upstream.json().catch(() => ({}))) as { message?: string | string[] };
  if (!upstream.ok) return NextResponse.json({ message: Array.isArray(data.message) ? data.message.join("; ") : (data.message ?? "Could not reset the password") }, { status: upstream.status });
  return NextResponse.json({ ok: true });
}
