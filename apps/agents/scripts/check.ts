import { readFile } from "node:fs/promises";
import { runCheck } from "../src/compliance/runCheck.js";
import { migrate } from "../src/db/migrate.js";
import { initTracing } from "../src/observability/langfuse.js";
import { closePool } from "../src/db/pool.js";
import { indexDocument } from "../src/pipeline/indexDocument.js";

// Usage: npm run check -w @lease-os/agents -- docs/Lease_Agreement_Dummy.pdf
const file = process.argv[2] ?? "docs/Lease_Agreement_Dummy.pdf";
await migrate();
const shutdownTracing = initTracing();
const { documentId, alreadyExisted } = await indexDocument(await readFile(file), { filename: file });
console.log(alreadyExisted ? "already indexed" : "indexed", documentId);

const report = await runCheck(documentId); // the real flow: retrieve, judge, decide, save the run
console.log(`\ndecision: ${report.decision} | score ${report.score} | saved as run ${report.runId}\n`);
for (const r of report.results) console.log(`${r.ruleId} -> ${r.status}${r.page ? ` (p${r.page}, ${r.heading})` : ""}\n   ${r.reasoning}`);
for (const x of report.reasons) console.log(`\nreason [${x.effect}] ${x.ruleId}: ${x.why}`);
await shutdownTracing();
await closePool();
