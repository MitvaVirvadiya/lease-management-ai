import { describe, it, expect, afterEach } from "vitest";
import { checkCompliance } from "../../compliance/checkCompliance.js";
import { DEFAULT_RULES } from "../../compliance/rulebook.js";
import { tracedChat, type JsonChat } from "../../llm/chat.js";
import type { SearchHit } from "../../store/store.js";
import { safeMeta, setTracer, type Meta, type Tracer } from "../tracer.js";

const SECRET = "Aarav Mehta of 12 Sample Garden Road shall pay monthly rent of Rs. 25,000 on the 5th day of each month";

const hit = { id: 1, heading: "1. RENT", text: SECRET, pageStart: 2, pageEnd: 2, score: 0.9 } as unknown as SearchHit;

/** Records every name and metadata value a tracer receives. */
function recorder() {
  const seen: unknown[] = [];
  const tracer: Tracer = { span: (name, meta, fn) => (seen.push(name, meta), fn({ set: (m: Meta) => void seen.push(m) })), generation: (name, meta, fn) => (seen.push(name, meta), fn({ set: (m: Meta) => void seen.push(m), usage: (u) => void seen.push(u) })), flush: async () => {} };
  return { seen, tracer };
}

afterEach(() => setTracer(undefined));

describe("tracing is metadata only", () => {
  it("safeMeta drops long strings but keeps ids, numbers and null", () => {
    expect(safeMeta({ a: "R1", b: 3, c: null, d: SECRET + SECRET })).toEqual({ a: "R1", b: 3, c: null, d: "[dropped: too long for metadata]" });
  });

  it("a full check records rule ids, statuses and token counts but no lease text, quote or reasoning", async () => {
    const { seen, tracer } = recorder();
    setTracer(tracer);
    const reply = JSON.stringify({ status: "compliant", quote: SECRET.slice(0, 40), reasoning: "Aarav Mehta pays on time" });
    const fake: JsonChat = async (_m, _s, opts) => (opts?.onUsage?.({ input: 120, output: 30 }), reply);

    const results = await checkCompliance(async () => [hit], tracedChat(fake, "test-model"), DEFAULT_RULES.slice(0, 2));
    expect(results.map((r) => r.status)).toEqual(["compliant", "compliant"]);

    const dump = JSON.stringify(seen);
    expect(dump).toContain("R1"); // we did record something
    expect(dump).toContain("test-model");
    expect(dump).toContain('"input":120');
    for (const leaked of ["Aarav", "Sample Garden", "25,000", "pays on time"]) expect(dump).not.toContain(leaked);
  });

  it("an LLM failure still propagates through the traced chat", async () => {
    const { tracer } = recorder();
    setTracer(tracer);
    const boom: JsonChat = async () => {
      throw new Error("LLM call failed: HTTP 500");
    };
    await expect(tracedChat(boom, "m")([], { name: "x", schema: {} })).rejects.toThrow("HTTP 500");
  });
});
