import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { resolve } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Real Nest app + real Postgres (the local docker one). Skipped when the database is not running.
let up = true;
const { client, db } = await import("../../db/client");
try {
  if (!new URL(process.env.DATABASE_URL!).hostname.match(/^(localhost|127\.0\.0\.1)$/)) throw new Error("tests must not run against a remote database");
  await client`select 1`;
} catch {
  up = false;
}

let app: INestApplication;
let base = "";
let adminToken = "";
let userToken = "";
let seed: () => Promise<void>;

const call = async (method: string, path: string, opts: { body?: unknown; token?: string } = {}) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) }, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};
const admin = (method: string, path: string, body?: unknown) => call(method, path, { body, token: adminToken });
const activeIds = async () => (await call("GET", "/rules", { token: userToken })).body.map((r: { id: string }) => r.id);
const newRule = { title: "Pets", question: "Are pets allowed?", requirement: "The lease states the pet policy.", severity: "minor" };

describe.skipIf(!up)("rulebook over HTTP (needs Postgres)", () => {
  beforeAll(async () => {
    await migrate(db, { migrationsFolder: resolve(__dirname, "../../../drizzle") });
    await client`delete from users where email like '%@test.invalid'`;
    const { hashPassword } = await import("../../auth/password");
    await client`insert into users (email, password_hash, role) values ('rules-admin@test.invalid', ${await hashPassword("admin-password-1")}, 'admin')`;
    const { AppModule } = await import("../../app.module");
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0);
    base = (await app.getUrl()).replace("[::1]", "localhost");
    const { RulesService } = await import("../rules.service");
    seed = () => app.get(RulesService).seedIfEmpty();

    adminToken = (await call("POST", "/auth/login", { body: { email: "rules-admin@test.invalid", password: "admin-password-1" } })).body.token;
    userToken = (await call("POST", "/auth/register", { body: { email: "rules-user@test.invalid", password: "user-password-12", inviteCode: "let-me-in" } })).body.token;
  });
  beforeEach(async () => {
    await client`truncate rules restart identity`;
    await seed();
  });
  afterAll(async () => {
    await client`truncate rules restart identity`; // leave the shared dev database with the 8 default rules, not whatever this file made
    await seed();
    await client`delete from users where email like '%@test.invalid'`;
    await app?.close();
    await client.end();
  });

  it("seeds the 8 default rules as R1..R8, once, even if several instances start at the same time", async () => {
    await client`truncate rules restart identity`;
    await Promise.all([seed(), seed(), seed()]); // three "instances" racing
    const list = (await admin("GET", "/admin/rules")).body;
    expect(list.map((r: { id: string }) => r.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"]);
    expect(list[0]).toMatchObject({ title: "Rent amount and due date", severity: "critical", active: true });
    await seed();
    expect((await admin("GET", "/admin/rules")).body).toHaveLength(8);
  });

  it("users see active rules read-only (no search question); only admins see the admin routes", async () => {
    const mine = (await call("GET", "/rules", { token: userToken })).body;
    expect(mine).toHaveLength(8);
    expect(Object.keys(mine[0]).sort()).toEqual(["id", "requirement", "severity", "title"]);
    expect((await call("GET", "/rules")).status).toBe(401);
    for (const [m, p] of [["GET", "/admin/rules"], ["POST", "/admin/rules"], ["PATCH", "/admin/rules/R1"]] as const) {
      const body = m === "GET" ? undefined : newRule; // fetch refuses a body on GET
      expect((await call(m, p, { token: userToken, body })).status).toBe(403);
      expect((await call(m, p, { body })).status).toBe(401);
    }
  });

  it("creates a rule with the next number and records who did it", async () => {
    const res = await admin("POST", "/admin/rules", newRule);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: "R9", active: true, failAction: null, severity: "minor" });
    expect(res.body.updatedBy).toBeTruthy();
    expect(await activeIds()).toContain("R9");
  });

  it("never reuses a rule number after a rule is deactivated", async () => {
    await admin("PATCH", "/admin/rules/R8", { active: false });
    expect((await admin("POST", "/admin/rules", newRule)).body.id).toBe("R9");
  });

  it("rejects bad input", async () => {
    for (const bad of [{ ...newRule, title: "" }, { ...newRule, severity: "fatal" }, { ...newRule, requirement: "x".repeat(1001) }, {}]) expect((await admin("POST", "/admin/rules", bad)).status).toBe(400);
    expect((await admin("PATCH", "/admin/rules/R1", {})).status).toBe(400);
    expect((await admin("PATCH", "/admin/rules/R1", { severity: "huge" })).status).toBe(400);
  });

  it("edits a rule, sets and clears an action override, and 404s on unknown ids", async () => {
    expect((await admin("PATCH", "/admin/rules/R4", { title: "Notice of at least 45 days" })).body.title).toBe("Notice of at least 45 days");
    expect((await admin("PATCH", "/admin/rules/R4", { failAction: "reject" })).body.failAction).toBe("reject");
    expect((await admin("PATCH", "/admin/rules/R4", { failAction: null })).body.failAction).toBeNull();
    for (const id of ["R999", "R0", "abc", "R1;drop"]) expect((await admin("PATCH", `/admin/rules/${id}`, { title: "x" })).status).toBe(404);
  });

  it("deactivated rules leave the users' list and the agents' list but stay in the admin list; reactivating brings them back", async () => {
    await admin("PATCH", "/admin/rules/R7", { active: false });
    expect(await activeIds()).not.toContain("R7");
    const { RulesService } = await import("../rules.service");
    expect((await app.get(RulesService).activeForAgent()).map((r) => r.id)).not.toContain("R7");
    expect((await admin("GET", "/admin/rules")).body.find((r: { id: string }) => r.id === "R7").active).toBe(false);
    await admin("PATCH", "/admin/rules/R7", { active: true });
    expect(await activeIds()).toContain("R7");
  });

  it("the agents get exactly the fields they expect, with overrides omitted when unset", async () => {
    await admin("PATCH", "/admin/rules/R2", { notFoundAction: "ignore" });
    const { RulesService } = await import("../rules.service");
    const rules = await app.get(RulesService).activeForAgent();
    expect(Object.keys(rules[0]!).sort()).toEqual(["id", "question", "requirement", "severity", "title"]);
    expect(rules.find((r) => r.id === "R2")).toMatchObject({ notFoundAction: "ignore" });
    expect(rules.find((r) => r.id === "R2")).not.toHaveProperty("failAction");
  });

  it("will not let the last active critical rule be deactivated or downgraded", async () => {
    expect((await admin("PATCH", "/admin/rules/R1", { active: false })).status).toBe(200);
    expect((await admin("PATCH", "/admin/rules/R2", { active: false })).status).toBe(200);
    const blocked = await admin("PATCH", "/admin/rules/R3", { active: false });
    expect(blocked.status).toBe(422);
    expect(blocked.body.message).toMatch(/critical/);
    expect((await admin("PATCH", "/admin/rules/R3", { severity: "major" })).status).toBe(422);
    // promote another rule first, then the old one may go
    expect((await admin("PATCH", "/admin/rules/R4", { severity: "critical" })).status).toBe(200);
    expect((await admin("PATCH", "/admin/rules/R3", { active: false })).status).toBe(200);
    expect(await activeIds()).toContain("R4");
  });

  it("admins racing to remove every critical rule at once: the last one always survives", async () => {
    // 8 critical rules, 8 simultaneous "deactivate" requests. Without the lock each request would see the others still active and pass.
    for (const id of ["R4", "R5", "R6", "R7", "R8"]) await admin("PATCH", `/admin/rules/${id}`, { severity: "critical" });
    const results = await Promise.all(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"].map((id) => admin("PATCH", `/admin/rules/${id}`, { active: false })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(7);
    expect(results.filter((r) => r.status === 422)).toHaveLength(1);
    const critical = (await admin("GET", "/admin/rules")).body.filter((r: { active: boolean; severity: string }) => r.active && r.severity === "critical");
    expect(critical).toHaveLength(1);
  });

  it("caps the number of active rules", async () => {
    for (let i = 0; i < 12; i++) expect((await admin("POST", "/admin/rules", newRule)).status).toBe(201); // 8 + 12 = 20 active
    const over = await admin("POST", "/admin/rules", newRule);
    expect(over.status).toBe(422);
    expect(over.body.message).toMatch(/At most 20/);
    await admin("PATCH", "/admin/rules/R8", { active: false });
    expect((await admin("POST", "/admin/rules", newRule)).status).toBe(201); // freed a slot
    expect((await admin("PATCH", "/admin/rules/R8", { active: true })).status).toBe(422); // and it cannot be taken back over the cap
  });
});
