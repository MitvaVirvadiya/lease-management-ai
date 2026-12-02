# Lease OS — Wax-seal counsel

> ## Two products in this repo
>
> 1. **Lease compliance checker (the current work, live, on `main`).** Users log in, upload a lease PDF, and get a decision (`approved`, `human_review` or `rejected`) with the exact quote and page behind every rule. Admins see everyone's leases and edit the rulebook. Built from `apps/agents` (RAG + LLM judge), `apps/api` (auth, rules, documents, S3) and `apps/web`. **Start with `docs/new-machine-setup.md` and `CLAUDE.md` ("Current state").**
> 2. **The original lease portfolio console** described in the rest of this README (Wax-seal counsel). It still runs, but its pages and API routes are now **admin-only**: sign in as an admin first.
>
> Compliance app in one picture:
>
> ```
> Browser -> web (Next.js :3015)  --Bearer token from an httpOnly cookie-->  api (NestJS :4005)  --x-api-key + active rules-->  agents (Fastify :4010)
>                                                                              |  Postgres (users, rules, documents, checks)         |  Postgres + pgvector (chunks, runs)
>                                                                              |  S3 (lease PDFs; local dev: adobe/s3mock :9090)      |  Gemini embeddings, LLM judge, Langfuse (metadata only)
> ```
>
> Status: login, upload + check, history, admin lists and the rulebook editor are built and tested. **Not deployed anywhere.** The AWS deploy (M5) and hardening (M6) are next; see `docs/compliance-app-plan.md`.


In-house real-estate counsel for **Northstar Retail**: upload a commercial lease, extract 50+ fields, human-seal the particulars, then commit an outlet, rent schedule, and critical-date alerts. A six-stage matter pipeline and a tool-grounded portfolio chat sit on top.

This is a designed product for counsel + store development — not a CRM grid.

---

## Live deployment and accounts

The compliance app runs on AWS at <https://leaseai.mitvavirvadiya.space/> (one EC2 server, Docker Compose + Caddy HTTPS, Neon Postgres, S3 for PDFs, config in Parameter Store). A push to `main` runs the tests (CI) and, only if they pass, builds the images and deploys through GitHub Actions with a keyless AWS login (OIDC). Sign-up is closed; accounts are created with the seed scripts below. Step-by-step setup: [`docs/aws-beginner-guide.md`](docs/aws-beginner-guide.md). Want to try it with the sample leases? Clone and run it yourself: [`demo/README.md`](demo/README.md).

**Create accounts (locally).** Run from the repo root after `docker compose up -d` and `npm run db:migrate`. Choose your own email and password (at least 10 characters). Re-running resets that account's password; the user seed never changes an existing account's role.
```bash
# one admin (can see every lease and edit the rulebook)
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='choose-a-password' npm run db:seed-admin -w @lease-os/api
# one or more normal users
SEED_USERS_JSON='[{"email":"user1@example.com","password":"choose-a-password"}]' npm run db:seed-users -w @lease-os/api
```
**Create accounts (on the server, in production).** Open a shell with Session Manager (`aws ssm start-session --target <instance-id>`, then `sudo -iu ubuntu`), then:
```bash
cd /opt/lease-os/deploy
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='choose-a-password' \
  docker compose -f docker-compose.prod.yml run --rm --no-deps -e ADMIN_EMAIL -e ADMIN_PASSWORD api npm run db:seed-admin
SEED_USERS_JSON='[{"email":"user1@example.com","password":"choose-a-password"}]' \
  docker compose -f docker-compose.prod.yml run --rm --no-deps -e SEED_USERS_JSON api npm run db:seed-users
```
The passwords live only in your command, never in a file. The deploy does not run these (it would reset passwords). Daily limit: `DAILY_UPLOAD_CAP` (5 new uploads a day for everyone together; empty means no limit).

**Models.** Judge: Inception Mercury 3 (free now; its API shuts down 2026-12-28). Embeddings: Google `gemini-embedding-001`, 768 dimensions. The evals were measured on exactly this pair: change the judge and you must rerun them; change the embedding model and you must re-index the leases and rerun them.

---

## Visual identity

**Name:** Wax-seal counsel  
**Audience:** in-house real-estate counsel and store development  
**Job:** trust an extracted lease enough to commit it

| Token | Hex | Role |
|-------|-----|------|
| Vellum | `#F3EEE6` | Paper *inside* the review surface only |
| Ink navy | `#1E2430` | App chrome / blotter |
| Wax | `#7A1F2B` | Seals, commit, critical dates |
| Foil | `#C4A574` | Hairlines, codes, focus |
| Obligation | `#2F3A2E` | Sealed / trading |

**Type:** Source Serif 4 (clauses, titles) + IBM Plex Sans (ops) + IBM Plex Mono (codes, rupees). No Inter.

**Layout thesis:** leather blotter, not a SaaS dashboard. The shell is ink navy. Vellum appears only when an instrument is open. The first impression is a counsel brief (“₹X a month is sealed and trading”), not a card grid.

**Signature:** extracted fields pin onto a paginated lease as **wax-stamped callouts**. Commit is a seal, not a save.

---

## Stack

