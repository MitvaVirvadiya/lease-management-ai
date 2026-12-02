import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, StreamableFile, UnsupportedMediaTypeException, BadGatewayException, UnprocessableEntityException } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Session } from "../auth/token";
import { db } from "../db/client";
import { complianceChecks, leaseDocuments, users, type CheckReport } from "../db/schema";
import { RulesService } from "../rules/rules.service";
import { AGENTS_CLIENT, UpstreamUnavailableException, type AgentsClient } from "./agents.client";
import { FILE_STORE, type FileStore } from "./file-store";

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** DAILY_UPLOAD_CAP = how many NEW leases may be uploaded per day by everyone together (protects the LLM budget). Unset, empty or not a positive whole number = no cap. */
export const dailyUploadCap = (): number | null => {
  const n = Number(process.env.DAILY_UPLOAD_CAP);
  return Number.isInteger(n) && n > 0 ? n : null;
};

type UploadedPdf = { buffer: Buffer; originalname: string };
type DocRow = typeof leaseDocuments.$inferSelect;
type CheckRow = typeof complianceChecks.$inferSelect;

// What we require from the agents service's answer before storing it. Anything else is a bug on their side, not a 500 on ours.
const AgentReportSchema = z.object({
  decision: z.enum(["approved", "human_review", "rejected"]),
  score: z.number().int().min(0).max(100),
  reasons: z.array(z.object({ ruleId: z.string(), effect: z.string(), why: z.string() })),
  results: z.array(z.object({ ruleId: z.string(), status: z.string(), quote: z.string().nullable(), heading: z.string().nullable(), page: z.number().nullable(), reasoning: z.string() })),
  runId: z.number().int().nullable().optional(),
});

const uuid = z.string().uuid();
// a bad id is "not found", not a database cast error (500)
const parseId = (id: string): string => {
  const r = uuid.safeParse(id);
  if (!r.success) throw new NotFoundException("Document not found");
  return r.data;
};

/** Display name only: no path parts, no control characters, no quotes (it ends up in a header). */
export const cleanFilename = (name: string): string => {
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 200);
  return base || "lease.pdf";
};

const toDocDto = (d: DocRow) => ({ id: d.id, filename: d.filename, sizeBytes: d.sizeBytes, createdAt: d.createdAt });
const toCheckDto = (c: CheckRow) => ({ id: c.id, decision: c.decision, score: c.score, durationMs: c.durationMs, createdAt: c.createdAt, ...c.report });

export type ListFilter = { ownerId?: string; decision?: "approved" | "human_review" | "rejected" | "unchecked"; limit: number; offset: number };

@Injectable()
export class ComplianceService {
  private readonly log = new Logger("ComplianceService");

  constructor(
    @Inject(FILE_STORE) private readonly store: FileStore,
    @Inject(AGENTS_CLIENT) private readonly agents: AgentsClient,
    @Inject(RulesService) private readonly rules: RulesService,
  ) {}

