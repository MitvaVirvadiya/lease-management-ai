import "reflect-metadata";
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createServer, type IncomingMessage, type Server } from "http";
import { resolve } from "path";
import { FILE_STORE } from "../file-store";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Real API + real Postgres + real S3 protocol (docker-compose `s3`) + a fake agents server. Skipped when the local services are not running.
let up = true;
const { client, db } = await import("../../db/client");
try {
  if (!new URL(process.env.DATABASE_URL!).hostname.match(/^(localhost|127\.0\.0\.1)$/)) throw new Error("tests must not run against a remote database");
  await client`select 1`;
  if (!(await fetch(process.env.S3_ENDPOINT!)).ok) throw new Error("s3 not up");
} catch {
  up = false;
}

// ---- fake agents service ----
type Mode = "ok" | "slow" | "scanned" | "down" | "broken" | "deletefail";
let mode: Mode = "ok";
let agentsServer: Server;
const seen = { index: [] as { bytes: number; key: string | undefined }[], checks: [] as { path: string; key: string | undefined; body: any }[], deletes: [] as { id: string; key: string | undefined }[] };
const FAKE_REPORT = { decision: "human_review", score: 82, reasons: [{ ruleId: "R6", effect: "review", why: "Entry notice not found" }], results: [{ ruleId: "R1", status: "compliant", quote: "Rent is Rs. 22,000", heading: "RENT", page: 1, reasoning: "ok" }], rules: [], runId: 7 };

const readBody = (req: IncomingMessage) => new Promise<Buffer>((res) => { const c: Buffer[] = []; req.on("data", (d) => c.push(d)).on("end", () => res(Buffer.concat(c))); });
const startFakeAgents = () =>
  new Promise<number>((ok) => {
    agentsServer = createServer(async (req, res) => {
      const body = await readBody(req);
      const send = (code: number, json: unknown) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(json));
      const key = req.headers["x-api-key"] as string | undefined;
      if (mode === "down") return send(503, { error: "UPSTREAM_UNAVAILABLE", message: "provider down" });
      if (req.method === "DELETE") {
        if (mode === "deletefail") return send(500, { error: "INTERNAL" });
        seen.deletes.push({ id: req.url!.split("/").pop()!, key });
        return send(200, { deleted: true });
      }
      if (req.method === "POST" && req.url === "/documents") {
        if (mode === "scanned") return send(422, { error: "NO_EXTRACTABLE_TEXT", message: "This PDF looks scanned: no text found." });
        if (mode === "slow") await new Promise((r) => setTimeout(r, 300)); // holds every upload between "already have it?" and "save it"
        seen.index.push({ bytes: body.length, key });
        const id = "00000000-0000-4000-8000-" + String(seen.index.length).padStart(12, "0");
        return send(201, { documentId: id, chunkCount: 5, alreadyExisted: false });
      }
      if (req.method === "POST" && /^\/documents\/[^/]+\/check$/.test(req.url!)) {
        seen.checks.push({ path: req.url!, key, body: JSON.parse(body.toString()) });
        return mode === "broken" ? send(200, { nonsense: true }) : send(200, FAKE_REPORT);
      }
      send(404, {});
    }).listen(0, () => ok((agentsServer.address() as { port: number }).port));
  });

// ---- helpers ----
const s3 = new S3Client({ region: "us-east-1", endpoint: process.env.S3_ENDPOINT, forcePathStyle: true });
const s3Keys = async () => ((await s3.send(new ListObjectsV2Command({ Bucket: "lease-pdfs", Prefix: "leases/" }))).Contents ?? []).map((o) => o.Key!);
const clearS3 = async () => {
  const keys = await s3Keys();
  if (keys.length) await s3.send(new DeleteObjectsCommand({ Bucket: "lease-pdfs", Delete: { Objects: keys.map((Key) => ({ Key })) } }));
};

let app: INestApplication;
let base = "";
const tok: Record<string, string> = {};
const pdf = (text: string) => Buffer.from(`%PDF-1.4\n${text}\n%%EOF`);

