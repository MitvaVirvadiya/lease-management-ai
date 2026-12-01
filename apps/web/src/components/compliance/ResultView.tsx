import { css } from "styled-system/css";
import type { Check } from "@/lib/compliance-types";
import { DecisionBadge, SeverityTag, StatusBadge, eyebrow, muted, panel, when } from "./labels";

const headline: Record<Check["decision"], string> = {
  approved: "No issues found.",
  human_review: "A person should look at this lease.",
  rejected: "A critical rule is broken.",
};

/** One check result: the decision and why, then every rule with the exact words from the lease that it is based on. */
export function ResultView({ check }: { check: Check }) {
  const titleOf = new Map(check.rules.map((r) => [r.id, r]));
  const problems = check.results.filter((r) => r.status !== "compliant");

  return (
    <section aria-labelledby="result-h">
      <p className={eyebrow}>Result · {when(check.createdAt)}</p>
      <div className={css({ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "14px", mb: "6px" })}>
        <h2 id="result-h" className={css({ fontFamily: "clause", fontSize: { base: "26px", md: "34px" } })}>
          {headline[check.decision]}
        </h2>
        <DecisionBadge decision={check.decision} />
      </div>
      <p className={muted} style={{ marginBottom: 18 }}>
        Score {check.score}/100. The score only summarises; the decision comes from the rules below. Automated screening, not legal advice.
      </p>

      {check.decision === "approved" && problems.length > 0 && (
        <p className={muted} style={{ marginBottom: 18 }}>
          {problems.length === 1 ? "One minor rule is" : `${problems.length} minor rules are`} not mentioned in the lease. That does not block approval, but read {problems.length === 1 ? "it" : "them"} below.
        </p>
      )}

      {check.decision !== "approved" && check.reasons.length > 0 && (
        <div className={panel} style={{ marginBottom: 18 }}>
          <h3 className={css({ fontFamily: "clause", fontSize: "18px", mb: "8px" })}>Why this decision</h3>
          <ul className={css({ display: "grid", gap: "6px", fontSize: "14px", listStyle: "disc", pl: "18px" })}>
            {check.reasons.map((r, i) => (
              <li key={i}>
                <strong>{titleOf.get(r.ruleId)?.title ?? r.ruleId}:</strong> {r.why}
              </li>
            ))}
          </ul>
        </div>
      )}

      <h3 className={css({ fontFamily: "clause", fontSize: "20px", mb: "10px" })}>
        Rule by rule <span className={muted}>({check.results.length - problems.length} of {check.results.length} met)</span>
      </h3>
      <ul className={css({ display: "grid", gap: "10px" })}>
        {check.results.map((r) => {
          const rule = titleOf.get(r.ruleId);
          return (
            <li key={r.ruleId} className={panel} style={{ padding: 14 }}>
              <div className={css({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", mb: "8px" })}>
                <span className={css({ fontFamily: "mono", fontSize: "12px", color: "foil" })}>{r.ruleId}</span>
                <strong className={css({ fontSize: "15px" })}>{rule?.title ?? "Rule"}</strong>
                {rule && <SeverityTag severity={rule.severity} />}
                <span className={css({ ml: "auto" })}>
                  <StatusBadge status={r.status} />
                </span>
              </div>
              {rule && <p className={muted}>Requirement: {rule.requirement}</p>}
              {r.quote && (
                <blockquote className={css({ mt: "8px", pl: "12px", borderLeft: "3px solid", borderColor: "foil", fontFamily: "clause", fontSize: "14px", fontStyle: "italic" })}>
                  “{r.quote}”
                  <footer className={css({ fontStyle: "normal", fontFamily: "ops", fontSize: "12px", color: "foil", mt: "4px" })}>
                    {r.heading ? `${r.heading}, ` : ""}page {r.page}
                  </footer>
                </blockquote>
              )}
              <p className={css({ fontSize: "13px", mt: "8px" })}>{r.reasoning}</p>
            </li>
          );
        })}
      </ul>
      <p className={muted} style={{ marginTop: 12 }}>
        Rules used for this result: {check.rules.length}. Checked in {(check.durationMs / 1000).toFixed(1)} s.
      </p>
    </section>
  );
}
