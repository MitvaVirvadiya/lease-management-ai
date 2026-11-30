import type { JsonChat } from "../llm/chat.js";
import type { SearchHit } from "../store/store.js";
import { DEFAULT_RULES, type Rule } from "./rulebook.js";
import { judgeRule, type RuleResult } from "./verdict.js";

export type Retriever = (rule: Rule) => Promise<SearchHit[]>;

const CONCURRENCY = 3; // stay well under the provider rate limit; eight rules is only three rounds

/**
 * Run every rule: retrieve the relevant chunks, then ask the LLM. Our code drives the loop (a fixed pipeline, not a free-roaming agent),
 * so the run is predictable and testable. One failing rule becomes an `error` result and never stops the others.
 */
export async function checkCompliance(retrieve: Retriever, chat: JsonChat, rules: Rule[] = DEFAULT_RULES): Promise<RuleResult[]> {
  const results: RuleResult[] = new Array(rules.length);
  let next = 0;

  const worker = async () => {
    while (next < rules.length) {
      const i = next++;
      const rule = rules[i]!;
      try {
        results[i] = await judgeRule(rule, await retrieve(rule), chat);
      } catch (err) {
        results[i] = { ruleId: rule.id, status: "error", quote: null, heading: null, page: null, reasoning: err instanceof Error ? err.message : "unknown error" };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rules.length) }, worker));
  return results;
}
