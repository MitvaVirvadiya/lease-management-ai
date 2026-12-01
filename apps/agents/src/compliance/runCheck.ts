import { makeJsonChat, type JsonChat } from "../llm/chat.js";
import { searchDocument } from "../pipeline/indexDocument.js";
import type { EmbedTask } from "../embed/gemini.js";
import { saveCheckRun } from "../store/store.js";
import { checkCompliance } from "./checkCompliance.js";
import { decide, type DecisionReport } from "./decide.js";
import { DEFAULT_RULES, type Rule } from "./rulebook.js";
import type { RuleResult } from "./verdict.js";

export type CheckReport = DecisionReport & { documentId: string; runId: number | null; results: RuleResult[]; rules: Rule[] };

const TOP_K = 4;

/** The whole A3 + A4 flow for one already-indexed lease: retrieve per rule, judge per rule, decide, save. */
export async function runCheck(documentId: string, opts: { rules?: Rule[]; chat?: JsonChat; embed?: (t: string[], task: EmbedTask) => Promise<number[][]>; topK?: number; save?: boolean } = {}): Promise<CheckReport> {
  const rules = opts.rules ?? DEFAULT_RULES;
  const chat = opts.chat ?? makeJsonChat();

  const results = await checkCompliance((rule) => searchDocument(documentId, rule.question, { topK: opts.topK ?? TOP_K, embed: opts.embed }), chat, rules);
  const report = decide(results, rules);
  const runId = opts.save === false ? null : await saveCheckRun({ documentId, decision: report.decision, score: report.score, rules, results, reasons: report.reasons });
  return { ...report, documentId, runId, results, rules };
}
