import { readFile } from "node:fs/promises";
import { checkCompliance } from "../src/compliance/checkCompliance.js";
import { migrate } from "../src/db/migrate.js";
import { closePool } from "../src/db/pool.js";
import { makeJsonChat } from "../src/llm/chat.js";
import { indexDocument, searchDocument } from "../src/pipeline/indexDocument.js";
import { DEFAULT_RULES } from "../src/compliance/rulebook.js";

const file = process.argv[2] ?? "docs/Lease_Agreement_Dummy.pdf";
await migrate();
const { documentId, alreadyExisted } = await indexDocument(await readFile(file), { filename: file });
console.log(alreadyExisted ? "already indexed" : "indexed", documentId);

const t0 = Date.now();
const results = await checkCompliance((rule) => searchDocument(documentId, rule.question, { topK: 4 }), makeJsonChat());
console.log(`checked ${results.length} rules in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
for (const r of results) {
  const rule = DEFAULT_RULES.find((x) => x.id === r.ruleId)!;
  console.log(`${r.ruleId} [${rule.severity}] ${rule.title}\n   -> ${r.status}${r.page ? `  (p${r.page}, ${r.heading})` : ""}\n   "${r.quote ?? ""}"\n   ${r.reasoning}\n`);
}
await closePool();
