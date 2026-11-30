import { readFile } from "node:fs/promises";
import { migrate } from "../src/db/migrate.js";
import { closePool } from "../src/db/pool.js";
import { indexDocument, searchDocument } from "../src/pipeline/indexDocument.js";

const file = process.argv[2] ?? "docs/Lease_Agreement_Dummy.pdf";
const questions = process.argv.slice(3);
if (questions.length === 0) questions.push("Who pays for electricity and who fixes the roof?", "How much notice is needed to end the lease?", "Can the tenant keep a pet?");

await migrate();
const saved = await indexDocument(await readFile(file), { filename: file });
console.log(saved.alreadyExisted ? "already indexed" : "indexed", `${saved.chunkCount} chunks`, saved.documentId);

for (const q of questions) {
  console.log(`\nQ: ${q}`);
  for (const h of await searchDocument(saved.documentId, q, { topK: 3 })) console.log(`  ${h.score.toFixed(3)}  p${h.pageStart}  ${h.heading || "(preamble)"}`);
}
await closePool();
