import { describe, expect, it } from "vitest";
import { isAllowedProxyPath } from "../proxy-path";
import { decodeSession, sameOrigin } from "../session";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (payload: object) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.sig`;
const now = 1_800_000_000_000;
const inHour = Math.floor(now / 1000) + 3600;

describe("decodeSession (display only, never a permission check)", () => {
  it("reads email, role and expiry from a token", () => {
    expect(decodeSession(token({ email: "a@b.co", role: "admin", exp: inHour }), now)).toEqual({ email: "a@b.co", role: "admin", expiresAt: inHour * 1000 });
  });
  it("treats expired, malformed and incomplete tokens as 'not logged in'", () => {
    expect(decodeSession(token({ email: "a@b.co", role: "user", exp: Math.floor(now / 1000) - 1 }), now)).toBeNull();
    for (const bad of [undefined, null, "", "abc", "a.b.c", "a.%%%.c", token({ email: "a@b.co", exp: inHour }), token({ email: "a@b.co", role: "root", exp: inHour }), token({ role: "user", exp: inHour }), token({ email: "a@b.co", role: "user" })]) {
      expect(decodeSession(bad as string, now)).toBeNull();
    }
  });
});

describe("proxy path filter", () => {
  it("allows only the API areas the app uses", () => {
    for (const ok of [["compliance", "documents"], ["compliance", "documents", "x", "pdf"], ["admin", "rules", "R1"], ["admin", "compliance", "documents"], ["rules"], ["auth", "me"], ["api", "leases"], ["health"]]) expect(isAllowedProxyPath(ok)).toBe(true);
  });
  it("blocks everything else, including login/register (they have their own routes), and path tricks", () => {
    for (const bad of [[], ["auth", "login"], ["auth", "register"], ["secret"], ["compliance", ".."], ["compliance", "..", "auth", "login"], ["compliance", ""], ["compliance", "a/b"], ["compliance", "a\\b"], ["compliance", "%2e%2e"], ["compliance", "%2E", "x"], ["compliance", ".%2e"], ["compliance%2f..", "x"], ["complianceX"], ["administrator"], ["rulesX"]]) expect(isAllowedProxyPath(bad)).toBe(false);
  });
});

describe("sameOrigin (cross-site request guard)", () => {
  const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });
  it("accepts a request from our own host", () => {
    expect(sameOrigin(h({ origin: "https://app.example.com", host: "app.example.com" }))).toBe(true);
    expect(sameOrigin(h({ origin: "http://localhost:3015", host: "localhost:3015" }))).toBe(true);
  });
  it("uses the forwarded host behind a load balancer", () => {
    expect(sameOrigin(h({ origin: "https://app.example.com", host: "10.0.0.5:3015", "x-forwarded-host": "app.example.com" }))).toBe(true);
  });
  it("refuses another site, a missing Origin, and garbage", () => {
    expect(sameOrigin(h({ origin: "https://evil.example", host: "app.example.com" }))).toBe(false);
    expect(sameOrigin(h({ origin: "https://app.example.com.evil.example", host: "app.example.com" }))).toBe(false);
    expect(sameOrigin(h({ host: "app.example.com" }))).toBe(false);
    expect(sameOrigin(h({ origin: "not a url", host: "app.example.com" }))).toBe(false);
    expect(sameOrigin(h({ origin: "https://app.example.com" }))).toBe(false);
  });
});

describe("proxy allow-list for password routes", () => {
  it("allows change-password but not reset-password (public, has its own route)", () => {
    expect(isAllowedProxyPath(["auth", "change-password"])).toBe(true);
    expect(isAllowedProxyPath(["auth", "reset-password"])).toBe(false);
  });
});
