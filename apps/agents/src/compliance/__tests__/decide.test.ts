import { describe, it, expect } from "vitest";
import { decide } from "../decide.js";
import { DEFAULT_RULES, type Rule } from "../rulebook.js";
import type { RuleResult } from "../verdict.js";

const res = (ruleId: string, status: RuleResult["status"]): RuleResult => ({ ruleId, status, quote: null, heading: null, page: null, reasoning: `${ruleId} ${status}` });
const all = (status: RuleResult["status"], overrides: Record<string, RuleResult["status"]> = {}) => DEFAULT_RULES.map((r) => res(r.id, overrides[r.id] ?? status));

describe("decide", () => {
  it("approves when every rule is compliant (score 100)", () => {
    expect(decide(all("compliant"), DEFAULT_RULES)).toMatchObject({ decision: "approved", score: 100, reasons: [] });
  });

  it("rejects when a critical rule is non_compliant", () => {
    const report = decide(all("compliant", { R3: "non_compliant" }), DEFAULT_RULES);
    expect(report.decision).toBe("rejected");
    expect(report.reasons).toEqual([{ ruleId: "R3", effect: "reject", why: "R3 non_compliant" }]);
  });

  it("sends a non-critical violation to human review, not rejection", () => {
    expect(decide(all("compliant", { R4: "non_compliant" }), DEFAULT_RULES).decision).toBe("human_review");
  });

  it("sends unverified, error, and not_found on critical/major rules to human review", () => {
    for (const status of ["unverified", "error", "not_found"] as const) expect(decide(all("compliant", { R1: status }), DEFAULT_RULES).decision).toBe("human_review");
    expect(decide(all("compliant", { R5: "not_found" }), DEFAULT_RULES).decision).toBe("human_review");
  });

  it("ignores a missing minor clause by default (lowers the score, still approved)", () => {
    const report = decide(all("compliant", { R8: "not_found" }), DEFAULT_RULES);
    expect(report.decision).toBe("approved");
    expect(report.score).toBeLessThan(100);
  });

  it("reject beats review when both happen", () => {
    expect(decide(all("compliant", { R3: "non_compliant", R5: "unverified" }), DEFAULT_RULES).decision).toBe("rejected");
  });

  it("treats a rule with no result as needing review", () => {
    expect(decide(all("compliant").slice(1), DEFAULT_RULES).decision).toBe("human_review");
  });

  it("honours an admin override: a major rule set to reject", () => {
    const rules: Rule[] = DEFAULT_RULES.map((r) => (r.id === "R4" ? { ...r, failAction: "reject" } : r));
    expect(decide(all("compliant", { R4: "non_compliant" }), rules).decision).toBe("rejected");
  });

  it("weights the score by severity: failing one critical leaves 14 of 17 points = 82", () => {
    expect(decide(all("compliant", { R1: "non_compliant" }), DEFAULT_RULES).score).toBe(82);
  });
});
