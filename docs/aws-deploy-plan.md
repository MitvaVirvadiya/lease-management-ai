# M5: deploy the compliance app to AWS (end-to-end plan)

Status 2026-12-02: **plan only. Nothing has been created on AWS and no code for M5 exists yet.** Written from the repo and from AWS's own pages read on 2026-12-01/02. Every fact is tagged **[AWS]** (read on an AWS page), **[3rd]** (third-party blog only, treat as a hint), **[repo]** (checked in this repo) or **[unverified]**. Prices are us-east-1 and change; re-check before spending.

This repo is public: no account IDs, keys, emails or personal data go in this file or in any file of M5.

## 1. Decisions needed from the owner before step P1 starts

| # | Decision | Recommendation | Why it blocks |
|---|---|---|---|
| D1 | AWS account state: plan (Free or Paid), credits left, credit expiry | Check in Billing > Credits | Free plan **closes the account** after 6 months or when credits run out, whichever is first; 90 days to upgrade to Paid or lose everything [AWS] |
| D2 | LLM that replaces Mercury (shuts down 2026-12-28) | Pick one, set `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, rerun evals | A deploy without it returns errors after 2026-12-28 [repo]. No option verified yet. |
| D3 | Deploy style: keep running, or deploy for a demo and tear down | Demo and tear down (see section 4) | Decides whether the monthly cost matters |
| D4 | Infrastructure as code: Terraform, CDK, or AWS CLI scripts | Terraform or CDK (reliable teardown) | Terraform is not installed on the Mac; CDK needs a Node setup that already exists |
| D5 | Region | `us-east-1` (all prices below are for it) | Another region (for example `ap-south-1`) changes prices; not checked |
| D6 | Task shape: one task with 3 containers, or 3 services | One task (section 2, option A) | See section 2 |
| D7 | Rule R4 wording: does "one month's notice" meet the 30-day rule? | Owner's call | Eval V09 fails on it in 2 of 2 runs [repo] |

## 2. Architecture

```
Internet --HTTPS--> ALB --> [ web :3015 ] --server-side--> [ api :4005 ] --x-api-key--> [ agents :4010 ]
                                                                 |                           |
                                                          S3 (private bucket)         RDS PostgreSQL + pgvector
                                                          (task role, no keys)        (api tables + agents `rag` schema)
