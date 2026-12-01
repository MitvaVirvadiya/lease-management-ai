import { z } from "zod";

// Limits match the agents service's own RuleSchema, so a rule saved here is never rejected there.
const text = (max: number) => z.string().trim().min(1).max(max);

export const NewRuleSchema = z.object({
  title: text(200),
  question: text(500),
  requirement: text(1000),
  severity: z.enum(["critical", "major", "minor"]),
  failAction: z.enum(["reject", "review"]).nullish(),
  notFoundAction: z.enum(["review", "ignore"]).nullish(),
});

// Every field optional; `null` on an action means "go back to the default for the severity". `active` toggles the rule.
export const UpdateRuleSchema = NewRuleSchema.partial().extend({ active: z.boolean().optional() });

/**
 * One check makes one LLM call per active rule, three at a time, inside a 90 s budget. Each rule also costs credits.
 * 20 rules is about 7 rounds of ~3-5 s, comfortably inside the budget.
 */
export const MAX_ACTIVE_RULES = 20;

export type RuleState = { active: boolean; severity: "critical" | "major" | "minor" };

/** Returns why this rulebook is not allowed, or null when it is fine. Checked on every change, on the rulebook AS IT WOULD BE after the change. */
export function rulebookProblem(rules: RuleState[]): string | null {
  const active = rules.filter((r) => r.active);
  if (active.length === 0) return "At least one rule must stay active.";
  // With no critical rule nothing can ever be rejected, and a lease that breaks every other rule would still only go to review.
  if (!active.some((r) => r.severity === "critical")) return "At least one active rule must be critical.";
  if (active.length > MAX_ACTIVE_RULES) return `At most ${MAX_ACTIVE_RULES} rules can be active (each one is an LLM call per check).`;
  return null;
}

export const ruleId = (n: number) => `R${n}`;
export const parseRuleId = (id: string): number | null => {
  const m = /^R([1-9]\d{0,8})$/.exec(id);
  return m ? Number(m[1]) : null;
};
