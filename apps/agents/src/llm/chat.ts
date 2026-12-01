import { getTracer } from "../observability/tracer.js";
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type LlmConfig = { baseUrl: string; model: string; apiKey: string };

export const llmConfigFromEnv = (env = process.env): LlmConfig => {
  const apiKey = env.LLM_API_KEY;
  if (!apiKey) throw new Error("LLM_API_KEY is not set");
  return { baseUrl: (env.LLM_BASE_URL ?? "https://api.inceptionlabs.ai/v1").replace(/\/$/, ""), model: env.LLM_MODEL ?? "mercury-3", apiKey };
};

/** One chat call that must return JSON matching `jsonSchema`. Returns the raw JSON string; the caller validates it. */
export type JsonChat = (messages: ChatMessage[], schema: { name: string; schema: object }, opts?: { signal?: AbortSignal; onUsage?: (u: { input: number; output: number }) => void }) => Promise<string>;

const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 30_000; // one attempt; a normal verdict takes about 3 s
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Any OpenAI-compatible endpoint (Inception, OpenRouter, a local server...). Swapping provider = changing env vars only. */
export const makeJsonChat =
  (cfg: LlmConfig = llmConfigFromEnv(), fetchFn: typeof fetch = fetch): JsonChat =>
  async (messages, { name, schema }, opts) => {
    const body = JSON.stringify({ model: cfg.model, messages, temperature: 0.5, response_format: { type: "json_schema", json_schema: { name, strict: true, schema } } });

    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetchFn(`${cfg.baseUrl}/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` }, body, signal: opts?.signal ? AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), opts.signal]) : AbortSignal.timeout(TIMEOUT_MS) });
        if (res.ok) {
          const data = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
          if (typeof data.usage?.prompt_tokens === "number" && typeof data.usage.completion_tokens === "number") opts?.onUsage?.({ input: data.usage.prompt_tokens, output: data.usage.completion_tokens });
          const content = data.choices?.[0]?.message?.content;
          if (!content) throw new Error("LLM returned no content");
          return content;
        }
        // 429 / 5xx are temporary; any other 4xx (bad key, bad schema) will fail every time
        if (!(res.status === 429 || res.status >= 500) || attempt === MAX_ATTEMPTS) throw new Error(`LLM call failed: HTTP ${res.status}`);
      } catch (err) {
        // the caller's deadline passed: stop at once, do not retry
        if (opts?.signal?.aborted || attempt === MAX_ATTEMPTS || (err instanceof Error && err.message.startsWith("LLM call failed"))) throw err;
      }
      if (opts?.signal?.aborted) throw new Error("LLM call aborted: check deadline exceeded");
      await sleep(2 ** attempt * 500 + Math.random() * 250);
    }
  };

/** Wrap a chat so every call is traced as a Langfuse "generation": model, token counts, duration. The messages and the reply are NOT sent. */
export const tracedChat =
  (chat: JsonChat, model: string): JsonChat =>
  (messages, schema, opts) =>
    getTracer().generation("llm-call", { model, schema: schema.name, promptMessages: messages.length }, async (g) => {
      const raw = await chat(messages, schema, { ...opts, onUsage: (u) => (g.usage(u), opts?.onUsage?.(u)) });
      g.set({ replyChars: raw.length });
      return raw;
    });
