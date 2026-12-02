# M5: put the compliance app on AWS (simple version: one EC2 server)

**Status 2026-12-02 (evening): M5 is IN PROGRESS.** Built and tested on a laptop: `apps/api/Dockerfile`, `apps/web/Dockerfile`, `deploy/` (production Compose with Caddy, `Caddyfile`, `deploy.sh`, `.env.example`), `.github/workflows/ci.yml` and `deploy.yml`, `db:seed-users`, and the daily upload cap. **Nothing exists on AWS yet.** The AWS and GitHub steps are for the owner to do, step by step, with **`docs/aws-beginner-guide.md`** (console and CLI side by side). The interview is on or before 2026-12-20, so the deploy must happen before then; only the **LLM replacement** waits until about 20-21 December (Mercury shuts down 2026-12-28 and is enough for the interview).

Owner decisions of 2026-12-02: one EC2 server, no ALB/Fargate/RDS; database = **Neon** (free, pgvector supported) with a Postgres container as the fallback; domain on **Cloudflare**; sign-up closed (empty `INVITE_CODE`), accounts created by `db:seed-admin` and `db:seed-users`; at most **5 new lease uploads a day for everyone** (`DAILY_UPLOAD_CAP=5`); about $130 of AWS credit; no CI/CD decided before, now written but not yet run on GitHub.

This repo is public: no account IDs, keys, domain names or personal data in this file or in any M5 file.

Tags: **[AWS]** read on an AWS page; **[3rd]** third-party site only (treat as a rough guess); **[repo]** checked in this repo; **[unverified]** not checked.

## 1. The idea

Run everything on **one small virtual server (EC2)** with Docker, the same way it runs on a laptop today. The AI model is not on our server: the app only sends HTTP requests to Gemini (embeddings) and Mercury (verdicts), so the server needs normal CPU and RAM, not a GPU.

```
Browser --HTTPS--> [ EC2 server ]
                    Caddy (HTTPS, port 80/443, the only open ports)
                      -> web   (Next.js)  -> api (NestJS) -> agents (Fastify)
                                               |                  |
                                               +------ Neon (managed Postgres + pgvector, outside AWS; or a db container on the server)
                    PDFs: one private S3 bucket, reached with the server's IAM role (no keys on the server)
```

What we do NOT use, and why: no load balancer (Caddy does HTTPS), no RDS (Postgres is a container), no Fargate or ECS (no orchestration needed for one server), no ECR (images are built on the server), no gateway or proxy service. Fewer AWS services to learn, fewer bills to forget.

## 2. Words explained simply

| Word | What it is |
|---|---|
| **EC2** | A virtual computer you rent by the hour. You log in with SSH and run Docker on it. You already know this one. |
| **EBS** | The EC2 server's hard disk. Postgres data lives here. Billed per GB-month even when the server is stopped. |
| **Security group** | The server's firewall. We open only ports 80 and 443 to the world, and SSH only to your own IP (or use Session Manager and open no SSH at all). |
| **Elastic IP** | A fixed public address, so your domain keeps pointing at the server after a restart. Public IPv4 costs $0.005 per hour [AWS], about $3.65 a month. |
| **IAM role (instance profile)** | Permission attached to the server itself, so the app can use one S3 bucket without any access keys in a file. |
| **Docker Compose** | One file that starts all the containers together (web, api, agents, db, caddy). We already have a compose file for the database. |
| **Caddy** | A small web server container that gets a free HTTPS certificate from Let's Encrypt automatically for your domain. This replaces a load balancer. |
| **Migration (one-off task)** | A single command that creates or updates the database tables, run once per release. On one EC2 it is just `docker compose run --rm api npm run db:migrate`. "Migration task" in my earlier plan meant the same thing done as a separate container job on ECS. |
| **ALB (Application Load Balancer)** | A managed AWS front door that spreads web traffic over many servers and handles HTTPS. It costs about $25 a month before any traffic [AWS rates]. Useful for many servers, not needed for one. |
| **Fargate** | AWS runs your containers for you with no server to log in to. You pay per CPU and memory second. More moving parts than one EC2. |
| **ECS and ECS Express Mode** | ECS is AWS's container scheduler. Express Mode is a shortcut that creates the Fargate service, a load balancer, HTTPS and autoscaling in one command. This was the earlier plan. Not chosen. |
| **ECR** | AWS's storage for Docker images, needed by ECS. Not needed here. |
| **RDS** | A Postgres database that AWS runs for you (backups, patches). About $14 a month [3rd]. Not chosen: Postgres in a container is enough for a demo. |
| **Neon** | A hosted Postgres outside AWS with a free tier. An alternative to the Postgres container if you want no database to look after [unverified: free-tier limits and pgvector]. |

## 3. Cost (us-east-1, monthly)

| Item | About | Basis |
|---|---|---|
| EC2 `t4g.medium` (2 vCPU ARM, 4 GB RAM), always on | $24.5 | $0.0336/h [3rd, one figure from a 2021 page] |
| EBS 30 GB gp3 | $2.4 | $0.08/GB [unverified, from memory] |
| Elastic IP (public IPv4) | $3.65 | AWS |
| S3 (a few PDFs), Route 53 only if you move DNS there | under $1 | estimate |
| **Total** | **about $31 a month, about $1 a day** | |

