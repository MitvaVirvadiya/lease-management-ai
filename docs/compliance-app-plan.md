# Compliance app plan (login, upload + check, history, admin, rulebook, deploy)

Status (2026-12-01, end of day): **M1 to M4 are built, tested and pushed. M5 (deploy to AWS) and M6 (hardening) are not started.** Written 2026-12-01. Decisions marked **[D]** needed the owner's answer; the ones taken are listed under 'Decisions taken'.

## Decisions taken 2026-12-01 ("defaults" + AWS)
- Cloud is **AWS** (free credits), not GCP. PDFs go to a **private S3 bucket**; the DB holds only the object key. Downloads go through the API (it checks ownership, then streams from S3 or hands out a short-lived presigned URL), never a public bucket.
- Sign-up needs an **invite code**; in production no code configured means sign-up is closed. Daily check quota per user (M6).
- Old portfolio routes are **admin-only**.
- **Not decided yet:** the LLM provider after Mercury shuts down on 2026-12-28.
- The agents deploy files (`Dockerfile`, `agents.yml`, `DEPLOY.md`) are GCP-specific only in the deploy layer. M5 needs an AWS version: ECR, Secrets Manager, ECS Fargate (or similar), a GitHub OIDC role with least privilege. **AWS service choices and pricing are not verified; research the current docs before M5.**
- Progress: M1 done (commit `199cfe5`), M2 done (`973fa53`), M3 done (`ac850df`), M4 done (`6db52df`). All on branch `claude/agents-app`.
- **M5 is paused until about 2026-12-20/21 (owner's decision, 2026-12-02).** The plan is `docs/aws-deploy-plan.md`: one small EC2 server with Docker Compose, Caddy and a Postgres container; it replaces the ECS/Fargate/ECR/Secrets Manager list above (App Runner is closed to new customers; ECS and RDS were judged too much for a demo). Open decision before a useful deploy: the LLM that replaces Mercury (shuts down 2026-12-28).
- Everything about getting started on another machine: `docs/new-machine-setup.md`.

## What the user gets
- **User:** register / log in. One page: upload a lease PDF, see the result (decision, score, per-rule verdict with quote and page), see their past documents and re-open any result or the PDF.
- **Admin:** everything above, plus all users' documents with owner and status (filter by decision), and the rulebook editor (add / edit / deactivate rules).

## Architecture (3 containers on AWS + Postgres (Neon or RDS, needs pgvector))
```
Browser --(same-origin cookie)--> web (Next.js)
web server code --(Bearer JWT)--> api (NestJS): users, rules, documents, reports. Owns the DB tables.
api --(x-api-key, sends active rules)--> agents (Fastify): index PDF, run check. Unchanged except small additions.
```
- **Why the browser never calls the API directly:** web and API are on different `*.run.app` domains, so cookies and CORS get painful. Next route handlers / server actions hold the session cookie (httpOnly) and forward the JWT. No CORS needed.
- **Auth:** email + password, hashed with Node `crypto.scrypt` (no native dependency). API issues a JWT (`jose`, 8 h) with `sub` and `role`. Web middleware checks the cookie. Roles: `user`, `admin`. The first admin comes from `ADMIN_EMAIL` / `ADMIN_PASSWORD` env at seed time.
- **Authorization is the main risk:** every document query is scoped `where owner_id = me` unless role is admin. A test proves user A cannot read user B's document or PDF (IDOR).
- **Rules:** the API owns the `rules` table and sends the active rules in each check request (the agents already accepts `{rules}`). Every stored report keeps the rules snapshot, so old results stay explainable after a rule changes.
- **PDF storage:** private S3 bucket (10 MB cap, key `leases/<owner>/<uuid>.pdf`, server-side encryption, public access blocked). The API uploads with the AWS SDK; its task role is the only principal with access.
- **Check call:** synchronous (up to 90 s, spinner in the UI). All three services get a 120 s request timeout. An async job queue is the upgrade, not needed now.

## Data model (API, Drizzle)
- `users(id, email unique, password_hash, role, created_at)`
- `rules(id text pk 'R1'.., title, question, requirement, severity, fail_action, not_found_action, active, updated_by, updated_at)`
- `lease_documents(id, owner_id, filename, size, content_hash, s3_key, agent_document_id, created_at)`
- `compliance_checks(id, document_id, decision, score, report jsonb (results, reasons, rules snapshot), duration_ms, created_at)` (history = many checks per document)

## Modules (each ends in something demonstrable)
| # | Module | Done when |
|---|---|---|
| M1 | **API foundation**: switch Drizzle from `push` to generated migrations (needed for deploy), users table, register/login/me, JWT guard, roles guard, admin seed | `curl` login returns a token; wrong role gets 403; tests pass |
| M2 | **Rules**: table seeded from `DEFAULT_RULES`, admin CRUD (soft delete = `active=false`), zod validation, rule: at least one active rule | admin edits a rule, the next check uses it |
| M3 | **Documents + check**: upload (stores PDF, calls agents `/documents`), list mine / admin lists all (owner, decision, filter), get PDF, run check (loads active rules, calls agents, stores report), error mapping (scanned PDF -> clear message, agents 503 -> "try again") | full flow with `curl`; IDOR test passes |
| M4 | **Web**: login/register, session cookie + middleware, Compliance page (upload, result view, history), Admin pages (all documents table, rulebook editor) | the whole story works in a browser |
| M5 | **Deploy**: Dockerfiles for api and web (Next standalone), Postgres with `vector`, S3 bucket + IAM, 3 containers on AWS, Secrets Manager, CI jobs, smoke test | public URL, register, upload, result |
| M6 | **Hardening**: login rate limit, per-user daily check quota, delete my document, PDF magic-byte check, security headers | listed tests pass |

## Risks to decide on
1. **The Mercury API shuts down 2026-12-28.** After that every check returns an error. Deploy only makes sense with a replacement LLM (env swap, then rerun the evals). **[D]** which provider.
2. **Open signup on a public URL lets anyone spend the LLM credits.** Recommend: invite code or admin-approved signup, plus a daily quota per user (for example 5 checks).
3. **The existing portfolio pages** (Blotter, Matters, Docket, Dates, Counsel) have no auth and use the Gemini key. **[D]** recommend: hide them from the nav and put the API routes behind admin-only, not deleted.
4. **Admins can read every user's lease.** Say so on the register page.
5. **Rule edits can create silent approvals** (disable a critical rule and everything passes). Guard in M2: cannot deactivate the last active critical rule; show a warning. The evals only cover the default rules, so say so in the admin UI.
6. Scope is large for a week with an interview. Order is chosen so each step is demoable: stop after M3 and you still have an API story; after M4 a full demo; M5 gives the live URL.

## Not in this plan
Email verification, password reset, OAuth, async queue, multi-tenant organisations, rule-edit approval workflow.