  /**
   * Order matters:
   *  1. cheap checks and the same-file shortcut first (no AI cost, nothing stored),
   *  2. the agents service next, because it is the one that can say "this PDF is unusable" (scanned, password-protected),
   *  3. only then S3 and the database, so a bad PDF leaves nothing behind.
   * If the database write fails after S3 succeeded, the object is deleted again.
   */
  async upload(user: Session, file: UploadedPdf | undefined): Promise<{ doc: ReturnType<typeof toDocDto>; created: boolean }> {
    if (!file) throw new BadRequestException("Send a PDF as multipart field 'file'.");
    const bytes = file.buffer;
    // the client-claimed Content-Type proves nothing; real PDFs start with %PDF-
    if (bytes.length < 5 || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new UnsupportedMediaTypeException("That file is not a PDF.");

    const contentHash = createHash("sha256").update(bytes).digest("hex");
    const existing = await this.findByHash(user.sub, contentHash);
    if (existing) return { doc: toDocDto(existing), created: false };

    // Before the agents service: indexing is where the embedding spend starts. A file this user already has returned above and never counts.
    await this.assertUnderDailyCap();

    const filename = cleanFilename(file.originalname);
    const indexed = await this.agents.index(bytes, filename);

    const s3Key = `leases/${user.sub}/${randomUUID()}.pdf`;
    await this.store.put(s3Key, bytes, "application/pdf");
    try {
      const [row] = await db
        .insert(leaseDocuments)
        .values({ ownerId: user.sub, filename, sizeBytes: bytes.length, contentHash, s3Key, agentDocumentId: indexed.documentId })
        .onConflictDoNothing({ target: [leaseDocuments.ownerId, leaseDocuments.contentHash] })
        .returning();
      if (row) return { doc: toDocDto(row), created: true };
      // someone uploaded the same file at the same moment and won: drop our copy, return theirs
      await this.dropObject(s3Key);
      return { doc: toDocDto((await this.findByHash(user.sub, contentHash))!), created: false };
    } catch (err) {
      await this.dropObject(s3Key);
      throw err;
    }
  }

  /** New uploads stored since 00:00 UTC today, by everyone. This is the number the daily cap is compared with.
   *  It deliberately counts tombstones (deleted documents): deleting a lease must not hand the upload back, or the cap could be bypassed by upload, delete, repeat. Do NOT add a deleted_at filter here. */
  private async uploadsToday(): Promise<number> {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(leaseDocuments).where(sql`${leaseDocuments.createdAt} >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'`);
    return row?.n ?? 0;
  }

  /** What the upload page shows: "3 of 5 used, 2 left". `cap` and `remaining` are null when no cap is configured. The day is the UTC day (resets at 00:00 UTC). */
  async quota(): Promise<{ cap: number | null; used: number; remaining: number | null; resetsAt: string }> {
    const cap = dailyUploadCap();
    const used = await this.uploadsToday();
    const now = new Date();
    return { cap, used, remaining: cap === null ? null : Math.max(0, cap - used), resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString() };
  }

  /** Two uploads arriving at the same instant can overshoot the cap by one or two; fine for a cost guard. */
  private async assertUnderDailyCap(): Promise<void> {
    const cap = dailyUploadCap();
    if (cap === null) return;
    if ((await this.uploadsToday()) >= cap) throw new HttpException(`Today's upload limit (${cap} leases for everyone) has been reached. Try again tomorrow; the day resets at 00:00 UTC.`, HttpStatus.TOO_MANY_REQUESTS);
  }

  /** Only the owner runs a check (it costs money and is the owner's). */
  async check(user: Session, id: string) {
    const doc = await this.loadVisible(user, id, { ownerOnly: true });
    const rules = await this.rules.activeForAgent(); // whatever is active right now; the snapshot is stored with the result
    if (rules.length === 0) throw new UnprocessableEntityException("The rulebook has no active rules."); // the rulebook guard should make this impossible; fail clearly if it ever happens
    const started = Date.now();
    const parsed = AgentReportSchema.safeParse(await this.agents.check(doc.agentDocumentId, rules));
    if (!parsed.success) {
      this.log.error(`agents returned an unexpected report: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
      throw new BadGatewayException("The analysis service returned an unreadable result.");
    }
    const r = parsed.data;
    // the snapshot is what WE sent, not what the other service says it used: that is the record of what this result was judged against
    const report: CheckReport = { results: r.results, reasons: r.reasons, rules };
    const [row] = await db
      .insert(complianceChecks)
      .values({ documentId: doc.id, decision: r.decision, score: r.score, report, durationMs: Date.now() - started, agentRunId: r.runId ?? null })
      .returning();
    return toCheckDto(row!);
  }

  async getOne(user: Session, id: string) {
    const doc = await this.loadVisible(user, id);
    const checks = await db.select().from(complianceChecks).where(eq(complianceChecks.documentId, doc.id)).orderBy(desc(complianceChecks.createdAt)).limit(50);
    const isOwner = doc.ownerId === user.sub;
    // an admin looking at someone else's lease is told whose it is; the owner never needs it
    const owner = !isOwner && user.role === "admin" ? (await db.select({ email: users.email }).from(users).where(eq(users.id, doc.ownerId)).limit(1))[0] : undefined;
    return { ...toDocDto(doc), isOwner, ...(owner ? { owner } : {}), checks: checks.map(toCheckDto) };
  }

  async pdf(user: Session, id: string): Promise<StreamableFile> {
    const doc = await this.loadVisible(user, id);
    const file = await this.store.get(doc.s3Key);
    if (!file) {
      this.log.error(`PDF object missing for document ${doc.id}`);
      throw new NotFoundException("The file is no longer available.");
    }
    const encoded = encodeURIComponent(doc.filename);
    return new StreamableFile(file.stream, { type: "application/pdf", disposition: `inline; filename="lease.pdf"; filename*=UTF-8''${encoded}`, length: file.size });
  }

  /**
   * Delete my document. Order is deliberate: the external copies go first, the database row LAST.
   *  1. S3 object (S3 DeleteObject succeeds for a key that is already gone, so a retry is safe),
   *  2. the agents' chunks and embeddings (skipped while another row still uses the same indexed copy, see below; the agents delete is idempotent too),
   *  3. the database: the compliance_checks rows are deleted, and the document row is kept as a scrubbed TOMBSTONE (deleted_at = now(), filename/hash/key/size replaced, no lease information left).
   *     The tombstone exists for one reason: the daily upload cap counts rows by created_at, so a hard delete would let a user upload, delete and upload again past the cap. Every read treats a tombstone as missing.
   * If step 1 or 2 fails we answer 502 and KEEP the row: the user still sees the document, knows it is not gone, and can press Delete again.
   * The cost of that order: after a failure at step 2 the PDF is already gone from S3 while the row remains (the PDF link then says "no longer available"); retry finishes the job.
   * The agents service dedupes by file hash across users, so two users who uploaded the same file share ONE indexed copy. We only delete it when no other row points at it.
   */
  async remove(user: Session, id: string): Promise<void> {
    const doc = await this.loadVisible(user, id, { ownerOnly: true });
    try {
      await this.store.delete(doc.s3Key);
    } catch (err) {
      this.log.error(`delete ${doc.id}: S3 delete failed: ${err instanceof Error ? err.message : err}`);
      throw new BadGatewayException("The file could not be deleted right now. Nothing was removed from your list; try again.");
    }
    const [others] = await db.select({ n: sql<number>`count(*)::int` }).from(leaseDocuments).where(sql`${leaseDocuments.agentDocumentId} = ${doc.agentDocumentId} and ${leaseDocuments.id} <> ${doc.id} and ${leaseDocuments.deletedAt} is null`);
    if (!others || others.n === 0) {
      try {
        await this.agents.remove(doc.agentDocumentId);
      } catch (err) {
        this.log.error(`delete ${doc.id}: agents delete failed: ${err instanceof Error ? err.message : err}`);
        if (err instanceof UpstreamUnavailableException) throw err;
        throw new BadGatewayException("The analysis copy could not be deleted right now. The lease is still listed; try again.");
      }
    }
    await db.transaction(async (tx) => {
      await tx.delete(complianceChecks).where(eq(complianceChecks.documentId, doc.id));
      // content_hash is scrubbed too, so the unique (owner_id, content_hash) index lets the same file be uploaded again
      await tx
        .update(leaseDocuments)
        .set({ deletedAt: sql`now()`, filename: "deleted", sizeBytes: 0, contentHash: sql`'deleted:' || ${leaseDocuments.id}::text`, s3Key: sql`'deleted:' || ${leaseDocuments.id}::text`, agentDocumentId: sql`gen_random_uuid()` })
        .where(and(eq(leaseDocuments.id, doc.id), isNull(leaseDocuments.deletedAt)));
    });
  }

  /** One list for both screens: a user's own documents, or (no ownerId) everyone's with the owner's email. Latest check only. */
  async list(f: ListFilter) {
    const owner = f.ownerId ? sql`d.owner_id = ${f.ownerId}::uuid` : sql`true`;
    const decision = !f.decision ? sql`true` : f.decision === "unchecked" ? sql`c.id is null` : sql`c.decision = ${f.decision}::check_decision`;
    const rows = await db.execute<{ id: string; filename: string; size_bytes: number; created_at: string; owner_id: string; owner_email: string; check_id: string | null; decision: string | null; score: number | null; checked_at: string | null; total: string }>(sql`
      select d.id, d.filename, d.size_bytes, to_char(d.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at, d.owner_id, u.email as owner_email,
             c.id as check_id, c.decision, c.score, to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as checked_at, count(*) over() as total
        from lease_documents d
        join users u on u.id = d.owner_id
        left join lateral (select id, decision, score, created_at from compliance_checks where document_id = d.id order by created_at desc limit 1) c on true
       where d.deleted_at is null and ${owner} and ${decision}
       order by d.created_at desc
       limit ${f.limit} offset ${f.offset}`);
    const items = [...rows].map((r) => ({
      id: r.id,
      filename: r.filename,
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
      ...(f.ownerId ? {} : { owner: { id: r.owner_id, email: r.owner_email } }),
      latestCheck: r.check_id ? { id: r.check_id, decision: r.decision, score: r.score, createdAt: r.checked_at } : null,
    }));
    return { items, total: items.length ? Number([...rows][0]!.total) : 0, limit: f.limit, offset: f.offset };
  }

  // ---- helpers ----

  /** Someone else's document looks exactly like a missing one (404, never 403), so ids cannot be probed. Admins may read (not run checks on) any document. */
  private async loadVisible(user: Session, id: string, opts: { ownerOnly?: boolean } = {}): Promise<DocRow> {
    const [doc] = await db.select().from(leaseDocuments).where(and(eq(leaseDocuments.id, parseId(id)), isNull(leaseDocuments.deletedAt))).limit(1); // a tombstone is "not found"
    const allowed = doc && (doc.ownerId === user.sub || (user.role === "admin" && !opts.ownerOnly));
    if (!allowed) throw new NotFoundException("Document not found");
    return doc;
  }

  private async findByHash(ownerId: string, contentHash: string): Promise<DocRow | undefined> {
    const rows = await db.select().from(leaseDocuments).where(sql`${leaseDocuments.ownerId} = ${ownerId} and ${leaseDocuments.contentHash} = ${contentHash} and ${leaseDocuments.deletedAt} is null`).limit(1);
    return rows[0];
  }

  private async dropObject(key: string) {
    await this.store.delete(key).catch((e) => this.log.error(`could not delete orphan object ${key}: ${e instanceof Error ? e.message : e}`));
  }
}

