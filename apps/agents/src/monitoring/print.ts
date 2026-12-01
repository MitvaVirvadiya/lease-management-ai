import { closePool } from "../db/pool.js";
import { getStats } from "./stats.js";

const days = Number(process.argv[2] ?? 7);
const s = await getStats(days);
const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);

console.log(`Last ${s.windowDays} days: ${s.totalChecks} checks | approved ${s.decisions.approved}, human_review ${s.decisions.human_review}, rejected ${s.decisions.rejected}`);
console.log(`human-review rate ${pct(s.humanReviewRate)} | avg score ${s.avgScore ?? "n/a"} | duration p50 ${s.durationMs.p50 ?? "n/a"} ms, p95 ${s.durationMs.p95 ?? "n/a"} ms\n`);
console.table(s.rules.map((r) => ({ rule: r.ruleId, total: r.total, ...r.counts, "AI could not tell": pct(r.problemRate) })));
await closePool();