```

The browser only talks to the web server (cookie, same origin); the API and agents are never called by the browser [repo: `docs/compliance-app-plan.md`, `NEXT_PUBLIC_API_URL` is not used by the web source].

**Compute: Amazon ECS on Fargate, ARM64.** AWS App Runner is closed to new customers since 2026-04-30; AWS points to ECS Express Mode [AWS]. Express Mode creates the cluster, task definition, service, ALB with HTTPS, auto scaling, alarms and security groups; no extra charge beyond the underlying resources; ARM64 supported; up to 25 services per ALB; default deployment is canary [AWS]. A service is private if you give it private subnets (internal ALB) [AWS].

Two ways to shape it:
- **A. One task, three containers (recommended).** web, api and agents in one task definition talk over `localhost`. Only web gets traffic from the ALB. No service-to-service networking to get wrong, one public IPv4 for the task instead of three. Cost: they scale and fail together, and a heavy PDF check can take CPU from web. Needs a plain ECS service behind the ALB (multi-container tasks with Express Mode were **not verified**).
- **B. Three services.** web public, api and agents private. With **ECS Gateway** each service picks `PUBLIC` or `PRIVATE`, and a service that must never be internet-facing must filter on `PRIVATE` [AWS]. **Not stated in the docs:** how one service calls another privately (hostname format, security-group rules), and whether one gateway can hold both public and private services. These must be answered by a small experiment before B is chosen. Express Mode and Gateway do not work together [AWS].

**Database:** Amazon RDS for PostgreSQL 16, 17 or 18 supports pgvector 0.8.x [AWS]. `apps/agents/src/db/migrate.ts` runs `create extension if not exists vector`, so the database user the agents use must be allowed to create extensions (the RDS master user can). Aurora Serverless v2 can scale to 0 ACU, but the pages read conflict on minimum capacity and resume time, so RDS `db.t4g.micro` is the default [AWS conflict].

**Storage:** one private S3 bucket (Block Public Access on, default encryption, 10 MB PDF cap already enforced by the API). The task role is the only principal with access; no access keys in production, and `S3_ENDPOINT` stays unset [repo: `.env.example`].

**Secrets:** AWS Secrets Manager costs $0.40 per secret per month [AWS]; SSM Parameter Store standard parameters are free [AWS]. Whether Express Mode can inject either as environment variables is **not stated** in the docs read. Plain ECS task definitions can [unverified here].

## 3. Environment contract per container (names only)

| Container | Variables | Notes |
|---|---|---|
| agents | `DATABASE_URL`, `GEMINI_API_KEY`, `GEMINI_EMBED_MODEL`, `EMBED_DIMENSIONS`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `AGENTS_API_KEY`, `LANGFUSE_*` (optional), `PORT` | In production the agents refuse to start without `AGENTS_API_KEY` [repo: `server.ts`]. Existing Dockerfile listens on 8080 and has a `/health` check. |
| api | `DATABASE_URL`, `JWT_SECRET`, `INVITE_CODE`, `WEB_ORIGIN`, `AGENTS_URL`, `AGENTS_API_KEY`, `S3_BUCKET`, `S3_REGION`, `API_PORT` | `INVITE_CODE` empty in production closes sign-up [repo]. `ADMIN_EMAIL`/`ADMIN_PASSWORD` only for the one-off admin seed. |
| web | `API_URL` (server side) | Next.js standalone build; `next.config.ts` has no `output: "standalone"` yet, so P1 adds it. |

## 4. Cost (us-east-1, monthly, before LLM calls)

Verified unit prices [AWS]: Fargate ARM $0.0000089944 per vCPU-second and $0.0000009889 per GB-second; ALB $0.0225 per hour plus $0.008 per LCU-hour; public IPv4 $0.005 per hour; ECR $0.10 per GB-month; Secrets Manager $0.40 per secret.

| Item | About | Basis |
|---|---|---|
| Fargate ARM, 1 vCPU and 2 GB total (0.25+0.25+0.5 vCPU) | $29 | AWS rates; sizes are my estimate and must be load-tested |
| ALB with 2 public IPs, small LCU use | $25 | AWS rates |
| Public IPv4 on the task(s) (avoids a NAT Gateway) | $4 (A) to $11 (B) | AWS rate |
| RDS `db.t4g.micro` plus 20 GB | $14 | [3rd] only |
| Secrets, ECR, logs, S3 | $4 | partly AWS, partly estimate |
| **Total** | **about $76 (A) to $83 (B)** | about $2.5 to $2.8 per day |

$100 to $200 of credits is therefore about 1.5 to 2.5 months, not 6. **For an interview, deploy, demo, then delete the services**; deleting an Express Mode service removes its ALB, target group, security groups and alarms [AWS]. RDS and the S3 bucket must be deleted separately (final snapshot if the data matters). The LLM provider's own bill is separate, unless the choice is a Bedrock model, which would spend credits [unverified].

Not verified: whether ALB, Fargate and RDS are all allowed on the Free plan (the FAQ list of excluded services could not be read). RDS creation is listed as a credit-earning activity, so RDS is probably allowed [AWS, inference].

## 5. Phases, with a gate after each

**P0: account guardrails (owner, in the console).** MFA on root, no daily use of root, an IAM Identity Center or IAM admin user, a Budgets alarm at a low amount, billing alerts to an email. Sign in locally with `aws login` or SSO; never paste keys into chat or a file. *Gate:* `aws sts get-caller-identity` works.

**P1: containers (code; I write it, you review).** `apps/api/Dockerfile` and `apps/web/Dockerfile` (repo root as build context, like the agents one), `output: "standalone"` for web, `.dockerignore`, health checks, non-root user, ARM64 builds (native on this Mac, `buildx` for CI). A local compose profile that runs all three images against local Postgres. *Gate:* the 31-check browser smoke test (`npm run e2e -w @lease-os/web`) passes against the containers.

**P2: AWS foundation.** VPC choice (default VPC is fine for a demo), S3 bucket, three ECR repositories (immutable tags, scan on push [AWS skill]), RDS PostgreSQL with pgvector, secrets, IAM roles (task execution role; task role limited to `s3:GetObject/PutObject/DeleteObject` on `leases/*` of the one bucket), security groups (database reachable only from the task). *Gate:* a one-off task connects to the DB and `create extension vector` succeeds.

**P3: deploy.** Push images, create the service (option A or B), run migrations as a one-off task (`npm run db:migrate`; whether `run-task` can reuse an Express Mode role is **not stated** in the docs, another reason option A uses a plain ECS service), seed the first admin with a one-off task, set `INVITE_CODE`. *Gate:* `/health` of api and agents returns 200 from inside the task; the public URL serves `/login`.

**P4: CI/CD.** GitHub OIDC role with least privilege (trust restricted to this repo and branch, no long-lived keys), a workflow that runs tests, builds ARM64 images, pushes to ECR and updates the service. The existing `.github/workflows/agents.yml` is the Cloud Run version and must be replaced. *Gate:* a push to the deploy branch updates the service; a bad push rolls back.

**P5: prove it.** Run the evals with the replacement LLM before go-live; run the browser smoke test with `WEB_URL=<live URL>`; try as user A to read user B's document (must fail); check S3 objects are private; check sign-up is closed without the invite code. *Gate:* evals at least as good as the recorded results, smoke 31/31, no public S3 access.

**P6: operate and tear down.** A short runbook: how to deploy, roll back, read logs, rotate `JWT_SECRET`, delete everything. A `teardown` command or Terraform destroy, a check that no ALB, NAT Gateway, RDS or Elastic IP remains (these are the usual surprise bills), and a billing check the next day.

## 6. Risks to settle before a public link

1. **Anyone with the invite code can spend your LLM quota.** M6 (per-user daily check quota, login rate limit) is not built. Keep the invite code private or do M6 first.
2. **Admins can read every user's lease.** State it on the register page (already in the plan).
3. **Mercury ends 2026-12-28.** No deploy is useful after that without D2.
4. **Provider rate limits:** the Gemini free tier returned HTTP 429 during the evals on 2026-12-01 and the embed client gives up after about 14 seconds of retries. A demo with several uploads could hit it.
5. **Soft prompt-injection defence and silent approvals** are known gaps (see `CLAUDE.md`); they are not fixed by deploying.
6. **Express Mode canary deploys:** the docs say a metric alarm detects faulty deployments but do not say it rolls back automatically.

## 7. Sources

- AWS Free Tier plans: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.md
- App Runner availability change: https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html
- ECS Express Mode: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-overview.html and https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-work.html
- ECS Gateway: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/gateway-overview.html and https://docs.aws.amazon.com/AmazonECS/latest/developerguide/gateway-connect-service.html
- Fargate, ALB, VPC (public IPv4), ECR and Secrets Manager pricing pages on aws.amazon.com
- RDS PostgreSQL extension versions: https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html