const call = async (method: string, path: string, opts: { token?: string; json?: unknown; file?: { bytes: Buffer; name?: string; field?: string; type?: string } } = {}) => {
  const headers: Record<string, string> = opts.token ? { Authorization: `Bearer ${opts.token}` } : {};
  let body: BodyInit | undefined;
  if (opts.file) {
    const f = new FormData();
    f.append(opts.file.field ?? "file", new Blob([new Uint8Array(opts.file.bytes)], { type: opts.file.type ?? "application/pdf" }), opts.file.name ?? "lease.pdf");
    body = f;
  } else if (opts.json !== undefined) {
    body = JSON.stringify(opts.json);
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(base + path, { method, headers, body });
  const raw = Buffer.from(await res.arrayBuffer());
  let json: any = null;
  try { json = JSON.parse(raw.toString()); } catch { /* binary */ }
  return { status: res.status, headers: res.headers, json, raw };
};
const upload = (who: string, bytes: Buffer, name = "lease.pdf") => call("POST", "/compliance/documents", { token: tok[who], file: { bytes, name } });
const docCount = async () => Number((await client`select count(*)::int as n from lease_documents where deleted_at is null`)[0]!.n); // live documents (tombstones excluded)
const rowCount = async () => Number((await client`select count(*)::int as n from lease_documents`)[0]!.n);

describe.skipIf(!up)("compliance over HTTP (needs Postgres + local s3)", () => {
  beforeAll(async () => {
    process.env.AGENTS_URL = `http://localhost:${await startFakeAgents()}`;
    await migrate(db, { migrationsFolder: resolve(__dirname, "../../../drizzle") });
    await client`delete from users where email like '%@test.invalid'`;
    await client`truncate rules restart identity`; // start from the 8 default rules (the app seeds them on boot), whatever other test files left behind
    const { hashPassword } = await import("../../auth/password");
    await client`insert into users (email, password_hash, role) values ('c-admin@test.invalid', ${await hashPassword("admin-password-1")}, 'admin')`;
    const { AppModule } = await import("../../app.module");
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0);
    base = (await app.getUrl()).replace("[::1]", "localhost");
    tok.admin = (await call("POST", "/auth/login", { json: { email: "c-admin@test.invalid", password: "admin-password-1" } })).json.token;
    for (const n of ["alice", "bob"]) tok[n] = (await call("POST", "/auth/register", { json: { email: `c-${n}@test.invalid`, password: "user-password-12", inviteCode: "let-me-in" } })).json.token;
  });
  beforeEach(async () => {
    mode = "ok";
    seen.index.length = 0;
    seen.checks.length = 0;
    await client`delete from lease_documents`; // checks cascade
    await clearS3();
  });
  afterAll(async () => {
    await client`truncate rules restart identity`; // leave the shared dev database with the 8 default rules
    await app.get((await import("../../rules/rules.service")).RulesService).seedIfEmpty();
    await client`delete from lease_documents`;
    await clearS3();
    await client`delete from users where email like '%@test.invalid'`;
    await app?.close();
    agentsServer?.close();
    await client.end();
  });

  // ---------- upload ----------
  it("stores a PDF: bytes in S3 under the owner's prefix, a row in the database, and the agents service gets the file plus the service key", async () => {
    const bytes = pdf("hello lease");
    const r = await upload("alice", bytes, "My Lease.pdf");
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ filename: "My Lease.pdf", sizeBytes: bytes.length });
    const keys = await s3Keys();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^leases\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/);
    expect(seen.index).toEqual([{ bytes: expect.any(Number), key: "test-agents-key" }]);
    expect(Object.keys(r.json)).not.toContain("s3Key"); // internals stay internal
  });

  it("daily upload cap (DAILY_UPLOAD_CAP): everyone shares it, a repeat of a file you already have does not count, and a refused upload spends nothing", async () => {
    process.env.DAILY_UPLOAD_CAP = "2";
    try {
      expect((await upload("alice", pdf("cap one"))).status).toBe(201);
      expect((await upload("bob", pdf("cap two"))).status).toBe(201); // a different user: the cap is for all users together
      const spent = seen.index.length;
      const again = await upload("alice", pdf("cap one")); // same file again: already stored, no AI cost, must still work at the cap
      expect(again.status).toBe(200);
      const refused = await upload("alice", pdf("cap three"));
      expect(refused.status).toBe(429);
      expect(refused.json.message).toMatch(/limit \(2 leases/);
      expect(seen.index.length).toBe(spent); // the agents service (embedding cost) was never called
      expect(await docCount()).toBe(2);
      expect(await s3Keys()).toHaveLength(2); // nothing stored for the refused file
      await client`update lease_documents set created_at = now() - interval '2 days'`; // yesterday's uploads do not count today
      expect((await upload("alice", pdf("cap four"))).status).toBe(201);
      delete process.env.DAILY_UPLOAD_CAP; // no cap configured = no limit
      expect((await upload("alice", pdf("cap five"))).status).toBe(201);
      expect((await upload("alice", pdf("cap six"))).status).toBe(201);
    } finally {
      delete process.env.DAILY_UPLOAD_CAP;
    }
  });

  it("quota endpoint: used, remaining and reset time follow the cap; no cap gives nulls; login required", async () => {
    expect((await call("GET", "/compliance/quota")).status).toBe(401);
    delete process.env.DAILY_UPLOAD_CAP;
    const none = (await call("GET", "/compliance/quota", { token: tok.alice })).json;
    expect(none).toMatchObject({ cap: null, used: 0, remaining: null });
    process.env.DAILY_UPLOAD_CAP = "3";
    try {
      expect((await call("GET", "/compliance/quota", { token: tok.alice })).json).toMatchObject({ cap: 3, used: 0, remaining: 3 });
      await upload("alice", pdf("quota one"));
      await upload("bob", pdf("quota two")); // another user's upload counts for everyone
      const two = (await call("GET", "/compliance/quota", { token: tok.alice })).json;
      expect(two).toMatchObject({ cap: 3, used: 2, remaining: 1 });
      expect(new Date(two.resetsAt).getTime()).toBeGreaterThan(Date.now()); // next 00:00 UTC
      expect(new Date(two.resetsAt).getUTCHours()).toBe(0);
      await upload("alice", pdf("quota three"));
      expect((await call("GET", "/compliance/quota", { token: tok.bob })).json).toMatchObject({ used: 3, remaining: 0 });
      process.env.DAILY_UPLOAD_CAP = "2"; // cap lowered below what is already used: remaining never goes negative
      expect((await call("GET", "/compliance/quota", { token: tok.bob })).json).toMatchObject({ cap: 2, used: 3, remaining: 0 });
    } finally {
      delete process.env.DAILY_UPLOAD_CAP;
    }
  });

  it("rejects: no token, no file, wrong field name, not a PDF (even with a PDF content type), and files over 10 MB", async () => {
    expect((await call("POST", "/compliance/documents", { file: { bytes: pdf("x") } })).status).toBe(401);
    expect((await call("POST", "/compliance/documents", { token: tok.alice })).status).toBe(400);
    expect((await call("POST", "/compliance/documents", { token: tok.alice, file: { bytes: pdf("x"), field: "pdf" } })).status).toBe(400);
    expect((await upload("alice", Buffer.from("MZ not a pdf at all"), "evil.pdf")).status).toBe(415);
    expect((await upload("alice", Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(10 * 1024 * 1024)]))).status).toBe(413);
    expect(await docCount()).toBe(0);
    expect(await s3Keys()).toHaveLength(0);
    expect(seen.index).toHaveLength(0);
  });

  it("uploading the same file again returns the same document (200) without calling the agents or S3 again; another user gets their own copy", async () => {
    const bytes = pdf("same file");
    const first = await upload("alice", bytes);
    const again = await upload("alice", bytes, "renamed.pdf");
    expect(again.status).toBe(200);
    expect(again.json.id).toBe(first.json.id);
    expect(seen.index).toHaveLength(1);
    expect(await s3Keys()).toHaveLength(1);
    const bob = await upload("bob", bytes);
    expect(bob.status).toBe(201);
    expect(bob.json.id).not.toBe(first.json.id);
    expect(await docCount()).toBe(2);
  });

  it("three simultaneous uploads of one file leave exactly one document and one S3 object", async () => {
    mode = "slow"; // without this the three requests run one after another and never really race
    const bytes = pdf("race");
    const rs = await Promise.all([upload("alice", bytes), upload("alice", bytes), upload("alice", bytes)]);
    expect(new Set(rs.map((r) => r.json.id)).size).toBe(1);
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1); // exactly one winner
    expect(seen.index).toHaveLength(3); // all three really were in flight together
    expect(await docCount()).toBe(1);
    expect(await s3Keys()).toHaveLength(1);
  });

  it("a scanned PDF is refused with the reason, and nothing is stored", async () => {
    mode = "scanned";
    const r = await upload("alice", pdf("scan"));
    expect(r.status).toBe(422);
    expect(r.json.message).toMatch(/scanned/);
    expect(r.json.code ?? r.json.message.code).toBeTruthy();
    expect(await docCount()).toBe(0);
    expect(await s3Keys()).toHaveLength(0);
  });

  it("when the analysis service is down: 503 with Retry-After, nothing stored", async () => {
    mode = "down";
    const r = await upload("alice", pdf("down"));
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("30");
    expect(await docCount()).toBe(0);
    expect(await s3Keys()).toHaveLength(0);
  });

  // ---------- check ----------
  it("runs a check with the ACTIVE rules only, stores the report with a rules snapshot, and keeps history", async () => {
    const id = (await upload("alice", pdf("lease A"))).json.id;
    await call("PATCH", "/admin/rules/R8", { token: tok.admin, json: { active: false } });
    try {
      const r = await call("POST", `/compliance/documents/${id}/check`, { token: tok.alice });
      expect(r.status).toBe(201);
      expect(r.json).toMatchObject({ decision: "human_review", score: 82 });
      const sent = seen.checks[0]!;
      expect(sent.key).toBe("test-agents-key");
      expect(sent.body.rules.map((x: { id: string }) => x.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7"]); // R8 is inactive
      expect(Object.keys(sent.body.rules[0]).sort()).toEqual(["id", "question", "requirement", "severity", "title"]);

      await call("POST", `/compliance/documents/${id}/check`, { token: tok.alice });
      const one = (await call("GET", `/compliance/documents/${id}`, { token: tok.alice })).json;
      expect(one.checks).toHaveLength(2);
      expect(one.checks[0].results[0]).toMatchObject({ ruleId: "R1", quote: "Rent is Rs. 22,000" });
      expect(one.checks[0].rules).toHaveLength(7); // the snapshot we SENT, not today's rulebook
    } finally {
      await call("PATCH", "/admin/rules/R8", { token: tok.admin, json: { active: true } });
    }
  });

  it("an unreadable agents answer becomes 502 and stores nothing; an outage becomes 503 and stores nothing", async () => {
    const id = (await upload("alice", pdf("lease B"))).json.id;
    mode = "broken";
    expect((await call("POST", `/compliance/documents/${id}/check`, { token: tok.alice })).status).toBe(502);
    mode = "down";
    const down = await call("POST", `/compliance/documents/${id}/check`, { token: tok.alice });
    expect(down.status).toBe(503);
    expect(down.headers.get("retry-after")).toBe("30");
    expect((await call("GET", `/compliance/documents/${id}`, { token: tok.alice })).json.checks).toHaveLength(0);
  });

  // ---------- who can see what (IDOR) ----------
  it("other users get 404 (not 403) for someone else's document, PDF and check; an admin can read but not run checks", async () => {
    const id = (await upload("alice", pdf("private"))).json.id;
    for (const [m, p] of [["GET", `/compliance/documents/${id}`], ["GET", `/compliance/documents/${id}/pdf`], ["POST", `/compliance/documents/${id}/check`]] as const) {
      expect((await call(m, p, { token: tok.bob })).status).toBe(404);
      expect((await call(m, p)).status).toBe(401);
    }
    expect((await call("GET", `/compliance/documents/${id}`, { token: tok.admin })).status).toBe(200);
    expect((await call("GET", `/compliance/documents/${id}/pdf`, { token: tok.admin })).status).toBe(200);
    expect((await call("POST", `/compliance/documents/${id}/check`, { token: tok.admin })).status).toBe(404);
    expect(seen.checks).toHaveLength(0);
    for (const bad of ["not-a-uuid", "00000000-0000-4000-8000-000000000000"]) expect((await call("GET", `/compliance/documents/${bad}`, { token: tok.alice })).status).toBe(404);
  });

  // ---------- delete my document ----------
  it("DELETE removes my document: S3 object, rows (document and checks) and the agents' copy; a second delete is 404", async () => {
    const id = (await upload("alice", pdf("to delete"))).json.id;
    await call("POST", `/compliance/documents/${id}/check`, { token: tok.alice });
    const [row] = await client`select agent_document_id from lease_documents where id = ${id}`;
    expect(await s3Keys()).toHaveLength(1);
    expect(Number((await client`select count(*)::int as n from compliance_checks where document_id = ${id}`)[0]!.n)).toBe(1);
    seen.deletes.length = 0;

    const r = await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice });
    expect(r.status).toBe(204);
    expect(await s3Keys()).toHaveLength(0);
    expect(await docCount()).toBe(0);
    expect(Number((await client`select count(*)::int as n from compliance_checks where document_id = ${id}`)[0]!.n)).toBe(0);
    expect(seen.deletes).toEqual([{ id: row!.agent_document_id, key: "test-agents-key" }]);
    expect((await call("GET", `/compliance/documents/${id}`, { token: tok.alice })).status).toBe(404);
    expect((await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice })).status).toBe(404);
  });

  it("DELETE on someone else's document is 404 and leaves everything untouched (an admin may not delete it either); anonymous is 401; a bad id is 404", async () => {
    const id = (await upload("alice", pdf("not yours"))).json.id;
    seen.deletes.length = 0;
    expect((await call("DELETE", `/compliance/documents/${id}`)).status).toBe(401);
    expect((await call("DELETE", `/compliance/documents/${id}`, { token: tok.bob })).status).toBe(404);
    expect((await call("DELETE", `/compliance/documents/${id}`, { token: tok.admin })).status).toBe(404);
    expect((await call("DELETE", "/compliance/documents/not-a-uuid", { token: tok.alice })).status).toBe(404);
    expect(await docCount()).toBe(1);
    expect(await s3Keys()).toHaveLength(1);
    expect(seen.deletes).toHaveLength(0);
    expect((await call("GET", `/compliance/documents/${id}`, { token: tok.alice })).status).toBe(200);
  });

  it("if the agents service fails, the delete answers 502 and KEEPS the row so a retry works; the retry then finishes the job", async () => {
    const id = (await upload("alice", pdf("agents will fail"))).json.id;
    mode = "deletefail";
    const bad = await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice });
    expect(bad.status).toBe(502);
    expect(await docCount()).toBe(1); // still listed: the user is not told it is gone
    mode = "down";
    expect((await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice })).status).toBe(503);
    expect(await docCount()).toBe(1);
    mode = "ok";
    expect((await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice })).status).toBe(204); // S3 object was already gone from the first attempt: still fine
    expect(await docCount()).toBe(0);
    expect(await s3Keys()).toHaveLength(0);
  });

  it("if S3 fails, the delete answers 502, keeps the row and does not touch the agents' copy", async () => {
    const id = (await upload("alice", pdf("s3 will fail"))).json.id;
    seen.deletes.length = 0;
    const store = app.get(FILE_STORE) as { delete: (k: string) => Promise<void> };
    const real = store.delete;
    store.delete = async () => { throw new Error("s3 unreachable"); };
    const bad = await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice });
    store.delete = real;
    expect(bad.status).toBe(502);
    expect(await docCount()).toBe(1);
    expect(seen.deletes).toHaveLength(0);
    expect((await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice })).status).toBe(204);
    expect(await docCount()).toBe(0);
  });

  it("two users who share one indexed copy: the agents' copy is deleted only with the last row", async () => {
    const a = (await upload("alice", pdf("shared lease"))).json.id;
    const b = (await upload("bob", pdf("shared lease"))).json.id;
    await client`update lease_documents set agent_document_id = (select agent_document_id from lease_documents where id = ${a}) where id = ${b}`; // what the real agents service does: same bytes, one indexed copy
    seen.deletes.length = 0;
    expect((await call("DELETE", `/compliance/documents/${a}`, { token: tok.alice })).status).toBe(204);
    expect(seen.deletes).toHaveLength(0);
    expect((await call("GET", `/compliance/documents/${b}`, { token: tok.bob })).status).toBe(200);
    expect((await call("DELETE", `/compliance/documents/${b}`, { token: tok.bob })).status).toBe(204);
    expect(seen.deletes).toHaveLength(1);
  });

  it("deleting does NOT give the daily upload back: at the cap, upload + delete + upload is still refused (429) and the quota still shows the used count", async () => {
    process.env.DAILY_UPLOAD_CAP = "2";
    try {
      const ids = [(await upload("alice", pdf("cap del one"))).json.id, (await upload("bob", pdf("cap del two"))).json.id];
      expect((await call("DELETE", `/compliance/documents/${ids[0]}`, { token: tok.alice })).status).toBe(204);
      expect((await call("DELETE", `/compliance/documents/${ids[1]}`, { token: tok.bob })).status).toBe(204);
      expect(await docCount()).toBe(0);
      expect((await call("GET", "/compliance/quota", { token: tok.alice })).json).toMatchObject({ cap: 2, used: 2, remaining: 0 });
      const spent = seen.index.length;
      expect((await upload("alice", pdf("cap del three"))).status).toBe(429);
      expect(seen.index.length).toBe(spent);
    } finally {
      delete process.env.DAILY_UPLOAD_CAP;
    }
  });

  it("a deleted document is a scrubbed tombstone that every read treats as missing (get, pdf, check, delete again, user list, admin list)", async () => {
    const id = (await upload("alice", pdf("secret lease text"), "Secret Name.pdf")).json.id;
    await upload("alice", pdf("kept lease"), "Kept.pdf");
    expect((await call("DELETE", `/compliance/documents/${id}`, { token: tok.alice })).status).toBe(204);
    const [t] = await client`select * from lease_documents where id = ${id}`;
    expect(t!.deleted_at).not.toBeNull();
    expect(JSON.stringify(t)).not.toMatch(/Secret Name/);
    expect([t!.filename, t!.content_hash, t!.s3_key, t!.size_bytes]).toEqual(["deleted", `deleted:${id}`, `deleted:${id}`, 0]);
    expect(await rowCount()).toBe(2);
    for (const [m, p] of [["GET", `/compliance/documents/${id}`], ["GET", `/compliance/documents/${id}/pdf`], ["POST", `/compliance/documents/${id}/check`], ["DELETE", `/compliance/documents/${id}`]] as const) {
      expect((await call(m, p, { token: tok.alice })).status).toBe(404);
      expect((await call(m, p, { token: tok.admin })).status).toBe(404);
    }
    const mine = (await call("GET", "/compliance/documents", { token: tok.alice })).json;
    expect(mine.items.map((d: any) => d.filename)).toEqual(["Kept.pdf"]);
    expect(mine.total).toBe(1);
    const all = (await call("GET", "/admin/compliance/documents", { token: tok.admin })).json;
    expect(all.items.map((d: any) => d.filename)).toEqual(["Kept.pdf"]);
    expect(all.total).toBe(1);
  });

  it("the same file can be uploaded again after deleting it (a new document that counts toward the cap)", async () => {
    process.env.DAILY_UPLOAD_CAP = "3";
    try {
      const bytes = pdf("upload me twice");
      const first = await upload("alice", bytes);
      expect((await call("DELETE", `/compliance/documents/${first.json.id}`, { token: tok.alice })).status).toBe(204);
      const again = await upload("alice", bytes);
      expect(again.status).toBe(201); // not "you already have this file"
      expect(again.json.id).not.toBe(first.json.id);
      expect((await call("GET", `/compliance/documents/${again.json.id}`, { token: tok.alice })).status).toBe(200);
      expect((await call("GET", "/compliance/quota", { token: tok.alice })).json).toMatchObject({ used: 2 });
      expect(await s3Keys()).toHaveLength(1);
    } finally {
      delete process.env.DAILY_UPLOAD_CAP;
    }
  });

  it("downloads the exact bytes as a non-executable inline PDF", async () => {
    const bytes = pdf("download me ✓");
    const id = (await upload("alice", bytes, 'we"ird/../name.pdf')).json.id;
    const r = await call("GET", `/compliance/documents/${id}/pdf`, { token: tok.alice });
    expect(r.status).toBe(200);
    expect(r.raw.equals(bytes)).toBe(true);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-security-policy")).toBe("sandbox");
    expect(r.headers.get("content-disposition")).toMatch(/^inline; filename="lease\.pdf"; filename\*=UTF-8''/);
    expect((await call("GET", `/compliance/documents/${id}`, { token: tok.alice })).json.filename).toBe("name.pdf"); // path parts and quotes stripped
  });

  // ---------- lists ----------
  it("a user lists only their own documents with the latest check; the admin lists everyone's with owners and can filter by status", async () => {
    const a = (await upload("alice", pdf("alice 1"))).json.id;
    await upload("alice", pdf("alice 2"));
    await upload("bob", pdf("bob 1"));
    await call("POST", `/compliance/documents/${a}/check`, { token: tok.alice });

    const mine = (await call("GET", "/compliance/documents", { token: tok.alice })).json;
    expect(mine.total).toBe(2);
    expect(mine.items.every((d: any) => !("owner" in d))).toBe(true);
    expect(mine.items.find((d: any) => d.id === a).latestCheck).toMatchObject({ decision: "human_review", score: 82 });
    expect(mine.items.filter((d: any) => d.latestCheck === null)).toHaveLength(1);

    expect((await call("GET", "/compliance/documents", { token: tok.bob })).json.total).toBe(1);
    expect((await call("GET", "/admin/compliance/documents", { token: tok.alice })).status).toBe(403);

    const all = (await call("GET", "/admin/compliance/documents", { token: tok.admin })).json;
    expect(all.total).toBe(3);
    expect(all.items.map((d: any) => d.owner.email).sort()).toEqual(["c-alice@test.invalid", "c-alice@test.invalid", "c-bob@test.invalid"]);
    expect((await call("GET", "/admin/compliance/documents?decision=human_review", { token: tok.admin })).json.total).toBe(1);
    expect((await call("GET", "/admin/compliance/documents?decision=unchecked", { token: tok.admin })).json.total).toBe(2);
    expect((await call("GET", "/admin/compliance/documents?decision=approved", { token: tok.admin })).json.total).toBe(0);
    expect((await call("GET", "/admin/compliance/documents?decision=bogus", { token: tok.admin })).status).toBe(400);
    expect((await call("GET", "/admin/compliance/documents?limit=1&offset=1", { token: tok.admin })).json).toMatchObject({ total: 3, limit: 1, items: expect.any(Array) });
    expect((await call("GET", "/compliance/documents?limit=1000", { token: tok.alice })).status).toBe(400);
  });
});