With **$130 of credit** that is roughly 4 months always-on; deployed from 2026-12-20 for one or two weeks it costs about $15 to $30. A `t4g.small` (2 GB RAM) would be about $18 a month but may be too small for Postgres plus three Node apps plus PDF parsing: measure first (`docker stats` locally) before choosing. Mumbai (`ap-south-1`) is listed as cheaper on third-party sites, which I could not confirm; us-east-1 is the default here.

Stopping the server stops the compute charge, but the disk and the Elastic IP keep billing until you delete them. To end all cost: terminate the instance, release the Elastic IP, delete the volume and the bucket. Then check Billing the next day.

Not verified: that EC2 is allowed on your account plan (Free or Paid). Check Billing > Account plan and Credits before the day. On the Free plan the account closes after 6 months or when credits run out [AWS].

## 4. The day (about half a day, in this order, each step has a check)

The detailed version of these steps, with every console screen and CLI command, is `docs/aws-beginner-guide.md`; the list below is the outline.

1. **Account safety (once).** MFA on the root user, a Budgets alert at a low amount, work as an IAM or SSO user, not root. *Check:* a test budget email arrives.
2. **S3 bucket.** Private, Block Public Access on, default encryption on. *Check:* the bucket page shows "Bucket and objects not public".
3. **IAM role for the server.** Allow only read, write and delete on this one bucket. *Check:* the policy names exactly one bucket.
4. **Launch EC2.** `t4g.medium`, Ubuntu or Amazon Linux (ARM64), 30 GB disk, the role above, a security group with 80/443 open to all and SSH only from your IP. Attach an Elastic IP. *Check:* you can SSH in.
5. **Install Docker and Compose on the server.** *Check:* `docker run hello-world`.
6. **DNS.** Point a subdomain of your domain (an A record) at the Elastic IP. Your domain is already used for SES: add a new record, do not touch the SES records. *Check:* `dig` shows the Elastic IP.
7. **Put the app on the server.** `git clone` the repo, create a `.env` by hand on the server (`chmod 600`, never in Git): `DATABASE_URL`, `JWT_SECRET`, `INVITE_CODE`, `AGENTS_API_KEY`, `GEMINI_API_KEY`, `LLM_*`, `S3_BUCKET`, `S3_REGION` (no S3 keys, no `S3_ENDPOINT`). *Check:* `ls -l .env` shows owner-only.
8. **Start it.** `docker compose up -d --build` (builds ARM images on the server), then the migration command from section 2, then seed the first admin the same way. *Check:* `docker compose ps` shows everything healthy; Caddy gets its certificate.
9. **Prove it.** Open the site over HTTPS; run the browser smoke test against it (`WEB_URL=https://<your-subdomain> npm run e2e -w @lease-os/web`, 31 checks); try reading user B's document as user A (must fail); confirm the S3 bucket is not public; confirm sign-up needs the invite code. *Check:* 31 of 31.
10. **Back up once.** `pg_dump` into the S3 bucket (a nightly cron line), and an EBS snapshot before the interview. *Check:* the dump file is in S3 and restores into a scratch database.

What I will write when you say go (not before): `Dockerfile`s for api and web, a production `docker-compose` file with Caddy, a `Caddyfile`, a deploy script, and the "AWS" version of the deploy guide. Work done in code; you do the account and console steps.

## 5. Decisions for around 2026-12-20

| # | Decision | Notes |
|---|---|---|
| 1 | **LLM after Mercury** (decide ~2026-12-20/21) | The interview is on or before 2026-12-20, so Mercury is enough for it. Mercury shuts down **2026-12-28**; after that every check fails until a replacement is set (only `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` change, then rerun the evals). |
| 2 | Server size | `t4g.small` or `t4g.medium`, after `docker stats` |
| 3 | Subdomain name and where DNS lives | Route 53 or your current DNS |
| 4 | Database | **Neon** (decided); container is the fallback |
| 5 | Region | us-east-1 default |
| 6 | CI/CD | Written (`ci.yml`, `deploy.yml`), manual trigger first; see the guide, part 7 |
| 7 | R4 rule wording | Does "one month's notice" meet the 30-day rule? Eval V09 fails on it in 2 of 2 runs |

## 6. Risks and honest limits

- **One server is one point of failure.** If it dies, the site is down until you fix it; Docker `restart: unless-stopped` covers reboots only. Fine for a demo, not for customers.
- **You patch it yourself** (OS updates, Docker). For a one- or two-week demo this is small.
- **Backups are manual** (step 10). Without them, deleting the disk deletes the data.
- **Anyone with the invite code can spend your LLM quota.** M6 (daily quota, login rate limit) is not built; keep the code private.
- **Gemini free tier rate limit** (HTTP 429) broke an eval run on 2026-12-01; many uploads at once could hit it.
- **Admins can read every user's lease**; known gap.
- The earlier Fargate/ALB/RDS plan is kept in Git history (commit `da8bfe9`) if you ever want a production-style setup.

## 7. Sources

- AWS Free Tier plans: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.md
- Public IPv4 price: https://aws.amazon.com/vpc/pricing/
- ALB price: https://aws.amazon.com/elasticloadbalancing/pricing/
- ECS Express Mode: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-overview.html
- EC2 price (check before relying on any number here): https://aws.amazon.com/ec2/pricing/on-demand/
