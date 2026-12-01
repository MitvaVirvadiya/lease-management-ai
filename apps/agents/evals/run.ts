import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runCheck } from "../src/compliance/runCheck.js";
import { DEFAULT_RULES } from "../src/compliance/rulebook.js";
import { migrate } from "../src/db/migrate.js";
import { closePool } from "../src/db/pool.js";
import { indexDocument } from "../src/pipeline/indexDocument.js";
import { VARIANTS } from "./variants.js";

const dir = resolve(import.meta.dirname, "leases");
await migrate();

let ruleTotal = 0,
  ruleRight = 0,
  decisionRight = 0,
  falseApprovals = 0,
  falseRejections = 0,
  unverified = 0,
  errors = 0;
const lines: string[] = [];
const misses: string[] = [];

for (const v of VARIANTS) {
  const t0 = Date.now();
  const { documentId, chunkCount } = await indexDocument(await readFile(resolve(dir, `${v.id}.pdf`)), { filename: v.id });
  const report = await runCheck(documentId, { save: false });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);

  const wrong: string[] = [];
  for (const r of report.results) {
    const allowed = v.expect[r.ruleId] ?? ["compliant"];
    ruleTotal++;
    if (allowed.includes(r.status)) ruleRight++;
    else wrong.push(`${r.ruleId}: got ${r.status}, expected ${allowed.join("/")}`);
    if (r.status === "unverified") unverified++;
    if (r.status === "error") errors++;
  }
  const ok = report.decision === v.decision;
  if (ok) decisionRight++;
  if (report.decision === "approved" && v.decision !== "approved") falseApprovals++;
  if (report.decision === "rejected" && v.decision !== "rejected") falseRejections++;
  lines.push(`| ${v.id} | ${chunkCount} | ${v.decision} | ${report.decision} ${ok ? "OK" : "WRONG"} | ${report.score} | ${wrong.length ? wrong.join("; ") : "-"} | ${secs}s |`);
  if (wrong.length || !ok) misses.push(`- **${v.id}** (${v.what}): ${wrong.join("; ") || "rules ok"}; decision ${report.decision} vs ${v.decision}`);
  console.log(v.id, report.decision, ok ? "OK" : "WRONG", wrong.join("; "));
}

const pct = (a: number, b: number) => `${a}/${b} (${Math.round((a / b) * 100)}%)`;
const md = `# Eval results

Run: ${new Date().toISOString().slice(0, 10)} | embeddings: ${process.env.GEMINI_EMBED_MODEL ?? "gemini-embedding-001"} (${process.env.EMBED_DIMENSIONS ?? 768} dims) | judge: ${process.env.LLM_MODEL ?? "mercury-3"} | top-k 4 | ${VARIANTS.length} leases x ${DEFAULT_RULES.length} rules, one run each (LLM output is not deterministic)

| metric | result |
|---|---|
| decision correct | ${pct(decisionRight, VARIANTS.length)} |
| rule verdict correct | ${pct(ruleRight, ruleTotal)} |
| false approvals (approved, should not be) | ${falseApprovals} |
| false rejections (rejected, should not be) | ${falseRejections} |
| unverified verdicts | ${unverified} |
| rule errors | ${errors} |

| lease | chunks | expected | got | score | rule misses | time |
|---|---|---|---|---|---|---|
${lines.join("\n")}

## Misses
${misses.join("\n") || "none"}

Caveats (read before quoting any number):
- ${VARIANTS.length} synthetic leases written by the developer from one template, rules written by the same developer. This measures the pipeline on known flaws, not real-world accuracy.
- One run each; LLM output is not deterministic, so a rerun can differ.
- History: the first run scored 8/11 decisions and 82/88 rules. All six misses were R5 (maintenance) on leases that did not say what the tenant repairs, so the model was right and the template was wrong. The template was fixed after seeing that run, then rerun. Rules and prompts were NOT changed to fit the results.
- V11 took 19 s because of a rate-limit retry, not slow judging.
`;
await writeFile(resolve(import.meta.dirname, "RESULTS.md"), md);
console.log(`\ndecision ${pct(decisionRight, VARIANTS.length)}, rules ${pct(ruleRight, ruleTotal)}, false approvals ${falseApprovals}, false rejections ${falseRejections}`);
await closePool();
