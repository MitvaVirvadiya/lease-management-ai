import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { closePool, getPool } from "../../db/pool.js";
import { migrate } from "../../db/migrate.js";
import { getStats } from "../stats.js";

process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5432/lease_os";

let dbUp = true;
try {
  await getPool().query("select 1");
} catch {
  dbUp = false;
}

const res = (ruleId: string, status: string) => ({ ruleId, status, quote: null, heading: null, page: null, reasoning: "" });

describe.skipIf(!dbUp)("getStats (needs Postgres)", () => {
  let docId: string;
  const insert = (decision: string, score: number, ms: number, results: object[], ageDays = 0) => getPool().query(`insert into rag.check_runs (document_id, decision, score, rules, results, reasons, duration_ms, created_at) values ($1, $2, $3, '[]', $4, '[]', $5, now() - ($6::int * interval '1 day'))`, [docId, decision, score, JSON.stringify(results), ms, ageDays]);

  beforeAll(async () => {
    await migrate(768);
    await getPool().query("delete from rag.documents");
    docId = (await getPool().query(`insert into rag.documents (content_hash, total_pages) values ('stats-test', 1) returning id`)).rows[0].id;
  });
  afterAll(async () => {
    await getPool().query("delete from rag.documents");
    await closePool();
  });

  it("returns zeros and nulls when there are no checks", async () => {
    const s = await getStats(7);
    expect(s).toMatchObject({ totalChecks: 0, humanReviewRate: null, avgScore: null, decisions: { approved: 0, human_review: 0, rejected: 0 }, rules: [] });
  });

  it("computes rates and per-rule counts, and ignores runs outside the window", async () => {
    await insert("approved", 100, 3000, [res("R1", "compliant"), res("R2", "compliant")]);
    await insert("human_review", 80, 5000, [res("R1", "compliant"), res("R2", "unverified")]);
    await insert("human_review", 70, 9000, [res("R1", "error"), res("R2", "not_found")]);
    await insert("rejected", 50, 4000, [res("R1", "non_compliant"), res("R2", "compliant")]);
    await insert("approved", 100, 1000, [res("R1", "compliant"), res("R2", "compliant")], 30); // too old for a 7-day window

    const s = await getStats(7);
    expect(s.totalChecks).toBe(4);
    expect(s.decisions).toEqual({ approved: 1, human_review: 2, rejected: 1 });
    expect(s.humanReviewRate).toBe(0.5);
    expect(s.avgScore).toBe(75);
    expect(s.durationMs.p50).toBe(4500);

    const r1 = s.rules.find((r) => r.ruleId === "R1")!;
    expect(r1.counts).toMatchObject({ compliant: 2, error: 1, non_compliant: 1 });
    expect(r1.problemRate).toBe(0.25);
    expect(s.rules.find((r) => r.ruleId === "R2")!.problemRate).toBe(0.25); // 1 unverified of 4

    expect((await getStats(60)).totalChecks).toBe(5);
  });
});
