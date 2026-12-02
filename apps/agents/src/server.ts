import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import multipart from "@fastify/multipart";
import Fastify from "fastify";
import { z } from "zod";
import { RuleSchema } from "./compliance/rulebook.js";
import { CheckUnavailableError, runCheck, type CheckReport } from "./compliance/runCheck.js";
import { closePool, getPool } from "./db/pool.js";
import { migrate } from "./db/migrate.js";
import { PdfProcessingError } from "./ingest/pdfErrors.js";
import { initTracing } from "./observability/langfuse.js";
import { getStats } from "./monitoring/stats.js";
import { indexDocument } from "./pipeline/indexDocument.js";
import { deleteDocument } from "./store/store.js";

export type Deps = { index: (pdf: Buffer, filename?: string) => Promise<{ documentId: string; chunkCount: number; alreadyExisted: boolean }>; check: (documentId: string, rules?: z.infer<typeof RuleSchema>[]) => Promise<CheckReport>; ping: () => Promise<unknown>; stats: (days: number) => ReturnType<typeof getStats>; remove: (documentId: string) => Promise<boolean> };

const realDeps: Deps = { index: (pdf, filename) => indexDocument(pdf, { filename }), check: (documentId, rules) => runCheck(documentId, { rules }), ping: () => getPool().query("select 1"), stats: (days) => getStats(days), remove: (documentId) => deleteDocument(documentId) };

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Which client mistakes map to which HTTP status. Bad input is the caller's fault (4xx), never a 500.
const PDF_STATUS: Record<PdfProcessingError["code"], number> = { INVALID_PDF: 400, PASSWORD_PROTECTED: 422, EMPTY_PDF: 422, NO_EXTRACTABLE_TEXT: 422, LOW_TEXT_DENSITY: 422 };

export function buildServer(deps: Deps = realDeps, opts: { apiKey?: string } = {}) {
  const app = Fastify({ logger: true });
  app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

  // Service-to-service auth: the REST API sends x-api-key. /health stays open for the platform's health checks.
  app.addHook("onRequest", async (req, reply) => {
    if (req.url === "/health" || !opts.apiKey) return;
    const sent = req.headers["x-api-key"];
    if (typeof sent !== "string" || !safeEqual(sent, opts.apiKey)) return reply.code(401).send({ error: "unauthorized" });
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof PdfProcessingError) return reply.code(PDF_STATUS[err.code]).send({ error: err.code, message: err.message });
    if (err instanceof CheckUnavailableError) return reply.code(503).header("Retry-After", "30").send({ error: "UPSTREAM_UNAVAILABLE", message: err.message });
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "BAD_REQUEST", issues: err.issues });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: "INTERNAL" }); // details stay in the log, not in the response
  });

  app.get("/health", async () => {
    await deps.ping();
    return { ok: true };
  });

  app.get("/stats", async (req) => {
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(7) }).parse(req.query);
    return deps.stats(days);
  });

  app.post("/documents", async (req, reply) => {
    const file = await req.file();
    if (!file || file.fieldname !== "file") return reply.code(400).send({ error: "BAD_REQUEST", message: "Send a PDF as multipart field 'file'." });
    if (file.mimetype !== "application/pdf") return reply.code(415).send({ error: "UNSUPPORTED_MEDIA_TYPE", message: "Only application/pdf is accepted." });
    const bytes = await file.toBuffer(); // throws a 413 error if over the size limit
    const saved = await deps.index(bytes, file.filename);
    return reply.code(saved.alreadyExisted ? 200 : 201).send(saved);
  });

  app.post("/documents/:id/check", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ rules: z.array(RuleSchema).min(1).optional() }).parse(req.body ?? {});
    return deps.check(id, body.rules);
  });

  // Delete the indexed copy (chunks, embeddings, past check runs). Idempotent: an unknown or already-deleted id is 200 { deleted: false }, so the API can retry safely.
  app.delete("/documents/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { deleted: await deps.remove(id) };
  });

  return app;
}

// Run as a program (not when imported by tests)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apiKey = process.env.AGENTS_API_KEY;
  if (process.env.NODE_ENV === "production" && !apiKey) throw new Error("AGENTS_API_KEY must be set in production");

  await migrate();
  const shutdownTracing = initTracing(); // no-op unless LANGFUSE_* keys are set
  const app = buildServer(realDeps, { apiKey });
  const port = Number(process.env.PORT ?? process.env.AGENTS_PORT ?? 4010); // Cloud Run injects PORT
  await app.listen({ port, host: "0.0.0.0" });

  // Cloud Run sends SIGTERM before stopping an instance: finish in-flight requests, then close the DB pool.
  for (const sig of ["SIGTERM", "SIGINT"] as const)
    process.on(sig, async () => {
      await app.close();
      await shutdownTracing();
      await closePool();
      process.exit(0);
    });
}
