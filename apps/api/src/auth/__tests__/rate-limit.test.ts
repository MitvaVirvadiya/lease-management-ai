import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { resolve } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AttemptLimiter } from "../rate-limit";

describe("AttemptLimiter (fake clock)", () => {
  it("allows max attempts, blocks the next with seconds left, and recovers after the window", () => {
    let t = 0;
    const l = new AttemptLimiter(3, 1000, () => t);
    expect([l.hit("k"), l.hit("k"), l.hit("k")]).toEqual([0, 0, 0]);
    t = 400;
    expect(l.hit("k")).toBe(1);
    t = 1000;
    expect(l.hit("k")).toBe(0);
  });
  it("keeps keys apart and reset clears one", () => {
    const l = new AttemptLimiter(1, 1000);
    l.hit("a");
    expect(l.hit("a")).toBeGreaterThan(0);
    expect(l.hit("b")).toBe(0);
    l.reset("a");
    expect(l.hit("a")).toBe(0);
  });
});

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
const post = async (path: string, body: unknown, xff?: string) => {
  const res = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(xff ? { "X-Forwarded-For": xff } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, retryAfter: res.headers.get("retry-after"), body: (await res.json().catch(() => null)) as Record<string, any> | null };
};
const login = (email: string, password: string, xff?: string) => post("/auth/login", { email, password }, xff);

describe.skipIf(!up)("login rate limit over HTTP (needs Postgres)", () => {
  beforeAll(async () => {
    await migrate(db, { migrationsFolder: resolve(__dirname, "../../../drizzle") });
    await client`delete from users where email like '%@rl.invalid'`;
    const { AppModule } = await import("../../app.module");
    const { configureProxyTrust } = await import("../../common/proxy");
    const nest = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
    configureProxyTrust(nest);
    app = nest;
    await app.listen(0);
    base = (await app.getUrl()).replace("[::1]", "localhost");
    expect((await post("/auth/register", { email: "real@rl.invalid", password: strong, inviteCode: "let-me-in" }, "10.0.0.1")).status).toBe(201);
  });
  afterAll(async () => {
    await client`delete from users where email like '%@rl.invalid'`;
    await app?.close();
    await client.end();
  });

  it("blocks the 6th failed attempt with 429 + Retry-After, even with the right password, and the message is the same for known and unknown emails", async () => {
    for (const email of ["real@rl.invalid", "ghost@rl.invalid"]) {
      const ip = email.startsWith("real") ? "10.1.0.1" : "10.1.0.2";
      for (let i = 0; i < 5; i++) expect((await login(email, "wrong-password-1", ip)).status).toBe(401);
    }
    const a = await login("real@rl.invalid", strong, "10.1.0.1");
    const b = await login("ghost@rl.invalid", strong, "10.1.0.2");
    expect(a.status).toBe(429);
    expect(b.status).toBe(429);
    expect(Number(a.retryAfter)).toBeGreaterThan(0);
    expect(Number(a.retryAfter)).toBeLessThanOrEqual(900);
    expect(a.body).toEqual(b.body);
    expect(a.body!.message).toMatch(/too many attempts/i);
  });

  it("limits per email and per IP separately: another IP or another email is not blocked", async () => {
    expect((await login("real@rl.invalid", strong, "10.1.0.9")).status).toBe(200);
    expect((await login("other@rl.invalid", "x-wrong-password", "10.1.0.1")).status).toBe(401);
  });

  it("a successful login resets the counter", async () => {
    for (let i = 0; i < 4; i++) await login("real@rl.invalid", "wrong-password-1", "10.2.0.1");
    expect((await login("real@rl.invalid", strong, "10.2.0.1")).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await login("real@rl.invalid", "wrong-password-1", "10.2.0.1")).status).toBe(401);
    expect((await login("real@rl.invalid", "wrong-password-1", "10.2.0.1")).status).toBe(429);
  });

  it("cannot be dodged by spoofing X-Forwarded-For: only the last hop (the proxy's) counts", async () => {
    for (let i = 0; i < 5; i++) expect((await login("real@rl.invalid", "wrong-password-1", `1.2.3.${i}, 10.3.0.1`)).status).toBe(401);
    expect((await login("real@rl.invalid", "wrong-password-1", "6.6.6.6, 10.3.0.1")).status).toBe(429);
    expect((await login("real@rl.invalid", strong, "7.7.7.7, 10.3.0.1")).status).toBe(429);
  });

  it("limits one IP trying many emails", async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await login(`user${i}@rl.invalid`, "wrong-password-1", "10.4.0.1")).status;
    expect(last).toBe(429);
  });

  it("limits register attempts per IP", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await post("/auth/register", { email: `r${i}@rl.invalid`, password: strong, inviteCode: "wrong" }, "10.5.0.1")).status;
    expect(last).toBe(429);
  });
});
