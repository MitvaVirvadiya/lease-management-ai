// Smoke test for the Langfuse adapter with NO real account: a local server stands in for Langfuse and we inspect what would be sent.
import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";
import { checkCompliance } from "../src/compliance/checkCompliance.js";
import { DEFAULT_RULES } from "../src/compliance/rulebook.js";
import { tracedChat, type JsonChat } from "../src/llm/chat.js";
import { initTracing } from "../src/observability/langfuse.js";
import { getTracer } from "../src/observability/tracer.js";

const SECRET = "Aarav Mehta of 12 Sample Garden Road shall pay monthly rent of Rs. 25,000 on the 5th day of each month";
const bodies: Buffer[] = [];
const paths: string[] = [];
const heads: string[] = [];
const srv = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c)).on("end", () => (paths.push(req.url ?? ""), heads.push(`${req.headers["content-type"]} / ${req.headers["content-encoding"]}`), bodies.push(["gzip"].includes(String(req.headers["content-encoding"])) ? gunzipSync(Buffer.concat(chunks)) : Buffer.concat(chunks)), res.writeHead(200).end("{}")));
});
await new Promise<void>((r) => srv.listen(0, r));
const port = (srv.address() as { port: number }).port;

const shutdown = initTracing({ LANGFUSE_PUBLIC_KEY: "pk-test", LANGFUSE_SECRET_KEY: "sk-test", LANGFUSE_BASE_URL: `http://localhost:${port}`, NODE_ENV: "development" } as NodeJS.ProcessEnv);
const fake: JsonChat = async (_m, _s, o) => (o?.onUsage?.({ input: 120, output: 30 }), JSON.stringify({ status: "compliant", quote: SECRET.slice(0, 40), reasoning: "Aarav Mehta pays on time" }));
const hit = { id: 1, heading: "1. RENT", text: SECRET, pageStart: 2, pageEnd: 2, score: 0.9 } as never;

await getTracer().span("lease-check", { documentId: "doc-1", ruleCount: 2 }, async () => {
  await checkCompliance(async () => [hit], tracedChat(fake, "mercury-3"), DEFAULT_RULES.slice(0, 2));
});
await shutdown();
srv.close();

const all = Buffer.concat(bodies).toString("latin1");
console.log("requests:", paths, heads, "bytes:", all.length);
for (const w of ["lease-check", "rule", "llm-call", "mercury-3", "R1", "compliant"]) console.log(`contains "${w}":`, all.includes(w));
for (const w of ["Aarav", "Sample Garden", "25,000", "pays on time"]) console.log(`LEAKED "${w}":`, all.includes(w));

type Span = { name: string; spanId: string; parentSpanId?: string; attributes: { key: string; value: Record<string, string> }[] };
const spans = (JSON.parse(Buffer.concat(bodies).toString()) as { resourceSpans: { scopeSpans: { spans: Span[] }[] }[] }).resourceSpans.flatMap((r) => r.scopeSpans.flatMap((s) => s.spans));
const name = new Map(spans.map((s) => [s.spanId, s.name]));
for (const s of spans) console.log(`${s.name} <- ${name.get(s.parentSpanId ?? "") ?? "(root)"} | ${s.attributes.filter((a) => /usage|model|metadata|type/.test(a.key)).map((a) => `${a.key}=${Object.values(a.value)[0]}`).join("  ")}`);
