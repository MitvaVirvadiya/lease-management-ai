import { actionsFor, SEVERITY_WEIGHT, type Rule } from "./rulebook.js";
import type { RuleResult } from "./verdict.js";

export type Decision = "approved" | "human_review" | "rejected";

export type DecisionReport = {
  decision: Decision;
  /** 0-100, weighted by severity. Informational only: the decision never comes from the score. */
  score: number;
  /** One line per rule that pushed the decision away from "approved". Shown to the human reviewer. */
  reasons: { ruleId: string; effect: "reject" | "review"; why: string }[];
};

/**
 * Pure function: same inputs, same output, no LLM, no I/O. The LLM only supplies per-rule verdicts; the final decision is plain code
 * so it is testable, repeatable and explainable.
 *   rejected     = a rule set to "reject" is non_compliant with a verified quote (a proven violation)
 *   human_review = anything uncertain or non-critical: unverified, error, not_found, or non_compliant on a "review" rule
 *   approved     = every rule is compliant (or not found on a rule that allows it)
 */
export function decide(results: RuleResult[], rules: Rule[]): DecisionReport {
  const byId = new Map(results.map((r) => [r.ruleId, r]));
  const reasons: DecisionReport["reasons"] = [];
  let earned = 0;
  let total = 0;

  for (const rule of rules) {
    const weight = SEVERITY_WEIGHT[rule.severity];
    total += weight;
    const r = byId.get(rule.id);
    const act = actionsFor(rule);

    if (!r) reasons.push({ ruleId: rule.id, effect: "review", why: "No result for this rule." });
    else if (r.status === "compliant") earned += weight;
    else if (r.status === "non_compliant") reasons.push({ ruleId: rule.id, effect: act.fail, why: r.reasoning });
    else if (r.status === "not_found") {
      if (act.notFound === "review") reasons.push({ ruleId: rule.id, effect: "review", why: `Clause not found: ${r.reasoning}` });
    } else reasons.push({ ruleId: rule.id, effect: "review", why: `Could not verify (${r.status}): ${r.reasoning}` });
  }

  const decision: Decision = reasons.some((x) => x.effect === "reject") ? "rejected" : reasons.length > 0 ? "human_review" : "approved";
  return { decision, score: total === 0 ? 0 : Math.round((earned / total) * 100), reasons };
}
