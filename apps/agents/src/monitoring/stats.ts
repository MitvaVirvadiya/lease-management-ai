import { getPool } from "../db/pool.js";

const DECISIONS = ["approved", "human_review", "rejected"] as const;
const STATUSES = ["compliant", "non_compliant", "not_found", "unverified", "error"] as const;

export type RuleStats = {
  ruleId: string;
  total: number;
  counts: Record<(typeof STATUSES)[number], number>;
  /** share of results where the AI could not give a trustworthy answer (unverified + error) */
  problemRate: number;
};

export type Stats = {
  windowDays: number;
  totalChecks: number;
  decisions: Record<(typeof DECISIONS)[number], number>;
  /** The product signal: if this stays high, the tool is not saving anyone time. null when there are no checks. */
  humanReviewRate: number | null;
  avgScore: number | null;
  durationMs: { p50: number | null; p95: number | null };
  rules: RuleStats[];
};

const rate = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 1000) / 1000);
const round = (x: number | null | undefined, digits = 0) => (x == null ? null : Math.round(x * 10 ** digits) / 10 ** digits);

/**
 * Health of the AI pipeline over the last `days`, computed with SQL from the check runs we already save. No extra tool needed.
 * Not stored (so not here): tokens and cost per call. That is what an LLM tracing tool adds (step 2).
 */
export async function getStats(days = 7): Promise<Stats> {
  const pool = getPool();
  const window = `created_at >= now() - ($1::int * interval '1 day')`;

  const [overall, perRule] = await Promise.all([
    pool.query(
      `select decision, count(*)::int as n, avg(score)::float as avg_score,
              percentile_cont(0.5) within group (order by duration_ms) as p50, percentile_cont(0.95) within group (order by duration_ms) as p95
         from rag.check_runs where ${window} group by rollup(decision)`,
      [days],
    ),
    pool.query(`select r->>'ruleId' as rule_id, r->>'status' as status, count(*)::int as n from rag.check_runs, jsonb_array_elements(results) r where ${window} group by 1, 2`, [days]),
  ]);

  const decisions = Object.fromEntries(DECISIONS.map((d) => [d, 0])) as Stats["decisions"];
  let totalRow: { n: number; avg_score: number | null; p50: number | null; p95: number | null } | undefined;
  for (const row of overall.rows) {
    if (row.decision === null)
      totalRow = row; // the rollup's grand-total row
    else decisions[row.decision as keyof typeof decisions] = row.n;
  }

  const byRule = new Map<string, RuleStats>();
  for (const row of perRule.rows) {
    const entry = byRule.get(row.rule_id) ?? { ruleId: row.rule_id, total: 0, counts: Object.fromEntries(STATUSES.map((s) => [s, 0])) as RuleStats["counts"], problemRate: 0 };
    entry.counts[row.status as keyof RuleStats["counts"]] += row.n;
    entry.total += row.n;
    byRule.set(row.rule_id, entry);
  }
  for (const e of byRule.values()) e.problemRate = rate(e.counts.unverified + e.counts.error, e.total) ?? 0;

  const total = totalRow?.n ?? 0;
  return { windowDays: days, totalChecks: total, decisions, humanReviewRate: rate(decisions.human_review, total), avgScore: round(totalRow?.avg_score, 1), durationMs: { p50: round(totalRow?.p50), p95: round(totalRow?.p95) }, rules: [...byRule.values()].sort((a, b) => a.ruleId.localeCompare(b.ruleId, undefined, { numeric: true })) };
}
