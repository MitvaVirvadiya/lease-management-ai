import { LangfuseSpanProcessor } from "@langfuse/otel";
import { startActiveObservation } from "@langfuse/tracing";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { safeMeta, setTracer, type Meta, type Tracer } from "./tracer.js";

const FLUSH_TIMEOUT_MS = 3_000;

type Observation = { update(attrs: Record<string, unknown>): unknown };

/**
 * Langfuse (hosted free tier) via its OpenTelemetry SDK. Does nothing unless both keys are set, so local runs and tests need no account.
 * Returns a shutdown function to call on SIGTERM so buffered data is not lost.
 */
export function initTracing(env = process.env): () => Promise<void> {
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) return async () => {};

  const processor = new LangfuseSpanProcessor({ publicKey: env.LANGFUSE_PUBLIC_KEY, secretKey: env.LANGFUSE_SECRET_KEY, baseUrl: env.LANGFUSE_BASE_URL, environment: env.NODE_ENV ?? "development" });
  const sdk = new NodeSDK({ spanProcessors: [processor], autoDetectResources: false, serviceName: "lease-agents" }); // no auto-detected host name, OS user or file paths;
  sdk.start();

  // Run fn inside an observation. On failure record only the error NAME (messages can echo request content), then rethrow unchanged.
  async function observe<T>(name: string, attrs: Record<string, unknown>, asType: "span" | "generation", fn: (o: Observation) => Promise<T>): Promise<T> {
    let failed = false;
    let failure: unknown;
    const result = await startActiveObservation(
      name,
      async (obs: Observation) => {
        obs.update(attrs);
        try {
          return await fn(obs);
        } catch (err) {
          failed = true;
          failure = err;
          obs.update({ level: "ERROR", statusMessage: err instanceof Error ? err.name : "error" });
          return undefined as T;
        }
      },
      { asType } as { asType: "span" }, // generations take the same update() calls; the overloads just cannot see a union
    );
    if (failed) throw failure;
    return result;
  }

  // `set` merges into what was recorded before, so we never depend on whether an update replaces or merges metadata
  const setter = (o: Observation, first: Meta) => {
    let acc = safeMeta(first);
    return (m: Meta) => {
      acc = { ...acc, ...safeMeta(m) };
      o.update({ metadata: acc });
    };
  };

  const tracer: Tracer = {
    span: (name, meta, fn) => observe(name, { metadata: safeMeta(meta) }, "span", (o) => fn({ set: setter(o, meta) })),
    generation: (name, { model, ...meta }, fn) => observe(name, { model, metadata: safeMeta(meta) }, "generation", (o) => fn({ set: setter(o, meta), usage: (u) => void o.update({ usageDetails: { input: u.input, output: u.output } }) })),
    flush: async () => {
      // a Cloud Run instance can be frozen right after the response, so send before replying; but never wait long or throw
      await Promise.race([processor.forceFlush().catch(() => {}), new Promise((r) => setTimeout(r, FLUSH_TIMEOUT_MS))]);
    },
  };
  setTracer(tracer);
  return async () => {
    await tracer.flush();
    await sdk.shutdown().catch(() => {});
  };
}
