import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const pipelineStages = pgTable("pipeline_stages", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull(),
  brief: text("brief").notNull(),
});

export const leases = pgTable("leases", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  fileName: text("file_name"),
  sourceType: text("source_type").notNull().default("digital"),
  extractMode: text("extract_mode").notNull().default("rules"),
  stage: text("stage")
    .notNull()
    .references(() => pipelineStages.slug),
  committed: boolean("committed").notNull().default(false),
  committedAt: timestamp("committed_at", { withTimezone: true }),
  brand: text("brand").notNull(),
  mall: text("mall").notNull(),
  unit: text("unit").notNull(),
  city: text("city").notNull(),
  state: text("state"),
  rawText: text("raw_text").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const leaseFields = pgTable(
  "lease_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leaseId: uuid("lease_id")
      .notNull()
      .references(() => leases.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    category: text("category").notNull(),
    value: text("value"),
    valueType: text("value_type").notNull(),
    confidence: doublePrecision("confidence").notNull().default(0),
    sourcePage: integer("source_page").notNull().default(1),
    sourcePhrase: text("source_phrase"),
    required: boolean("required").notNull().default(false),
    edited: boolean("edited").notNull().default(false),
  },
  (t) => [unique("lease_fields_lease_key").on(t.leaseId, t.key)],
);

export const outlets = pgTable("outlets", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaseId: uuid("lease_id")
    .notNull()
    .references(() => leases.id, { onDelete: "cascade" })
    .unique(),
  code: text("code").notNull().unique(),
  brand: text("brand").notNull(),
  mall: text("mall").notNull(),
  unit: text("unit").notNull(),
  address: text("address").notNull(),
  city: text("city").notNull(),
  state: text("state"),
  areaSqft: integer("area_sqft").notNull(),
  status: text("status").notNull().default("trading"),
  openedAt: date("opened_at"),
});

export const obligations = pgTable("obligations", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaseId: uuid("lease_id")
    .notNull()
    .references(() => leases.id, { onDelete: "cascade" }),
  outletId: uuid("outlet_id").references(() => outlets.id, {
    onDelete: "cascade",
  }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  dueDate: date("due_date"),
  status: text("status").notNull().default("open"),
});

export const paymentSchedules = pgTable("payment_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaseId: uuid("lease_id")
    .notNull()
    .references(() => leases.id, { onDelete: "cascade" }),
  outletId: uuid("outlet_id").references(() => outlets.id, {
    onDelete: "cascade",
  }),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  dueDate: date("due_date").notNull(),
  rentAmount: integer("rent_amount").notNull(),
  camAmount: integer("cam_amount").notNull(),
  otherAmount: integer("other_amount").notNull().default(0),
  totalAmount: integer("total_amount").notNull(),
  status: text("status").notNull().default("scheduled"),
  notes: text("notes"),
});

export const alerts = pgTable("alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaseId: uuid("lease_id")
    .notNull()
    .references(() => leases.id, { onDelete: "cascade" }),
  outletId: uuid("outlet_id").references(() => outlets.id, {
    onDelete: "cascade",
  }),
  type: text("type").notNull(),
  severity: text("severity").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  dueDate: date("due_date").notNull(),
  status: text("status").notNull().default("open"),
});

export const chatThreads = pgTable("chat_threads", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull().default("Portfolio counsel"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const chatMessages = pgTable("chat_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  threadId: uuid("thread_id")
    .notNull()
    .references(() => chatThreads.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  citations: jsonb("citations").$type<string[]>().default([]),
  toolCalls: jsonb("tool_calls"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type Lease = typeof leases.$inferSelect;
export type LeaseField = typeof leaseFields.$inferSelect;
export type Outlet = typeof outlets.$inferSelect;
export type Obligation = typeof obligations.$inferSelect;
export type PaymentSchedule = typeof paymentSchedules.$inferSelect;
export type Alert = typeof alerts.$inferSelect;
export type ChatThread = typeof chatThreads.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;

// ---- accounts ----
export const userRole = pgEnum("user_role", ["user", "admin"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(), // always stored lower-case
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull().default("user"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }), // tokens issued before this are refused by the auth guard
});

// One-time password-reset tokens issued by an admin. Only the sha256 of the token is stored. A separate table (not columns on users) keeps secrets out of every `select * from users` and gives an audit trail.
export const passwordResets = pgTable(
  "password_resets",
  {
    tokenHash: text("token_hash").primaryKey(), // sha256 hex of the random token; lookup by this is the comparison
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    issuedBy: uuid("issued_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("password_resets_user").on(t.userId)],
);

// ---- compliance rulebook (admin-editable; the agents service receives the ACTIVE rules with every check) ----
export const ruleSeverity = pgEnum("rule_severity", ["critical", "major", "minor"]);
export const ruleFailAction = pgEnum("rule_fail_action", ["reject", "review"]);
export const ruleNotFoundAction = pgEnum("rule_not_found_action", ["review", "ignore"]);

export const rules = pgTable("rules", {
  // the public id is "R" + number (R1, R2...). An identity column never reuses a number, so an old report's "R3" always means the same rule slot.
  number: integer("number").primaryKey().generatedAlwaysAsIdentity(),
  title: text("title").notNull(),
  question: text("question").notNull(), // what we search the lease for
  requirement: text("requirement").notNull(), // what "compliant" means (read by the LLM judge)
  severity: ruleSeverity("severity").notNull(),
  failAction: ruleFailAction("fail_action"), // null = use the default for the severity
  notFoundAction: ruleNotFoundAction("not_found_action"),
  active: boolean("active").notNull().default(true), // rules are deactivated, never deleted
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---- compliance: uploaded leases and their check history ----
export const checkDecision = pgEnum("check_decision", ["approved", "human_review", "rejected"]);

export const leaseDocuments = pgTable(
  "lease_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(), // as uploaded, sanitised; display only
    sizeBytes: integer("size_bytes").notNull(),
    contentHash: text("content_hash").notNull(), // sha256 of the PDF bytes
    s3Key: text("s3_key").notNull(), // the PDF itself lives in the private bucket, never in the database
    agentDocumentId: uuid("agent_document_id").notNull(), // the same PDF as indexed by the agents service
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }), // set = "deleted by the owner": a scrubbed tombstone kept ONLY so the daily upload cap still counts it. Every read treats it as missing.
  },
  (t) => [
    uniqueIndex("lease_documents_owner_hash").on(t.ownerId, t.contentHash), // one user, one copy of a file (also settles upload races)
    index("lease_documents_created_at").on(t.createdAt),
  ],
);

export type CheckReport = {
  results: { ruleId: string; status: string; quote: string | null; heading: string | null; page: number | null; reasoning: string }[];
  reasons: { ruleId: string; effect: string; why: string }[];
  rules: unknown[]; // snapshot of the rules this check ran with, so an old result stays explainable after the rulebook changes
};

export const complianceChecks = pgTable(
  "compliance_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => leaseDocuments.id, { onDelete: "cascade" }),
    decision: checkDecision("decision").notNull(),
    score: integer("score").notNull(),
    report: jsonb("report").$type<CheckReport>().notNull(),
    durationMs: integer("duration_ms").notNull(),
    agentRunId: integer("agent_run_id"), // rag.check_runs.id in the agents service (null if it did not save)
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("compliance_checks_doc_created").on(t.documentId, t.createdAt)],
);
