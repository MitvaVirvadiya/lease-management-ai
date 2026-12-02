# Setting up lease-management-ai on a new machine

Written 2026-12-01 when the work moved from the old Windows machine to a new one. Everything below was run on the old machine; the clean-clone steps were also run from a fresh `git clone` of the pushed branch (see the verification note at the bottom).

## What you need installed
- **Git**, **Node 22 or newer** (the Langfuse SDK needs it), **npm** (this repo uses npm workspaces, not pnpm or yarn), **Docker** (Postgres with pgvector and a local S3 look-alike), the **GitHub CLI** (`gh`, logged in).
- Optional: Chromium for the browser smoke test (`npx playwright install chromium`).

## Set your Git identity first (so GitHub credits your commits)
A new machine has no Git identity. Git then invents one from the computer's name, and GitHub cannot link that address to your account, so the commits do not count on your profile. Set it once, before the first commit (use your own GitHub numeric id and login; both are on `https://api.github.com/users/<login>`):
```bash
git config --global user.name  "<your GitHub login>"
git config --global user.email "<id>+<login>@users.noreply.github.com"   # GitHub's private address: always linked to your account
git config --global --get user.email                                       # check it printed
```
Old commits made with another address stay unlinked unless the history is rewritten.

## Get the code
Work from **`main`** (the compliance work was merged on 2026-12-02; the old `claude/agents-app` branch is obsolete). Everything is pushed to `github.com/MitvaVirvadiya/lease-management-ai`.
```bash
git clone https://github.com/MitvaVirvadiya/lease-management-ai.git
cd lease-management-ai
npm install            # from the repo root: installs all three workspaces
```
The folder can live anywhere. Record where it is in `docs/machine-paths.md`.

## Secrets (never in git)
`.env` is git-ignored and was NOT copied. Create it from the template: `cp .env.example .env`, then fill in. The owner has the real values on the old machine (or in their own password manager):

| Variable | What for | Notes |
|---|---|---|
| `DATABASE_URL` | Postgres | the template value matches `docker compose` |
| `GEMINI_API_KEY` | embeddings (`gemini-embedding-001`, 768 dims) | |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | the judge LLM (OpenAI-compatible) | **Mercury (`api.inceptionlabs.ai`) shuts down 2026-12-28.** Pick a replacement and rerun the evals |
| `JWT_SECRET` | signs login tokens | at least 32 random characters; the API refuses to start without it |
| `INVITE_CODE` | sign-up gate | empty in dev = open sign-up; in production empty = sign-up closed |
| `S3_*`, `AWS_*` | lease PDFs | the template shows the local values (`S3_ENDPOINT=http://localhost:9090`, dummy keys) |
| `AGENTS_URL`, `AGENTS_API_KEY` | API to agents | |
| `API_URL` | web server to API | default `http://localhost:4005` |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` | optional tracing | the owner's project is in the **US** region (`https://us.cloud.langfuse.com`) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | only for the admin seed script | |

## Start everything
```bash
docker compose up -d                      # Postgres+pgvector :5432 and the local S3 look-alike :9090 (bucket lease-pdfs)
npm run db:migrate                        # API tables (Drizzle migrations in apps/api/drizzle)
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='at-least-10-chars' npm run db:seed-admin -w @lease-os/api
npm run dev:agents                        # :4010   (creates its own `rag` schema on start)
npm run dev:api                           # :4005   (seeds the 8 default rules on first start)
npm run dev:web                           # :3015   open http://localhost:3015 and sign in
```
The old portfolio product (Blotter, Docket...) needs demo data: `npm run db:seed`. Its pages are admin-only now.

## Check that it works
```bash
npm run test:agents                       # agents: unit tests (fake LLM and embedder); DB tests skip if Postgres is down
npm test -w @lease-os/api                 # API: needs Postgres AND the s3 compose service; uses a fake agents server
npm test -w @lease-os/web                 # web: unit tests
npm run typecheck -w @lease-os/agents && npm run typecheck -w @lease-os/api && npm run typecheck -w @lease-os/web
npm run build -w @lease-os/web            # production build (this is what a deploy runs)
```
Real-browser smoke test (needs the whole stack running, the real LLM, and an existing admin): see the header of `apps/web/e2e/ui-smoke.mjs`, then `npm run e2e -w @lease-os/web`. It created a throwaway user and lease on every run.
Paid accuracy evals (real LLM): `npm run eval -w @lease-os/agents`; last results in `apps/agents/evals/RESULTS.md` (11 synthetic leases, written by the same author as the rules, one run each).

## Things that already bit us (so they do not bite again)
- **Production build:** `@ark-ui/react` is pinned to `5.26.2`. Newer versions need a React that Next 15.5 does not bundle, and `next build` fails (`next dev` does not show it).
- **Tests use the shared dev database.** The API tests refuse any non-local database and restore the 8 default rules when they finish. If your dev DB ever shows more than 8 rules after a test run, something regressed.
- **Local S3 is not persistent:** `adobe/s3mock` loses files when the container is recreated (the DB keeps the keys), so old documents may then have no PDF. Dev only. (MinIO images could no longer be pulled when we tried, so we switched.)
- **Windows + Git Bash:** a very long single shell command can fail with "unexpected EOF". Write the file with the editor tool, or a script file, instead. Git prints "LF will be replaced by CRLF" warnings: harmless.
- **An old agents process can hold port 4010** (and demand an API key). If a call gets 401 from the agents, check what owns the port.
- The agents' Langfuse tracing sends metadata only, never lease text. Keep it that way.

## Where the project stands
See `CLAUDE.md` ("Current state") and `docs/compliance-app-plan.md`. M1 to M4 are done and tested. **M5 (deploy to AWS) is next and has not been started**; M6 (hardening) after it. The owner is also deciding the replacement for the Mercury LLM.
Interview log: every module has an entry in `project_dev_log.md` in the career-agent repo (find it through `docs/machine-paths.md`).

## Verification note
On 2026-12-01 the pushed branch (`265386f`) was cloned fresh into an empty folder with no `.env`. There: `npm ci` worked; `typecheck` for agents, api and web had 0 errors; tests passed (agents 72, API 47, web 7, with the local Postgres and S3 compose services running); and the production builds of web, api and agents all succeeded. Not run in that clone: the browser smoke test and anything that needs real API keys.
