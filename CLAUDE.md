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
- After every walkthrough answer, log the question, the owner's answer, the corrected answer and a 1-5 score in the career-agent repo's `interviews/qa_log.md`, repeated mistakes in `interviews/lessons.md`, and weak topics in `03_skill_gap_and_builds.md` (find that repo through `docs/machine-paths.md`; it is NOT necessarily a sibling folder). Wait for the owner to say "start" before building the next module.
- After every module or notable fix (any app, not only agents), append an entry to the career-agent repo's `interviews/project_dev_log.md` (path in `docs/machine-paths.md`): what was built, the decisions and alternatives, every mistake and how it was found (say whose it was), interview angles, known gaps. It feeds the final whole-project interview prep.
- Never invent resume numbers: a claim needs a built and measured result.
- Do not push, open PRs or delete repos without being asked. Never commit `.env`. (On 2026-12-01 the owner explicitly asked for everything to be pushed before moving machines; that was a one-off.)

## Current state (updated 2026-12-01, end of the session on the old machine)

**Branch to work on: `claude/agents-app`** (all of it pushed; `main` has none of this). Setup on a new machine: `docs/new-machine-setup.md`. Where the sibling repos live: `docs/machine-paths.md`. The plan and progress: `docs/compliance-app-plan.md`.

The monorepo holds two products. The **compliance app** (this work) is `apps/agents` + the auth, rules, documents and compliance parts of `apps/api` + the `/login`, `/compliance` and `/admin` pages of `apps/web`. The **old lease portfolio product** (Blotter, Matters, Docket, Dates, Counsel) is still there, admin-only, at `/blotter`, `/pipeline`, `/leases`, `/alerts`, `/chat`.

### What is built (M1 to M4 of the plan, plus the agents A1-A5, monitoring and tracing)
- **Agents (`apps/agents`, Fastify, port 4010):** `POST /documents` (PDF in; ingest, clause-aware chunking, Gemini embeddings, pgvector) and `POST /documents/:id/check` (one LLM call per rule with strict JSON + zod, a quote check that the quote really is in the retrieved text, then the pure `decide()` gives `approved | human_review | rejected`). `GET /stats` and `npm run stats -w @lease-os/agents` for health metrics from `rag.check_runs`. Langfuse tracing is metadata only (no lease text); a leak test enforces it. Last measured: 11 synthetic leases, 11/11 decisions and 88/88 rule verdicts, one run each, written by the same author as the rules (`apps/agents/evals/RESULTS.md`). Do not present this as an accuracy figure.
- **API (`apps/api`, NestJS, port 4005):** M1 accounts and auth (`/auth/register|login|me`, JWT 8 h, global `AuthGuard` + `RolesGuard`, private by default, invite-code sign-up, `db:seed-admin`, Drizzle migrations). M2 rulebook (table `rules`, ids R1.. never reused, soft delete, seeded with 8 defaults, `GET /rules`, `GET/POST/PATCH /admin/rules`, guard: at least one active critical rule and at most 20 active rules, serialised by an advisory lock). M3 documents (`/compliance/documents` upload / list / one / `/pdf` / `/:id/check`, `/admin/compliance/documents`; PDFs in S3, DB keeps the key; others' documents are 404; the API sends the active rules to the agents and stores the report with the rules snapshot).
- **Web (`apps/web`, Next.js 15, port 3015):** M4. The browser only talks to its own server: `/api/proxy/*` adds the token from an httpOnly cookie and forwards to the API, `/api/auth/*` sets/clears the cookie. Pages `/login`, `/register`, `/compliance` (upload + automatic check + history), `/compliance/[id]` (result with quotes and pages), `/admin/documents`, `/admin/rules`. The web server only decodes the token for display; the API decides permissions.
- **Tests (old machine, last run):** agents 72, API 47 (needs Postgres + the local S3 compose service), web 7; real-browser smoke `apps/web/e2e/ui-smoke.mjs` 31 checks; `next build` passes. Commands in `docs/new-machine-setup.md`.

### What is NOT done
- **M5: deploy to AWS: PAUSED by the owner until about 2026-12-20/21 (the week before the interview). Do not build Dockerfiles, CI or AWS resources before then.** The plan is `docs/aws-deploy-plan.md` (2026-12-02): one small EC2 server running Docker Compose with Caddy for HTTPS and Postgres in a container, PDFs in a private S3 bucket via the server's IAM role; no load balancer, RDS or Fargate. The owner has about $130 of AWS credit and is new to AWS. Mercury is enough for the interview if it is on or before 2026-12-28. Earlier decision 2026-12-01: AWS, not GCP; PDFs in a private S3 bucket. Not started: needs Dockerfiles for api and web, an AWS version of the agents deploy guide (the existing `apps/agents/DEPLOY.md`, `Dockerfile` and `.github/workflows/agents.yml` are GCP/Cloud Run and say so), ECR, Secrets Manager, a container service, an IAM role for S3, a Postgres with pgvector (Neon or RDS), CI jobs. **The AWS service choices and pricing were never verified; read the current AWS docs first and check them against the owner's free credits.** Nothing is deployed anywhere.
- **M6: hardening.** Login rate limit, per-user daily check quota, delete-my-document (must also delete the S3 objects; deleting a user today leaves them), PDF/security headers review, password reset.
- **Open decision: the replacement for the Mercury LLM, which shuts down 2026-12-28.** Only `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` change, but the evals must be rerun after any model change.
- Known gaps (full list in the career-agent repo's `interviews/project_dev_log.md`): the prompt-injection defence is soft; a clause no rule covers can be approved silently; edited or new rules are not covered by the evals; admins can read every user's lease; the check is synchronous (up to ~100 s); the S3 code was only tested against a local look-alike; the browser test is not in CI and only ran on Chromium.

### Rules of engagement that matter on a new machine
- The owner is learning this project for an interview. For `apps/agents` the assistant writes the code, walks through it, then asks short questions one at a time about the AI parts only. Wait for the owner to say "start" before the next module. After every module append to the dev log (see Working rules above). Be direct: the owner asked not to be flattered ("if I'm wrong, tell me I'm wrong").
- Run mutation checks on security-critical tests (remove the guard, watch the test fail). It found two weak tests in this project.
- Read the real screen, not only the tests: the misleading "every rule is met" wording was found by looking at a screenshot.
- Run `npm run build -w @lease-os/web` early: it caught a build break that `next dev` hides.
