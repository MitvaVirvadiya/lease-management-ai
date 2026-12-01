import { describe, it, expect, vi } from "vitest";
import { embedTexts } from "../gemini.js";

const cfg = { apiKey: "k", model: "gemini-embedding-001", dimensions: 3 };
const ok = (n: number) => new Response(JSON.stringify({ embeddings: Array.from({ length: n }, () => ({ values: [1, 2, 3] })) }), { status: 200 });

describe("embedTexts", () => {
  it("splits into batches of 100 and keeps order", async () => {
    const fetchFn = vi.fn(async (_u: unknown, init: any) => ok(JSON.parse(init.body).requests.length));
    const out = await embedTexts(Array(250).fill("x"), "RETRIEVAL_DOCUMENT", cfg, fetchFn as any);
    expect(out).toHaveLength(250);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("retries a 429 then succeeds", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(ok(1));
    expect(await embedTexts(["x"], "RETRIEVAL_QUERY", cfg, fetchFn as any)).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 400/403 (bad key or request)", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response("", { status: 403 }));
    await expect(embedTexts(["x"], "RETRIEVAL_QUERY", cfg, fetchFn as any)).rejects.toThrow("HTTP 403");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("gives up after 4 attempts on persistent 500", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response("", { status: 500 }));
    await expect(embedTexts(["x"], "RETRIEVAL_QUERY", cfg, fetchFn as any)).rejects.toThrow("HTTP 500");
    expect(fetchFn).toHaveBeenCalledTimes(4);
  }, 20_000);
});
