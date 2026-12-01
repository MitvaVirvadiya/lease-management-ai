/**
 * Tracing interface used by the pipeline. It is deliberately METADATA ONLY: every value is a short string, number, boolean or null.
 * Lease text (prompts, excerpts, quotes, model replies) must never be passed here. Three guards enforce that:
 *  1. the types (no objects, no arrays),
 *  2. `safeMeta` at runtime (long strings are dropped, so a pasted excerpt cannot slip through),
 *  3. a test that runs a whole check with a recording tracer and searches everything it recorded for lease text.
 */
export type MetaValue = string | number | boolean | null;
export type Meta = Record<string, MetaValue>;

export type SpanHandle = { set(meta: Meta): void };
export type GenerationHandle = SpanHandle & { usage(u: { input: number; output: number }): void };

export type Tracer = {
  span<T>(name: string, meta: Meta, fn: (s: SpanHandle) => Promise<T>): Promise<T>;
  generation<T>(name: string, meta: Meta & { model: string }, fn: (g: GenerationHandle) => Promise<T>): Promise<T>;
  /** Send buffered data now. Never throws and never waits long: tracing must not slow down or break a check. */
  flush(): Promise<void>;
};

const MAX_STRING = 64; // ids, statuses, model names fit; a sentence of lease text does not

export function safeMeta(meta: Meta): Meta {
  const out: Meta = {};
  for (const [k, v] of Object.entries(meta)) out[k] = typeof v === "string" && v.length > MAX_STRING ? "[dropped: too long for metadata]" : v;
  return out;
}

const noop: Tracer = { span: (_n, _m, fn) => fn({ set() {} }), generation: (_n, _m, fn) => fn({ set() {}, usage() {} }), flush: async () => {} };

let current: Tracer = noop;
export const getTracer = (): Tracer => current;
/** Tests inject a recording tracer here; `initTracing` installs the Langfuse one. Pass undefined to go back to the no-op. */
export const setTracer = (t: Tracer | undefined) => void (current = t ?? noop);