| Layer | Choice |
|-------|--------|
| Web | Next.js 15 · Park UI (Ark UI + Panda CSS) |
| API | NestJS |
| ORM | Drizzle + postgres.js |
| Database | PostgreSQL via `DATABASE_URL` only |
| Extract | Gemini (`GEMINI_API_KEY`) with Zod check; rules extractor if the key is unset |
| Chat | Tool-calling over `expiring_in`, `escalations_due`, `deposit_at_risk`, `rent_roll`, `find_outlet` |

```
Next.js 15  :3005
    │  REST
NestJS      :4005
    │  Drizzle / postgres.js
Postgres    DATABASE_URL  (local compose / Neon / Supabase)
    │
Gemini (optional)  — extract + chat prose
Rules counsel      — always available
```

Point this at Neon / Supabase / local by changing `DATABASE_URL` only. There are no provider branches in code. `sslmode` comes from the URL.

---

## Run locally

```bash
cp .env.example .env          # then fill in JWT_SECRET and the other keys (see docs/new-machine-setup.md)
docker compose up -d          # from the repo root: Postgres + pgvector and the local S3
npm install
npm run db:migrate            # Drizzle migrations (db:push is the old way and no longer the supported one)
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='at-least-10-chars' npm run db:seed-admin -w @lease-os/api
npm run db:seed               # portfolio demo data (only the old product needs it)
npm run dev:api               # :4005
npm run dev:web               # :3015
```

Open `http://localhost:3015` and sign in with that admin. Health: `http://localhost:4005/health`. For the compliance app also run `npm run dev:agents` (port 4010).

`db:seed` is idempotent in the demo sense: it rebuilds the 12-instrument blotter to a known state.

Without `GEMINI_API_KEY` the product still runs. Extract uses the Schedule I particulars parser (Phoenix Unit 214 deliberately misreads notice as 60 days). Chat answers from SQL-ish tools and is labeled **Rules counsel (model offline)**.

---

## 2-minute demo

1. Blotter → **Open Unit 214** (or Docket → **Phoenix Unit 214**).
2. On the vellum, the notice pin is faint (60 days). Change **Notice (days)** to `90`. Save. **Seal & commit**.
3. Open the **Schedule** and **Dates** tabs — monthly rent + CAM, expiry and option-window alerts.
4. Counsel → “Which outlets escalate in 90 days?” — answers cite `LS-PLD-118`, `LS-SCW-B22`, `LS-UBC-04`, `LS-NXK-310`.
5. Matters → drag `LS-PHX-214` from Review to **Active**.

---

## Portfolio (12 synthetic Indian retail leases)

Lessee is always **Northstar Retail Private Limited**, trading as Kettle & Copper, Northstar Atelier, Volt Athletica, Ink & Ivory, Loom & Last, or Marrow.

| Code | Mall / unit | Stage | Notes |
|------|-------------|-------|-------|
| LS-PHX-214 | Phoenix Marketcity 214 | Review | Demo extract; notice misread |
| LS-PLD-118 | Phoenix Palladium G-118 | Active | Escalates 15 Sep 2026 |
| LS-SCW-B22 | Select Citywalk B-22 | Active | Escalates 1 Oct 2026 |
| LS-UBC-04 | UB City 04 | Escalation | Step due 20 Aug 2026 |
| LS-NXK-310 | Nexus Koramangala 310 | Active | Escalates 1 Nov 2026 |
| LS-VRP-A12 | VR Punjab A-12 | Active | 3-month deposit, at risk |
| LS-EXA-L5 | Express Avenue L5-09 | Review | Unsealed |
| LS-FRM-221 | Forum Sujana 221 | Extract | Scan |
| LS-ELT-G07 | Elante G-07 | Active | Trading |
| LS-LLU-F18 | Lulu F-18 | Exit | Expires 30 Sep 2026 |
| LS-AMB-S4 | Ambience S-4 | Intake | Scan, not extracted for commit |
| LS-SWG-P02 | Seawoods P-02 | Active | Trading |

Instruments live in `data/samples/` after seed (text + a few generated PDFs).

---

## Scripts

| Script | What |
|--------|------|
| `npm run db:generate` | Drizzle generate |
| `npm run db:migrate` | Drizzle migrate |
| `npm run db:push` | Push schema |
| `npm run db:seed` | Rebuild blotter + write samples |
| `npm run db:seed-admin -w @lease-os/api` | Create or reset an admin (needs `ADMIN_EMAIL`, `ADMIN_PASSWORD`) |
| `npm run dev:agents` | Agents service on :4010 |
| `npm run test:agents`, `npm test -w @lease-os/api`, `npm test -w @lease-os/web` | Tests (API tests need Postgres and the `s3` compose service) |
| `npm run e2e -w @lease-os/web` | Real-browser smoke test (needs the whole stack and the real LLM) |

---

## Resume bullets

- Built an AI lease-ops console that extracts 50+ commercial-lease fields (Gemini structured JSON or a deterministic Schedule I parser) into a reviewed, Zod-checked schema.
- On commit, generates the outlet, CAM-aware monthly schedule, obligations, and critical-date alerts across a six-stage counsel pipeline.
- Portfolio chat answers expiry, escalation, and deposit questions only from Postgres tools — it cannot invent rupees.

## Interview talking points

- Why a human seal is mandatory: extraction will happily read “sixty (60) days” from a fit-out clause as notice.
- Why chat is tool-only: counsel will not forgive a hallucinated rent step.
- `DATABASE_URL` portability — same Drizzle client for local, Neon, or Supabase.

## Out of scope

E-sign, accounting export, native mobile.
