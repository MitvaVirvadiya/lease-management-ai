import { BadRequestException, Injectable, NotFoundException, OnModuleInit, UnprocessableEntityException } from "@nestjs/common";
import { asc, count, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client";
import { rules } from "../db/schema";
import { DEFAULT_RULES } from "./default-rules";
import { NewRuleSchema, parseRuleId, ruleId, rulebookProblem, UpdateRuleSchema } from "./rulebook";

type Row = typeof rules.$inferSelect;

// Two admins editing at once must not both pass the "keep one critical rule" check and then both break it,
// and two API instances starting together must not both seed. One advisory lock (released at commit) serialises all rulebook writes.
const RULEBOOK_LOCK = 7001;

/** Shape the agents service expects: `id`, `title`, `question`, `requirement`, `severity`, optional overrides (omitted, not null). */
export type AgentRule = { id: string; title: string; question: string; requirement: string; severity: Row["severity"]; failAction?: NonNullable<Row["failAction"]>; notFoundAction?: NonNullable<Row["notFoundAction"]> };

export const toAgentRule = (r: Row): AgentRule => ({ id: ruleId(r.number), title: r.title, question: r.question, requirement: r.requirement, severity: r.severity, ...(r.failAction ? { failAction: r.failAction } : {}), ...(r.notFoundAction ? { notFoundAction: r.notFoundAction } : {}) });

export const toAdminRule = (r: Row) => ({ ...toAgentRule(r), failAction: r.failAction, notFoundAction: r.notFoundAction, active: r.active, updatedAt: r.updatedAt, updatedBy: r.updatedBy });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

@Injectable()
export class RulesService implements OnModuleInit {
  async onModuleInit() {
    await this.seedIfEmpty();
  }

  /** First start only: put the 8 default rules in. Afterwards the table is the source of truth and is never re-seeded. */
  async seedIfEmpty(): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${RULEBOOK_LOCK})`);
      const [{ n }] = await tx.select({ n: count() }).from(rules);
      if (n > 0) return;
      await tx.insert(rules).values(DEFAULT_RULES.map((r) => ({ title: r.title, question: r.question, requirement: r.requirement, severity: r.severity, failAction: r.failAction ?? null, notFoundAction: r.notFoundAction ?? null })));
    });
  }

  /** What a check runs with. Used by the compliance flow to send the rules to the agents service. */
  async activeForAgent(): Promise<AgentRule[]> {
    const rows = await db.select().from(rules).where(eq(rules.active, true)).orderBy(asc(rules.number));
    return rows.map(toAgentRule);
  }

  /** Read-only view for normal users: what their lease is checked against. */
  async activeForUsers() {
    return (await this.activeForAgent()).map(({ id, title, requirement, severity }) => ({ id, title, requirement, severity }));
  }

  async listAll() {
    const rows = await db.select().from(rules).orderBy(asc(rules.number));
    return rows.map(toAdminRule);
  }

  async create(body: unknown, adminId: string) {
    const input = parse(NewRuleSchema, body);
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${RULEBOOK_LOCK})`);
      const existing = await tx.select().from(rules);
      const problem = rulebookProblem([...existing, { active: true, severity: input.severity }]);
      if (problem) throw new UnprocessableEntityException(problem);
      const [row] = await tx
        .insert(rules)
        .values({ ...input, failAction: input.failAction ?? null, notFoundAction: input.notFoundAction ?? null, updatedBy: adminId })
        .returning();
      return toAdminRule(row!);
    });
  }

  async update(id: string, body: unknown, adminId: string) {
    const number = parseRuleId(id);
    if (number === null) throw new NotFoundException("Rule not found");
    const patch = parse(UpdateRuleSchema, body);
    if (Object.keys(patch).length === 0) throw new BadRequestException("Nothing to update");

    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${RULEBOOK_LOCK})`);
      const all = await tx.select().from(rules);
      const current = all.find((r) => r.number === number);
      if (!current) throw new NotFoundException("Rule not found");

      const next: Row = { ...current, updatedAt: new Date(), updatedBy: adminId };
      if (patch.title !== undefined) next.title = patch.title;
      if (patch.question !== undefined) next.question = patch.question;
      if (patch.requirement !== undefined) next.requirement = patch.requirement;
      if (patch.severity !== undefined) next.severity = patch.severity;
      if (patch.active !== undefined) next.active = patch.active;
      if (patch.failAction !== undefined) next.failAction = patch.failAction; // null clears the override
      if (patch.notFoundAction !== undefined) next.notFoundAction = patch.notFoundAction;

      // judge the rulebook as it WOULD be after this change, not as it is now
      const problem = rulebookProblem(all.map((r) => (r.number === number ? next : r)));
      if (problem) throw new UnprocessableEntityException(problem);

      // only the editable columns: `number` is a GENERATED ALWAYS identity and Postgres refuses any write to it
      const { number: _n, ...editable } = next;
      const [row] = await tx.update(rules).set(editable).where(eq(rules.number, number)).returning();
      return toAdminRule(row!);
    });
  }
}
