# CLAUDE.md — lease-management-ai

## Layout (npm workspaces)

| App | Package | What it is | Stack |
|---|---|---|---|
| `apps/web` | `@lease-os/web` | Frontend | Next.js 15, Park UI, Panda CSS |
| `apps/api` | `@lease-os/api` | REST API, DB owner | NestJS (CommonJS), Drizzle, postgres.js |
| `apps/agents` | `@lease-os/agents` | All AI agents (compliance/RAG now; voice or others later) | Plain TypeScript, ESM, vitest |

## Boundaries

- **Agents stay out of the REST API.** `apps/api` must not hold agent loops, prompts or RAG logic. `apps/agents` must not hold CRUD routes or UI.
- The web app talks to the REST API for normal data. It talks to `apps/agents` only for agent features (chat, voice, compliance checks).
- Agents may call the REST API when they need lease data. The API may call agents. Neither imports the other's source: use HTTP, or a small shared package if one is ever needed.
- One folder per agent under `apps/agents/src/` (e.g. `ingest/`, later `compliance/`, `voice/`). A new agent type gets a new folder, not a new app, until it needs its own deploy.
- `apps/agents` is ESM (`"type": "module"`, `.js` import suffixes). `apps/api` is CommonJS. Do not mix them.

## Commands

- `npm run dev:agents`, `npm run test:agents`
- `npm run typecheck -w @lease-os/agents`
- `npm run format` (Prettier, one-line style: `printWidth` 1000, `objectWrap: collapse`; also runs on save in VS Code)
- Postgres: `docker compose up -d`, `DATABASE_URL` only.

## Working rules for AI assistants

- **Frontend and REST API:** assistants may write the code.
- **Agents (`apps/agents`) is a learn-by-walkthrough project (rule changed 2026-11-30).** The assistant writes the code, as well as it can. After each module it walks the owner through it, then asks 3-4 short questions, one at a time, ONLY about the AI/agent parts (chunking, embeddings, retrieval, prompts, LLM output validation, scoring, evals): what happens internally, why it is written this way, what breaks, the trade-off. Do not quiz on plain Node/TS mechanics. Keep answers short; do not go deep on one module. System-design questions only at the end.
- After every walkthrough answer, log the question, the owner's answer, the corrected answer and a 1-5 score in `../career-agent/interviews/qa_log.md`, repeated mistakes in `lessons.md`, and weak topics in `../career-agent/03_skill_gap_and_builds.md`. Wait for the owner to say "start" before building the next module.
- After every module or notable fix (any app, not only agents), append an entry to `../career-agent/interviews/project_dev_log.md`: what was built, the decisions and alternatives, every mistake and how it was found (say whose it was), interview angles, known gaps. It feeds the final whole-project interview prep.
- Never invent resume numbers: a claim needs a built and measured result.
- Do not push, open PRs or delete repos without being asked. Never commit `.env`.

## Current state

- `apps/agents` is a Fastify service (`npm run dev:agents`): `POST /documents` (PDF in, chunked, embedded, stored in pgvector), `POST /documents/:id/check` (rules judged by an LLM, then `decide()` gives `approved | human_review | rejected`). `x-api-key` required when `AGENTS_API_KEY` is set (mandatory in production).
- Flow: `ingest/` (clean text) -> `chunk/` (by clause) -> `embed/` (Gemini) -> `store/` (pgvector, schema `rag`) -> `compliance/` (rules, grounded verdicts, `decide`) -> `evals/` (11 synthetic leases, see `evals/RESULTS.md`).
- Monitoring (step 1): `GET /stats?days=7` and `npm run stats -w @lease-os/agents` read health metrics (decision mix, human-review rate, per-rule error/unverified/not_found rates, p50/p95 duration) from `rag.check_runs` with SQL. Tokens and cost are not in these stats.
- Tracing (step 2): `observability/` sends traces to Langfuse when `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set (otherwise a no-op). Trace shape: `lease-check` > `rule` > `llm-call`, with rule id, status, page, model, token counts, latency. **Metadata only: no lease text, prompts, quotes or model replies are ever sent** (types + `safeMeta` + a leak test). `npm run trace:smoke` shows the exact payload against a local fake server. Verified against Langfuse cloud (US region) on 2026-12-01: spans nest, Mercury returns token usage, input/output stay null, no host details sent.
- Deploy: `apps/agents/Dockerfile`, `.github/workflows/agents.yml`, `apps/agents/DEPLOY.md` (Cloud Run). Not deployed yet.
- Auth (M1 of docs/compliance-app-plan.md, done): `apps/api` has `users`, `/auth/register|login|me`, JWT (8 h, HS256), global `AuthGuard` + `RolesGuard` (private by default, `@Public()`, `@Roles()`), invite-code sign-up, `db:seed-admin`, Drizzle migrations in `apps/api/drizzle`. Old portfolio routes are admin-only, so the old web pages need a login until the web app gets one (M4). API tests: `npm test -w @lease-os/api` (needs the local Postgres; never uses the `.env` DB).
- Rules (M2, done): table `rules` in `apps/api` (ids R1.. never reused, soft delete via `active`), seeded with the 8 defaults on first start. `GET /rules` (any user, read-only), `GET/POST/PATCH /admin/rules` (admin). Every change must leave at least one active critical rule and at most 20 active rules, serialised by an advisory lock. `RulesService.activeForAgent()` returns the exact shape the agents service takes in `POST /documents/:id/check`.
- Compliance API (M3, done): `/compliance/documents` (upload, list, one, `/pdf`, `/:id/check`) and `/admin/compliance/documents`. PDFs go to S3 (`S3_BUCKET`; local dev: `docker compose up -d` starts an S3 look-alike on :9090), the DB keeps the key. The API calls the agents service over HTTP (`AGENTS_URL`, `AGENTS_API_KEY`) and sends the active rules. Others' documents are 404. Tests need Postgres and the `s3` compose service.
- Web (M4, done): `apps/web` talks only to its own server. `/api/proxy/*` adds the token from an httpOnly cookie (`lease_session`) and forwards to the API (`API_URL`); `/api/auth/*` sets and clears the cookie. Pages: `/login`, `/register`, `/compliance` (upload + check + history), `/compliance/[id]` (result), admin: `/admin/documents`, `/admin/rules`; old portfolio pages are admin-only at `/blotter`, `/leases` etc. The web server only decodes the token for display; the API decides permissions. Tests: `npm test -w @lease-os/web`; real-browser smoke: `npm run e2e -w @lease-os/web` (needs the whole stack, see the header of `apps/web/e2e/ui-smoke.mjs`). `@ark-ui/react` is pinned to 5.26.2 because newer versions break `next build`.
- Next: rules in the database with admin CRUD (REST API owns the table and sends rules in the check request), then the web page.
