import { createHash } from "node:crypto";
import { chunkLease } from "../chunk/chunkLease.js";
import { embedTexts, type EmbedTask } from "../embed/gemini.js";
import { ingestPdf } from "../ingest/ingest.js";
import { findDocumentByHash, saveDocument, searchChunks, type SavedDocument, type SearchHit } from "../store/store.js";

type Embedder = (texts: string[], task: EmbedTask) => Promise<number[][]>;

/** PDF bytes -> clean pages -> clause chunks -> embeddings -> pgvector. `embed` is injectable so tests need no API key. */
export async function indexDocument(pdfBytes: Buffer, opts: { filename?: string; embed?: Embedder } = {}): Promise<SavedDocument & { chunkCount: number }> {
  const embed = opts.embed ?? ((t, task) => embedTexts(t, task));

  // Cheapest check first: same bytes already indexed -> return immediately, no extraction, no chunking, no paid embedding call.
  const existing = await findDocumentByHash(createHash("sha256").update(pdfBytes).digest("hex"));
  if (existing) return { ...existing, alreadyExisted: true };

  const doc = await ingestPdf(pdfBytes);
  const chunks = chunkLease(doc.pages);
  if (chunks.length === 0) throw new Error("No chunks produced from document");

  // Embed BEFORE opening the DB transaction: a slow or failing API call must not hold a connection or leave partial rows.
  const embeddings = await embed(
    chunks.map((c) => c.text),
    "RETRIEVAL_DOCUMENT",
  );

  const saved = await saveDocument({ contentHash: doc.contentHash, filename: opts.filename, totalPages: doc.totalPages }, chunks, embeddings);
  return { ...saved, chunkCount: chunks.length };
}

/** Embed the question as a QUERY (a different task type than documents), then find the closest chunks. */
export async function searchDocument(documentId: string, question: string, opts: { topK?: number; embed?: Embedder } = {}): Promise<SearchHit[]> {
  const embed = opts.embed ?? ((t, task) => embedTexts(t, task));
  const [vector] = await embed([question], "RETRIEVAL_QUERY");
  return searchChunks(documentId, vector!, opts.topK ?? 5);
}
