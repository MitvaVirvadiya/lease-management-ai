export type Decision = "approved" | "human_review" | "rejected";
export type RuleStatus = "compliant" | "non_compliant" | "not_found" | "unverified" | "error";
export type Severity = "critical" | "major" | "minor";

export type DocSummary = {
  id: string;
  filename: string;
  sizeBytes: number;
  createdAt: string;
  owner?: { id: string; email: string }; // only in the admin list
  latestCheck: { id: string; decision: Decision; score: number; createdAt: string } | null;
};
/** Today's uploads against the daily cap (the cap is shared by all users). cap and remaining are null when no cap is configured. */
export type Quota = { cap: number | null; used: number; remaining: number | null; resetsAt: string };
export type DocList = { items: DocSummary[]; total: number; limit: number; offset: number };

export type RuleSnapshot = { id: string; title: string; question: string; requirement: string; severity: Severity; failAction?: string; notFoundAction?: string };
export type RuleResult = { ruleId: string; status: RuleStatus; quote: string | null; heading: string | null; page: number | null; reasoning: string };
export type Reason = { ruleId: string; effect: string; why: string };
export type Check = { id: string; decision: Decision; score: number; durationMs: number; createdAt: string; results: RuleResult[]; reasons: Reason[]; rules: RuleSnapshot[] };
export type DocDetail = { id: string; filename: string; sizeBytes: number; createdAt: string; checks: Check[] };

export type UserRule = { id: string; title: string; requirement: string; severity: Severity };
export type AdminRule = { id: string; title: string; question: string; requirement: string; severity: Severity; failAction: "reject" | "review" | null; notFoundAction: "review" | "ignore" | null; active: boolean; updatedAt: string; updatedBy: string | null };
