import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { resolve } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Real Nest app + real Postgres (the local docker one). Skipped when the database is not running.
let up = true;
const { client, db } = await import("../../db/client");
try {
  if (!new URL(process.env.DATABASE_URL!).hostname.match(/^(localhost|127\.0\.0\.1)$/)) throw new Error("tests must not run against a remote database");
  await client`select 1`;
} catch {
  up = false;
}

const strong = "a-long-enough-password";
let app: INestApplication;
let base = "";

const call = async (method: string, path: string, opts: { body?: unknown; token?: string } = {}) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) }, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> | null };
};
const register = (email: string, extra: object = {}) => call("POST", "/auth/register", { body: { email, password: strong, inviteCode: "let-me-in", ...extra } });

describe.skipIf(!up)("auth over HTTP (needs Postgres)", () => {
  beforeAll(async () => {
    await migrate(db, { migrationsFolder: resolve(__dirname, "../../../drizzle") });
    await client`delete from users where email like '%@test.invalid'`;
    const { AppModule } = await import("../../app.module");
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0);
    base = (await app.getUrl()).replace("[::1]", "localhost");
  });
  afterAll(async () => {
    await client`delete from users where email like '%@test.invalid'`;
    await app?.close();
    await client.end();
  });

  it("registers a user, returns a token, and /auth/me works with it", async () => {
    const r = await register("Alice@Test.Invalid"); // mixed case on purpose
    expect(r.status).toBe(201);
    expect(r.body!.user).toMatchObject({ email: "alice@test.invalid", role: "user" });
    const me = await call("GET", "/auth/me", { token: r.body!.token });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: "alice@test.invalid", role: "user" });
  });

  it("ignores a client that asks to be admin", async () => {
    const r = await register("sneaky@test.invalid", { role: "admin" });
    expect(r.status).toBe(201);
    expect(r.body!.user.role).toBe("user");
  });

  it("rejects a wrong or missing invite code, a short password, a bad email, and a duplicate", async () => {
    expect((await register("b1@test.invalid", { inviteCode: "nope" })).status).toBe(403);
    expect((await call("POST", "/auth/register", { body: { email: "b2@test.invalid", password: strong } })).status).toBe(403);
    expect((await register("b3@test.invalid", { password: "short" })).status).toBe(400);
    expect((await register("not-an-email")).status).toBe(400);
    expect((await register("alice@test.invalid")).status).toBe(409);
  });

  it("logs in with the right password and gives the same error for a wrong password and an unknown email", async () => {
    expect((await call("POST", "/auth/login", { body: { email: "ALICE@test.invalid", password: strong } })).status).toBe(200);
    const wrong = await call("POST", "/auth/login", { body: { email: "alice@test.invalid", password: "wrong-password-1" } });
    const unknown = await call("POST", "/auth/login", { body: { email: "nobody@test.invalid", password: "wrong-password-1" } });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body!.message).toBe(wrong.body!.message);
  });

  it("is private by default: no token or a bad token gets 401", async () => {
    expect((await call("GET", "/auth/me")).status).toBe(401);
    expect((await call("GET", "/auth/me", { token: "garbage" })).status).toBe(401);
    expect((await call("GET", "/api/stages")).status).toBe(401);
  });

  it("keeps health open and the old portfolio routes admin-only", async () => {
    expect((await call("GET", "/health")).status).toBe(200);
    const user = (await register("carol@test.invalid")).body!.token;
    expect((await call("GET", "/api/stages", { token: user })).status).toBe(403);

    const { signToken } = await import("../token");
    const [boss] = await client`insert into users (email, password_hash, role) values ('boss@test.invalid', 'x', 'admin') returning id`; // the guard now checks the user exists
    const admin = signToken({ sub: boss!.id, email: "boss@test.invalid", role: "admin" });
    expect((await call("GET", "/api/stages", { token: admin })).status).toBe(200);
  });
});
