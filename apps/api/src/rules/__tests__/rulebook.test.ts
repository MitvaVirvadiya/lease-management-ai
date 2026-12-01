import { describe, expect, it } from "vitest";
import { MAX_ACTIVE_RULES, NewRuleSchema, parseRuleId, rulebookProblem, UpdateRuleSchema } from "../rulebook";

const r = (severity: "critical" | "major" | "minor", active = true) => ({ severity, active });

describe("rulebookProblem", () => {
  it("accepts a normal rulebook", () => {
    expect(rulebookProblem([r("critical"), r("major"), r("minor")])).toBeNull();
  });

  it("needs at least one active rule", () => {
    expect(rulebookProblem([])).toMatch(/active/);
    expect(rulebookProblem([r("critical", false), r("major", false)])).toMatch(/active/);
  });

  it("needs at least one ACTIVE critical rule (an inactive critical one does not count)", () => {
    expect(rulebookProblem([r("critical", false), r("major")])).toMatch(/critical/);
    expect(rulebookProblem([r("major"), r("minor")])).toMatch(/critical/);
  });

  it("caps active rules but does not count inactive ones", () => {
    const many = (n: number) => Array.from({ length: n }, () => r("critical"));
    expect(rulebookProblem(many(MAX_ACTIVE_RULES))).toBeNull();
    expect(rulebookProblem(many(MAX_ACTIVE_RULES + 1))).toMatch(/At most/);
    expect(rulebookProblem([...many(MAX_ACTIVE_RULES), ...Array.from({ length: 5 }, () => r("major", false))])).toBeNull();
  });
});

describe("rule ids", () => {
  it("parses R-numbers and rejects everything else", () => {
    expect(parseRuleId("R1")).toBe(1);
    expect(parseRuleId("R42")).toBe(42);
    for (const bad of ["", "r1", "R0", "R01", "R-1", "R1x", "1", "R1; drop table rules", "R99999999999"]) expect(parseRuleId(bad)).toBeNull();
  });
});

describe("rule input validation", () => {
  const ok = { title: "T", question: "Q?", requirement: "Must say X.", severity: "major" };

  it("accepts a valid rule and trims text", () => {
    expect(NewRuleSchema.parse({ ...ok, title: "  Padded  " }).title).toBe("Padded");
  });

  it("rejects empty or oversized text and unknown severities", () => {
    expect(NewRuleSchema.safeParse({ ...ok, title: "   " }).success).toBe(false);
    expect(NewRuleSchema.safeParse({ ...ok, requirement: "x".repeat(1001) }).success).toBe(false);
    expect(NewRuleSchema.safeParse({ ...ok, severity: "fatal" }).success).toBe(false);
    expect(NewRuleSchema.safeParse({ ...ok, failAction: "delete" }).success).toBe(false);
  });

  it("an update may omit fields, and null clears an action override", () => {
    expect(UpdateRuleSchema.parse({})).toEqual({});
    expect(UpdateRuleSchema.parse({ failAction: null }).failAction).toBeNull();
    expect(UpdateRuleSchema.safeParse({ active: "yes" }).success).toBe(false);
  });
});
