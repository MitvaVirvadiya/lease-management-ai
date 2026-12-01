import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { closePool, getPool } from "../../db/pool.js";
import { migrate } from "../../db/migrate.js";
import { indexDocument } from "../../pipeline/indexDocument.js";
import { CheckUnavailableError, runCheck } from "../runCheck.js";

process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5432/lease_os";

const fakeEmbed = async (texts: string[]) =>
  texts.map((t) => {
    const v = new Array(768).fill(0);
    for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) {
      let h = 0;
      for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 768;
      v[h] += 1;
    }
    return v;
  });

let dbUp = true;
try {
  await getPool().query("select 1");
} catch {
  dbUp = false;
}

describe.skipIf(!dbUp)("runCheck (needs Postgres with pgvector)", () => {
  beforeAll(async () => {
    await migrate(768);
    await getPool().query("delete from rag.documents");
  });
  afterAll(closePool);

  it("runs all rules, decides, and saves the run with a rules snapshot", async () => {
    const { documentId } = await indexDocument(await readFile(resolve(process.cwd(), "docs", "Lease_Agreement_Dummy.pdf")), { embed: fakeEmbed });
    const alwaysNotFound = async () => JSON.stringify({ status: "not_found", quote: null, reasoning: "n/a" });

    const report = await runCheck(documentId, { chat: alwaysNotFound, embed: fakeEmbed });
    expect(report.results).toHaveLength(8);
    expect(report.decision).toBe("human_review"); // critical rules not found -> a human looks
    expect(report.runId).toBeGreaterThan(0);

    const { rows } = await getPool().query("select decision, jsonb_array_length(rules) as n from rag.check_runs where id = $1", [report.runId]);
    expect(rows[0]).toMatchObject({ decision: "human_review", n: 8 });
  });

  it("throws CheckUnavailableError and saves nothing when the provider is down for most rules", async () => {
    const { documentId } = await indexDocument(await readFile(resolve(process.cwd(), "docs", "Lease_Agreement_Dummy.pdf")), { embed: fakeEmbed });
    const before = (await getPool().query("select count(*)::int as n from rag.check_runs")).rows[0].n;
    const down = async () => {
      throw new Error("LLM call failed: HTTP 503");
    };
    await expect(runCheck(documentId, { chat: down, embed: fakeEmbed })).rejects.toBeInstanceOf(CheckUnavailableError);
    expect((await getPool().query("select count(*)::int as n from rag.check_runs")).rows[0].n).toBe(before);
  });

  it("a single failing rule still gives a result: human_review, with that rule as error", async () => {
    const { documentId } = await indexDocument(await readFile(resolve(process.cwd(), "docs", "Lease_Agreement_Dummy.pdf")), { embed: fakeEmbed });
    const oneBad = async (messages: any[]) => {
      if (messages[1].content.includes("Rule: Rent amount")) throw new Error("LLM call failed: HTTP 503");
      return JSON.stringify({ status: "not_found", quote: null, reasoning: "n/a" });
    };
    const report = await runCheck(documentId, { chat: oneBad as any, embed: fakeEmbed, save: false });
    expect(report.results.filter((r) => r.status === "error")).toHaveLength(1);
    expect(report.decision).toBe("human_review");
  });
});
