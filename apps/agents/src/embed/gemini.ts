export type EmbedTask = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export type EmbedConfig = { apiKey: string; model: string; dimensions: number };

export const embedConfigFromEnv = (env = process.env): EmbedConfig => {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  return { apiKey, model: env.GEMINI_EMBED_MODEL ?? "gemini-embedding-001", dimensions: Number(env.EMBED_DIMENSIONS ?? 768) };
};

const BATCH_SIZE = 100; // Gemini's batchEmbedContents limit per request
const MAX_ATTEMPTS = 4;
const TIMEOUT_MS = 20_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 429 = rate limited, 5xx = provider trouble: worth retrying. Other 4xx (bad key, bad request) will never succeed.
const isRetryable = (status: number) => status === 429 || status >= 500;

/** How long to wait before the next try. A 429 is a per-minute quota, so wait for what the server asks (Retry-After) or back off longer. */
const waitMs = (status: number, retryAfter: string | null, attempt: number) => {
  const asked = Number(retryAfter);
  if (status === 429) return (Number.isFinite(asked) && retryAfter !== null ? Math.min(asked, 60) * 1000 : 2 ** attempt * 2000) + Math.random() * 250;
  return 2 ** attempt * 250 + Math.random() * 250;
};

async function embedBatch(texts: string[], task: EmbedTask, cfg: EmbedConfig, fetchFn: typeof fetch): Promise<number[][]> {
  const body = JSON.stringify({ requests: texts.map((text) => ({ model: `models/${cfg.model}`, content: { parts: [{ text }] }, taskType: task, outputDimensionality: cfg.dimensions })) });

  for (let attempt = 1; ; attempt++) {
    let delay = 2 ** attempt * 250 + Math.random() * 250; // exponential backoff + jitter (also used for network errors and timeouts)
    try {
      const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:batchEmbedContents`, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) {
        const data = (await res.json()) as { embeddings: { values: number[] }[] };
        if (data.embeddings.length !== texts.length) throw new Error(`Embedding count mismatch: sent ${texts.length}, got ${data.embeddings.length}`);
        return data.embeddings.map((e) => e.values);
      }
      if (!isRetryable(res.status) || attempt === MAX_ATTEMPTS) throw new Error(`Gemini embed failed: HTTP ${res.status}`);
      delay = waitMs(res.status, res.headers.get("retry-after"), attempt);
    } catch (err) {
      // network errors and timeouts land here; give up on the last attempt or on a non-retryable HTTP error
      if (attempt === MAX_ATTEMPTS || (err instanceof Error && err.message.startsWith("Gemini embed failed"))) throw err;
    }
    await sleep(delay);
  }
}

/** Embed many texts. Order of the result matches the input. Throws if any batch fails: the caller stores nothing. */
export async function embedTexts(texts: string[], task: EmbedTask, cfg = embedConfigFromEnv(), fetchFn: typeof fetch = fetch): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    out.push(...(await embedBatch(texts.slice(i, i + BATCH_SIZE), task, cfg, fetchFn)));
  }
  return out;
}
