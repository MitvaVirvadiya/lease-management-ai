import { NextRequest, NextResponse } from "next/server";
import { isAllowedProxyPath } from "@/lib/proxy-path";
import { apiBase, sameOrigin, SESSION_COOKIE } from "@/lib/session";

// Browser -> this route -> API. Adds the Bearer token from the httpOnly cookie, streams the body both ways (uploads and PDFs).
const FORWARD_RESPONSE_HEADERS = ["content-type", "content-disposition", "content-length", "retry-after", "cache-control", "x-content-type-options", "content-security-policy"];
const UPSTREAM_TIMEOUT_MS = 120_000; // a check can take up to ~100 s

async function handler(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (!isAllowedProxyPath(path)) return NextResponse.json({ message: "Not found" }, { status: 404 });

  const unsafe = !["GET", "HEAD"].includes(req.method);
  if (unsafe && !sameOrigin(req.headers)) return NextResponse.json({ message: "Cross-site request refused" }, { status: 403 });

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return NextResponse.json({ message: "Not signed in" }, { status: 401 });

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const type = req.headers.get("content-type");
  if (type) headers["Content-Type"] = type;

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBase()}/${path.join("/")}${req.nextUrl.search}`, {
      method: req.method,
      headers,
      body: unsafe ? req.body : undefined,
      // @ts-expect-error `duplex` is required by Node's fetch to stream a request body; it is missing from the DOM typings
      duplex: "half",
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return NextResponse.json({ message: "The service is not reachable right now. Try again in a minute." }, { status: 503, headers: { "Retry-After": "30" } });
  }

  const out = new Headers();
  for (const h of FORWARD_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  const res = new NextResponse(upstream.body, { status: upstream.status, headers: out });
  if (upstream.status === 401) res.cookies.delete(SESSION_COOKIE); // the API no longer accepts this token (expired or revoked): drop it so the user is sent to log in again
  return res;
}

export { handler as GET, handler as POST, handler as PATCH, handler as PUT, handler as DELETE };
