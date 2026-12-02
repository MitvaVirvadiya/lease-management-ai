import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { closePool, getPool } from "../../db/pool.js";
import { migrate } from "../../db/migrate.js";
import { indexDocument, searchDocument } from "../indexDocument.js";
import { deleteDocument, saveCheckRun } from "../../store/store.js";

process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5432/lease_os";

// Deterministic bag-of-words embedder: similar words -> similar vectors. Lets us test retrieval without an API key.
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

describe.skipIf(!dbUp)("indexDocument + searchDocument (needs Postgres with pgvector)", () => {
  const pdf = () => readFile(resolve(process.cwd(), "docs", "Lease_Agreement_Dummy.pdf"));

  beforeAll(async () => {
    await migrate(768);
    await getPool().query("delete from rag.documents");
  });
  afterAll(closePool);

  it("indexes a lease and finds the right clause", async () => {
    const saved = await indexDocument(await pdf(), { filename: "dummy.pdf", embed: fakeEmbed });
    expect(saved.alreadyExisted).toBe(false);
    expect(saved.chunkCount).toBeGreaterThan(3);

    const hits = await searchDocument(saved.documentId, "who is responsible for utilities and maintenance repairs", { embed: fakeEmbed, topK: 3 });
    expect(hits[0]!.heading).toContain("UTILITIES AND MAINTENANCE");
    expect(hits[0]!.score).toBeGreaterThan(hits[2]!.score);
  });

  it("is idempotent: the same file twice stores one document", async () => {
    await getPool().query("delete from rag.documents");
    const a = await indexDocument(await pdf(), { embed: fakeEmbed });
    let embedCalls = 0;
    const b = await indexDocument(await pdf(), { embed: async (t, task) => (embedCalls++, fakeEmbed(t)) });
    expect(b.alreadyExisted).toBe(true);
    expect(b.chunkCount).toBe(a.chunkCount);
    expect(embedCalls).toBe(0); // the repeat upload made no paid embedding call
    expect(b.documentId).toBe(a.documentId);
    const { rows } = await getPool().query("select count(*)::int as n from rag.documents");
    expect(rows[0].n).toBe(1);
  });

  it("stores nothing when embedding fails", async () => {
    await getPool().query("delete from rag.documents");
    await expect(
      indexDocument(await pdf(), {
        embed: async () => {
          throw new Error("provider down");
        },
      }),
    ).rejects.toThrow("provider down");
    const { rows } = await getPool().query("select count(*)::int as n from rag.documents");
    expect(rows[0].n).toBe(0);
  });

  it("deleteDocument removes the document, its chunks and its check runs, and is idempotent", async () => {
    await getPool().query("delete from rag.documents");
    const keep = await indexDocument(Buffer.from(await pdf()), { embed: fakeEmbed });
    await saveCheckRun({ documentId: keep.documentId, decision: "approved", score: 100, rules: [], results: [], reasons: [] });
    const count = async (t: string) => (await getPool().query(`select count(*)::int as n from rag.${t}`)).rows[0].n as number;
    expect(await count("chunks")).toBeGreaterThan(0);
    expect(await count("check_runs")).toBe(1);

    expect(await deleteDocument(keep.documentId)).toBe(true);
    expect([await count("documents"), await count("chunks"), await count("check_runs")]).toEqual([0, 0, 0]);
    expect(await deleteDocument(keep.documentId)).toBe(false); // already gone: not an error
  });
});
