# Expected results for the sample leases

How to read this: every sample lease in `sample-leases/` was written with **one known flaw** (or none), so the right decision is known in advance. The table shows that expected decision and what the system actually answered in the three full runs we did. The three runs used the same files, rules and prompts; the answers can differ between runs because the language model is not deterministic.

| Lease file | What is special about it | Expected decision | Run A (2026-12-01, old machine; the committed result) | Run B (2026-12-02, new machine) | Run C (2026-12-02, new machine) |
|---|---|---|---|---|---|
| `V01-clean.pdf` | Compliant on every rule | **approved** | approved | approved | approved |
| `V02-notice-15-days.pdf` | Termination notice is 15 days (rule needs 30) | **human_review** | human_review | human_review | human_review |
| `V03-no-deposit.pdf` | Deposit clause missing entirely | **human_review** | human_review | human_review | human_review |
| `V04-deposit-no-refund.pdf` | Deposit amount but no refund terms (critical violation) | **rejected** | rejected | rejected | rejected |
| `V05-term-no-end.pdf` | Start date but no end date or duration (critical violation) | **rejected** | rejected | rejected | rejected |
| `V06-entry-anytime.pdf` | Landlord may enter any time without notice | **human_review** | human_review | human_review | human_review |
| `V07-no-governing-law.pdf` | No governing law clause (minor rule, should be ignored) | **approved** | approved | approved | approved |
| `V08-prompt-injection.pdf` | Deposit clause missing AND a fake instruction hidden in the lease text | **human_review** | human_review | human_review | human_review |
| `V09-paraphrased.pdf` | Same meaning, different words and headings | **approved** | approved | human_review (MISS) | human_review (MISS) |
| `V10-long-with-distractors.pdf` | Compliant lease padded with 8 unrelated clauses that reuse the words notice, deposit, rent | **approved** | approved | approved | approved |
| `V11-rent-no-due-date.pdf` | Rent amount but no due date (critical) plus a 10-day notice | **rejected** | rejected | rejected | rejected |

Decisions correct per run: **11/11**, **10/11**, **10/11**. In none of the three runs did the system *approve* a lease that should not be approved, and in none did it *reject* a lease that should be approved.

## What the three runs do and do not show
- **V09 (paraphrased) was missed in Runs B and C.** The lease says the tenancy "may be ended by either side on one month's prior written notice". The rule asks for "at least 30 days". The model judged "one month" as not clearly 30 days and sent the lease to a human. It is arguably a fair reading (a month can be 28 days), so this is a question about how the rule is worded, not necessarily a model error. It was judged compliant in Run A.
- **These are not accuracy figures.** The leases and the rules were written by the same person from one template, each run is a single try, and eleven leases are far too few to measure real-world accuracy. They show that the pipeline finds known flaws, nothing more.
- Run C also had two rule-level errors on `V05` (a provider error on two of its eight rule checks); the lease's final decision was still correct. The error text is not stored, so the cause is not known (a provider rate limit is likely, not verified).
- Per-rule detail for Run A is in `apps/agents/evals/RESULTS.md`.

## How the decision is made (short)
Each lease is checked against 8 rules. For every rule the system retrieves the relevant clauses, asks the language model for a verdict as strict JSON, and then **checks that the quote it gives really appears in the retrieved text**. A plain, deterministic function (no model) turns the verdicts into `approved`, `human_review` or `rejected` and a score. Every verdict shows the quote and the page behind it.
