import { llmConfigFromEnv, makeJsonChat, tracedChat, type JsonChat } from "../llm/chat.js";
import { searchDocument } from "../pipeline/indexDocument.js";
import type { EmbedTask } from "../embed/gemini.js";
import { getTracer } from "../observability/tracer.js";
import { saveCheckRun } from "../store/store.js";
import { checkCompliance } from "./checkCompliance.js";
import { decide, type DecisionReport } from "./decide.js";
import { DEFAULT_RULES, type Rule } from "./rulebook.js";
import type { RuleResult } from "./verdict.js";

export type CheckReport = DecisionReport & { documentId: string; runId: number | null; results: RuleResult[]; rules: Rule[] };

const TOP_K = 4;
// Overall time budget for one check. Must stay under the Cloud Run request timeout (120 s) so we fail cleanly instead of being cut off.
export const CHECK_DEADLINE_MS = 90_000;
// If this share of rules (or more) failed with `error`, the AI provider is probably down. Do not hand a human an empty analysis.
export const MAX_ERROR_RATIO = 0.5;

/** The check could not run properly (provider outage or deadline). The caller should retry later. Nothing is saved. */
export class CheckUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckUnavailableError";
  }
}

/** The whole A3 + A4 flow for one already-indexed lease: retrieve per rule, judge per rule, decide, save. */
export async function runCheck(documentId: string, opts: { rules?: Rule[]; chat?: JsonChat; embed?: (t: string[], task: EmbedTask) => Promise<number[][]>; topK?: number; save?: boolean; deadlineMs?: number } = {}): Promise<CheckReport> {
  const rules = opts.rules ?? DEFAULT_RULES;
  const chat = opts.chat ?? tracedChat(makeJsonChat(), llmConfigFromEnv().model);

  const tracer = getTracer();
  try {
    return await tracer.span("lease-check", { documentId, ruleCount: rules.length }, async (s) => {
      const startedAt = Date.now();
      const signal = AbortSignal.timeout(opts.deadlineMs ?? CHECK_DEADLINE_MS);
      const results = await checkCompliance((rule) => searchDocument(documentId, rule.question, { topK: opts.topK ?? TOP_K, embed: opts.embed }), chat, rules, { signal });
      const failed = results.filter((r) => r.status === "error").length;
      if (failed / rules.length >= MAX_ERROR_RATIO) throw new CheckUnavailableError(`${failed} of ${rules.length} rules failed (provider unavailable or deadline exceeded). Try again later.`);
      s.set({ failedRules: failed });
      const report = decide(results, rules);
      const runId = opts.save === false ? null : await saveCheckRun({ documentId, decision: report.decision, score: report.score, rules, results, reasons: report.reasons, durationMs: Date.now() - startedAt });
      s.set({ decision: report.decision, score: report.score, durationMs: Date.now() - startedAt });
      return { ...report, documentId, runId, results, rules };
    });
  } finally {
    await tracer.flush(); // before replying: a serverless instance may be frozen once the response is sent
  }
}
