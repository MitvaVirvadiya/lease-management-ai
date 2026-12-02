import type { Chunk } from "../chunk/chunkLease.js";
import { getPool } from "../db/pool.js";

export type SavedDocument = { documentId: string; alreadyExisted: boolean };

export type SearchHit = { chunkIndex: number; heading: string; text: string; pageStart: number; pageEnd: number; score: number };

// pgvector accepts '[0.1,0.2,...]' text for a vector value
const toVector = (v: number[]) => `[${v.join(",")}]`;

/** Look up an already-indexed document by the sha256 of its bytes. Used to skip all paid work on a repeat upload. */
export async function findDocumentByHash(contentHash: string): Promise<{ documentId: string; chunkCount: number } | null> {
  const { rows } = await getPool().query(`select d.id, (select count(*)::int from rag.chunks c where c.document_id = d.id) as chunk_count from rag.documents d where d.content_hash = $1`, [contentHash]);
  return rows[0] ? { documentId: rows[0].id, chunkCount: rows[0].chunk_count } : null;
}

/**
 * Save one document and all its chunks in ONE transaction, so a crash never leaves a half-indexed lease.
 * Same bytes twice (same content_hash) -> returns the existing document and writes nothing.
 */
export async function saveDocument(doc: { contentHash: string; filename?: string; totalPages: number }, chunks: Chunk[], embeddings: number[][]): Promise<SavedDocument> {
  if (chunks.length !== embeddings.length) throw new Error("chunks and embeddings must be the same length");

  const client = await getPool().connect();
  try {
    await client.query("begin");
    // `on conflict do nothing` + returning: no row back means someone (maybe a parallel request) already saved this file.
    const inserted = await client.query<{ id: string }>(`insert into rag.documents (content_hash, filename, total_pages) values ($1, $2, $3) on conflict (content_hash) do nothing returning id`, [doc.contentHash, doc.filename ?? null, doc.totalPages]);

    if (inserted.rowCount === 0) {
      await client.query("rollback");
      const existing = await getPool().query<{ id: string }>(`select id from rag.documents where content_hash = $1`, [doc.contentHash]);
      return { documentId: existing.rows[0]!.id, alreadyExisted: true };
    }

    const documentId = inserted.rows[0]!.id;
    for (const [i, c] of chunks.entries()) {
      await client.query(`insert into rag.chunks (document_id, chunk_index, heading, text, page_start, page_end, embedding) values ($1, $2, $3, $4, $5, $6, $7::vector)`, [documentId, c.chunkIndex, c.heading, c.text, c.pageStart, c.pageEnd, toVector(embeddings[i]!)]);
    }
    await client.query("commit");
    return { documentId, alreadyExisted: false };
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Nearest chunks to a query vector by cosine distance. `score` = cosine similarity (1 = same direction, 0 = unrelated). */
export async function searchChunks(documentId: string, queryEmbedding: number[], topK = 5): Promise<SearchHit[]> {
  const { rows } = await getPool().query(
    `select chunk_index, heading, text, page_start, page_end, 1 - (embedding <=> $2::vector) as score
       from rag.chunks where document_id = $1
      order by embedding <=> $2::vector limit $3`,
    [documentId, toVector(queryEmbedding), topK],
  );
  return rows.map((r) => ({ chunkIndex: r.chunk_index, heading: r.heading, text: r.text, pageStart: r.page_start, pageEnd: r.page_end, score: Number(r.score) }));
}

/** Save one finished check. `rules` is a snapshot, so the result can still be explained after an admin edits the rulebook. */
export async function saveCheckRun(run: { documentId: string; decision: string; score: number; rules: unknown; results: unknown; reasons: unknown; durationMs?: number }): Promise<number> {
  const { rows } = await getPool().query<{ id: string }>(`insert into rag.check_runs (document_id, decision, score, rules, results, reasons, duration_ms) values ($1, $2, $3, $4, $5, $6, $7) returning id`, [run.documentId, run.decision, run.score, JSON.stringify(run.rules), JSON.stringify(run.results), JSON.stringify(run.reasons), run.durationMs ?? null]);
  return Number(rows[0]!.id);
}

/**
 * Remove a document and everything indexed from it. rag.chunks and rag.check_runs go with it (ON DELETE CASCADE).
 * Idempotent: a document that is already gone is not an error (returns false), so the caller can safely retry.
 */
export async function deleteDocument(documentId: string): Promise<boolean> {
  const { rowCount } = await getPool().query(`delete from rag.documents where id = $1`, [documentId]);
  return (rowCount ?? 0) > 0;
}
