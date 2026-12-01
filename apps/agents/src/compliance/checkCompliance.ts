import type { JsonChat } from "../llm/chat.js";
import { getTracer } from "../observability/tracer.js";
import type { SearchHit } from "../store/store.js";
import { DEFAULT_RULES, type Rule } from "./rulebook.js";
import { judgeRule, type RuleResult } from "./verdict.js";

export type Retriever = (rule: Rule) => Promise<SearchHit[]>;

const CONCURRENCY = 3; // stay well under the provider rate limit; eight rules is only three rounds

const errorResult = (ruleId: string, reasoning: string): RuleResult => ({ ruleId, status: "error", quote: null, heading: null, page: null, reasoning });

/**
 * Run every rule: retrieve the relevant chunks, then ask the LLM. Our code drives the loop (a fixed pipeline, not a free-roaming agent),
 * so the run is predictable and testable. One failing rule becomes an `error` result and never stops the others.
 * `signal` is the overall deadline: when it fires, rules not yet finished become `error` and in-flight LLM calls are aborted.
 */
export async function checkCompliance(retrieve: Retriever, chat: JsonChat, rules: Rule[] = DEFAULT_RULES, opts: { signal?: AbortSignal } = {}): Promise<RuleResult[]> {
  const { signal } = opts;
  const results: RuleResult[] = new Array(rules.length);
  let next = 0;

  // resolves (never rejects) when the deadline fires, so a stuck retrieval cannot hold the whole check past it
  const deadline = new Promise<"deadline">((resolve) => (signal ? (signal.aborted ? resolve("deadline") : signal.addEventListener("abort", () => resolve("deadline"), { once: true })) : undefined));

  const worker = async () => {
    while (next < rules.length) {
      const i = next++;
      const rule = rules[i]!;
      if (signal?.aborted) {
        results[i] = errorResult(rule.id, "Check deadline exceeded before this rule ran.");
        continue;
      }
      try {
        const outcome = await Promise.race([
          getTracer().span("rule", { ruleId: rule.id, severity: rule.severity }, async (s) => {
            const hits = await retrieve(rule);
            const r = await judgeRule(rule, hits, chat, signal);
            s.set({ hits: hits.length, status: r.status, page: r.page, quoteFound: r.quote !== null }); // no quote, no reasoning: they contain lease text
            return r;
          }),
          deadline,
        ]);
        results[i] = outcome === "deadline" ? errorResult(rule.id, "Check deadline exceeded.") : outcome;
      } catch (err) {
        results[i] = errorResult(rule.id, err instanceof Error ? err.message : "unknown error");
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rules.length) }, worker));
  return results;
}
