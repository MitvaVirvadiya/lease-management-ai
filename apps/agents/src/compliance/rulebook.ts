import { z } from "zod";

export type Severity = "critical" | "major" | "minor";

/** What a failed rule does to the final decision. */
export type FailAction = "reject" | "review";
/** What a rule the lease never mentions does: send to a human, or ignore it. */
export type NotFoundAction = "review" | "ignore";

export type Rule = {
  id: string;
  title: string;
  /** Used for retrieval: what we search the lease for. */
  question: string;
  /** Used for judging: what "compliant" means. The LLM compares the lease text to this sentence. */
  requirement: string;
  severity: Severity;
  /** Optional admin override. Default comes from severity, see actionsFor(). */
  failAction?: FailAction;
  notFoundAction?: NotFoundAction;
};

/** Defaults by severity: only a proven critical violation auto-rejects; a missing minor clause is ignored; everything else goes to a human. */
export const actionsFor = (rule: Rule): { fail: FailAction; notFound: NotFoundAction } => ({ fail: rule.failAction ?? (rule.severity === "critical" ? "reject" : "review"), notFound: rule.notFoundAction ?? (rule.severity === "minor" ? "ignore" : "review") });

/** Runtime check for rules arriving over HTTP (the REST API sends the admin's active rules). */
export const RuleSchema = z.object({ id: z.string().min(1).max(40), title: z.string().min(1).max(200), question: z.string().min(1).max(500), requirement: z.string().min(1).max(1000), severity: z.enum(["critical", "major", "minor"]), failAction: z.enum(["reject", "review"]).optional(), notFoundAction: z.enum(["review", "ignore"]).optional() });

/** Points per rule when computing the score. */
export const SEVERITY_WEIGHT: Record<Severity, number> = { critical: 3, major: 2, minor: 1 };

/**
 * Sample rulebook for a residential lease. Demo rules for the project, NOT legal advice.
 * Kept in code (versioned in git, easy to test); a real product would load it per jurisdiction from the database.
 */
export const DEFAULT_RULES: Rule[] = [
  { id: "R1", title: "Rent amount and due date", question: "How much is the monthly rent and when is it due?", requirement: "The lease states the rent amount AND the date or day by which it must be paid each period.", severity: "critical" },
  { id: "R2", title: "Lease term", question: "What is the start date and the duration or end date of the lease?", requirement: "The lease states a start date and either an end date or a fixed duration.", severity: "critical" },
  { id: "R3", title: "Security deposit and refund", question: "What is the security deposit and when and how is it refunded?", requirement: "The lease states the deposit amount AND the conditions or timeline for refunding it.", severity: "critical" },
  { id: "R4", title: "Termination notice of at least 30 days", question: "How much notice is required to terminate the lease?", requirement: "The lease requires a written notice period of at least 30 days to terminate. Less than 30 days is non-compliant.", severity: "major" },
  { id: "R5", title: "Maintenance responsibilities", question: "Who is responsible for repairs and maintenance?", requirement: "The lease states which repairs and maintenance the landlord handles and which the tenant handles.", severity: "major" },
  { id: "R6", title: "Landlord entry with notice", question: "Under what conditions can the landlord enter the premises, and with how much notice?", requirement: "The lease requires the landlord to give advance notice (at least 24 hours) before entering, except in emergencies.", severity: "major" },
  { id: "R7", title: "Late payment terms", question: "What happens if rent is paid late? Are there late fees or interest?", requirement: "The lease states what happens on late payment (fee, interest, or grace period).", severity: "minor" },
  { id: "R8", title: "Governing law and disputes", question: "Which law governs the lease and how are disputes resolved?", requirement: "The lease names the governing law or jurisdiction and how disputes are handled.", severity: "minor" },
];
