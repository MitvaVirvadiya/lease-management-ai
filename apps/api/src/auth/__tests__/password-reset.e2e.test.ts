import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { configureProxyTrust } from "../../common/proxy";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { resolve } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Real Nest app + real Postgres (local only). Skipped when the database is not running.
let up = true;
const { client, db } = await import("../../db/client");
try {
  if (!new URL(process.env.DATABASE_URL!).hostname.match(/^(localhost|127\.0\.0\.1)$/)) throw new Error("tests must not run against a remote database");
  await client`select 1`;
} catch {
  up = false;
}

const strong = "a-long-enough-password";
const fresh = "brand-new-password-1";
let app: INestApplication;
let fakeIp = 0; // every request pretends to come from a different client, so the login/register rate limit (per IP) does not trip over this file's many sign-ups
let base = "";

const call = async (method: string, path: string, opts: { body?: unknown; token?: string } = {}) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.1.${Math.floor(++fakeIp / 250)}.${fakeIp % 250}`, ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) }, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> | null };
};
const register = async (email: string) => (await call("POST", "/auth/register", { body: { email, password: strong, inviteCode: "let-me-in" } })).body as { token: string; user: { id: string } };
const login = (email: string, password: string) => call("POST", "/auth/login", { body: { email, password } });
const issue = (adminToken: string, userId: string) => call("POST", `/admin/users/${userId}/reset-token`, { token: adminToken });
const reset = (token: string, newPassword = fresh) => call("POST", "/auth/reset-password", { body: { token, newPassword } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!up)("password change and one-time reset (needs Postgres)", () => {
  let admin: { token: string; id: string };
  beforeAll(async () => {
    await migrate(db, { migrationsFolder: resolve(__dirname, "../../../drizzle") });
    await client`delete from users where email like '%@pwreset.invalid'`;
    const { AppModule } = await import("../../app.module");
    const nest = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
    configureProxyTrust(nest);
    app = nest;
    await app.listen(0);
    base = (await app.getUrl()).replace("[::1]", "localhost");
    const a = await register("admin@pwreset.invalid");
    await client`update users set role = 'admin' where id = ${a.user.id}`;
    const l = await login("admin@pwreset.invalid", strong); // log in again so the token carries the admin role
    admin = { token: l.body!.token, id: a.user.id };
  });
  afterAll(async () => {
    await client`delete from users where email like '%@pwreset.invalid'`;
    await app?.close();
    await client.end();
  });

  it("a token works once, then is refused; the old password stops working", async () => {
    const u = await register("once@pwreset.invalid");
    const t = await issue(admin.token, u.user.id);
    expect(t.status).toBe(201);
    expect(t.body!.token.length).toBeGreaterThanOrEqual(43); // 32 bytes base64url
    expect((await reset(t.body!.token)).status).toBe(200);
    expect((await reset(t.body!.token, "another-new-password-2")).status).toBe(400);
    expect((await login("once@pwreset.invalid", strong)).status).toBe(401);
    expect((await login("once@pwreset.invalid", fresh)).status).toBe(200);
    expect((await login("once@pwreset.invalid", "another-new-password-2")).status).toBe(401);
  });

  it("stores only a hash of the token", async () => {
    const u = await register("hash@pwreset.invalid");
    const t = await issue(admin.token, u.user.id);
    const rows = await client`select token_hash from password_resets where user_id = ${u.user.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toBe(t.body!.token);
    expect(JSON.stringify(rows)).not.toContain(t.body!.token);
  });

  it("refuses an expired token and leaves the password alone", async () => {
    const u = await register("expired@pwreset.invalid");
    const t = await issue(admin.token, u.user.id);
    await client`update password_resets set expires_at = now() - interval '1 second' where user_id = ${u.user.id}`;
    expect((await reset(t.body!.token)).status).toBe(400);
    expect((await login("expired@pwreset.invalid", strong)).status).toBe(200);
  });

  it("the token expires 30 minutes after issue", async () => {
    const u = await register("ttl@pwreset.invalid");
    const t = await issue(admin.token, u.user.id);
    const ms = new Date(t.body!.expiresAt).getTime() - Date.now();
    expect(ms).toBeGreaterThan(29 * 60_000);
    expect(ms).toBeLessThanOrEqual(30 * 60_000);
  });

  it("refuses a wrong token, a short new password, and a missing token", async () => {
    const u = await register("wrong@pwreset.invalid");
    const t = await issue(admin.token, u.user.id);
    expect((await reset("not-the-token")).status).toBe(400);
    expect((await reset(t.body!.token, "short")).status).toBe(400);
    expect((await call("POST", "/auth/reset-password", { body: { newPassword: fresh } })).status).toBe(400);
    expect((await reset(t.body!.token)).status).toBe(200); // the real token was not burned by the failed attempts
  });

  it("only an admin can issue a token", async () => {
    const u = await register("victim@pwreset.invalid");
    const other = await register("nosy@pwreset.invalid");
    expect((await issue(other.token, u.user.id)).status).toBe(403);
    expect((await call("POST", `/admin/users/${u.user.id}/reset-token`)).status).toBe(401);
    expect((await issue(admin.token, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await call("POST", "/admin/users/not-a-uuid/reset-token", { token: admin.token })).status).toBe(400);
  });

  it("issuing a new token invalidates the previous unused one", async () => {
    const u = await register("twice@pwreset.invalid");
    const first = await issue(admin.token, u.user.id);
    const second = await issue(admin.token, u.user.id);
    expect((await reset(first.body!.token)).status).toBe(400);
    expect((await reset(second.body!.token)).status).toBe(200);
  });

  it("single use holds under concurrency: 8 simultaneous requests, exactly one wins", async () => {
    const u = await register("race@pwreset.invalid");
    const t = await issue(admin.token, u.user.id);
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => reset(t.body!.token, `racing-password-${i}-xx`)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400)).toHaveLength(7);
  });

  it("an old session token stops working after a reset", async () => {
    const u = await register("session@pwreset.invalid");
    expect((await call("GET", "/auth/me", { token: u.token })).status).toBe(200);
    await sleep(1100); // the guard compares in whole seconds
    const t = await issue(admin.token, u.user.id);
    await reset(t.body!.token);
    expect((await call("GET", "/auth/me", { token: u.token })).status).toBe(401);
    const l = await login("session@pwreset.invalid", fresh);
    expect((await call("GET", "/auth/me", { token: l.body!.token })).status).toBe(200);
  });

  it("change-password: needs the current password, enforces length, switches the password", async () => {
    const u = await register("change@pwreset.invalid");
    expect((await call("POST", "/auth/change-password", { body: { currentPassword: strong, newPassword: fresh } })).status).toBe(401);
    expect((await call("POST", "/auth/change-password", { token: u.token, body: { currentPassword: "wrong-wrong-wrong", newPassword: fresh } })).status).toBe(403);
    expect((await call("POST", "/auth/change-password", { token: u.token, body: { currentPassword: strong, newPassword: "short" } })).status).toBe(400);
    await sleep(1100);
    expect((await call("POST", "/auth/change-password", { token: u.token, body: { currentPassword: strong, newPassword: fresh } })).status).toBe(200);
    expect((await login("change@pwreset.invalid", strong)).status).toBe(401);
    expect((await login("change@pwreset.invalid", fresh)).status).toBe(200);
    expect((await call("GET", "/auth/me", { token: u.token })).status).toBe(401); // the old session ended too
  });
});
