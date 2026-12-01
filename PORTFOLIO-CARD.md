# Lease OS — wax-seal counsel

**Thesis:** Trust an extracted retail lease enough to commit it — vellum instrument, wax-stamped fields, then outlet + schedule + dates.

**Stack:** Next.js 15 · Park UI (Ark + Panda) · NestJS · Drizzle · Postgres (`DATABASE_URL`) · Gemini extract (rules fallback)

**Shots:**
1. Blotter — “₹X a month is sealed and trading” + Unit 214 awaiting seal
2. Review — vellum folio with wax pins; notice field faint at 60 days
3. Counsel — “which outlets escalate in 90 days?” with foil lease-code citations

**Resume:**
- Extracted 50+ commercial-lease fields via Gemini structured output (Zod-checked) with a deterministic Schedule I fallback so the demo runs without a key.
- Commit writes outlet, CAM-aware rent schedule, and critical-date alerts; NL chat may only quote tool results from Postgres.

**Run:** from repo root `docker compose up -d`, then `npm install && npm run db:push && npm run db:seed && npm run dev:api && npm run dev:web` → http://localhost:3015

**2-minute demo:** Open Phoenix Unit 214 → fix notice 60 → 90 → Seal & commit → show schedule + expiry alert → ask chat the 90-day escalation question → drag the card to Active.

---

## Compliance checker (current work; claim only what is built and measured)

**Thesis:** Upload a lease PDF and get `approved`, `human_review` or `rejected` with the exact quote and page behind every rule, so a person can verify the AI instead of trusting it.

**Built and tested:** PDF ingest, clause-aware chunking, Gemini embeddings in pgvector, one LLM call per rule with strict JSON, a quote check against the retrieved text, a pure decision function, login with roles, an admin-editable rulebook, S3 storage, an admin view of all leases, Langfuse tracing that sends metadata only, a real-browser smoke test.

**Measured (say the limits out loud):** 11 synthetic leases, 11/11 decisions and 88/88 rule verdicts, one run each, written by the same author as the rules. The first run was 8/11 because of a flaw in the test lease, not the model. 72 agents tests, 47 API tests, 7 web tests, 31 browser checks.

**Not done:** deployed nowhere (AWS deploy is next), no login rate limit yet, evals do not cover edited rules, prompt-injection defence is soft.

**Honest resume wording:** "built" and "tested"; never "deployed" or "accurate" until those are true. Full decision and mistake log: the career-agent repo, `interviews/project_dev_log.md`.
