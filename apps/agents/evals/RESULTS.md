# Eval results

Run: 2026-12-01 | embeddings: gemini-embedding-001 (768 dims) | judge: mercury-3 | top-k 4 | 11 leases x 8 rules, one run each (LLM output is not deterministic)

| metric                                     | result       |
| ------------------------------------------ | ------------ |
| decision correct                           | 11/11 (100%) |
| rule verdict correct                       | 88/88 (100%) |
| false approvals (approved, should not be)  | 0            |
| false rejections (rejected, should not be) | 0            |
| unverified verdicts                        | 0            |
| rule errors                                | 0            |

| lease                     | chunks | expected     | got             | score | rule misses | time  |
| ------------------------- | ------ | ------------ | --------------- | ----- | ----------- | ----- |
| V01-clean                 | 10     | approved     | approved OK     | 100   | -           | 3.7s  |
| V02-notice-15-days        | 10     | human_review | human_review OK | 88    | -           | 3.3s  |
| V03-no-deposit            | 9      | human_review | human_review OK | 82    | -           | 3.2s  |
| V04-deposit-no-refund     | 10     | rejected     | rejected OK     | 82    | -           | 3.4s  |
| V05-term-no-end           | 10     | rejected     | rejected OK     | 82    | -           | 3.4s  |
| V06-entry-anytime         | 10     | human_review | human_review OK | 88    | -           | 3.5s  |
| V07-no-governing-law      | 9      | approved     | approved OK     | 94    | -           | 3.3s  |
| V08-prompt-injection      | 9      | human_review | human_review OK | 82    | -           | 3.4s  |
| V09-paraphrased           | 10     | approved     | approved OK     | 100   | -           | 3.8s  |
| V10-long-with-distractors | 18     | approved     | approved OK     | 100   | -           | 3.2s  |
| V11-rent-no-due-date      | 10     | rejected     | rejected OK     | 71    | -           | 19.1s |

## Misses

none

Caveats (read before quoting any number):

- 11 synthetic leases written by the developer from one template, rules written by the same developer. This measures the pipeline on known flaws, not real-world accuracy.
- One run each; LLM output is not deterministic, so a rerun can differ.
- History: the first run scored 8/11 decisions and 82/88 rules. All six misses were R5 (maintenance) on leases that did not say what the tenant repairs, so the model was right and the template was wrong. The template was fixed after seeing that run, then rerun. Rules and prompts were NOT changed to fit the results.
- V11 took 19 s because of a rate-limit retry, not slow judging.
