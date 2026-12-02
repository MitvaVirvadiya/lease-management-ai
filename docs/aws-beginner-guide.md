# Deploying the compliance app on AWS: a beginner's guide (console and CLI)

Written 2026-12-02 for the owner, who knows EC2, S3, SES and SNS but has not run containers, CI or deploys before. Companion to `docs/aws-deploy-plan.md` (the plan and cost). **Read part 1 first; it is the part that makes the rest make sense.**

**Honesty box.** I (Claude) have run the Docker images, `docker compose`, the migrations, the seed scripts and the browser test **on a laptop**. I have **not** run any AWS console step, any AWS CLI command below, or the two GitHub workflows (`ci.yml`, `deploy.yml`) against a real account. Console button names and CLI flags are from my knowledge of AWS and can differ slightly; AWS changes its console often. Each CLI command that creates something is shown with `--dry-run` first where AWS supports it: **do the dry run**, it checks permissions and syntax without creating anything. When something does not match, stop and tell me; do not improvise with keys or permissions.

This repo is public. Never put account IDs, keys, passwords, your domain or your email into a file in it.

---

## 1. The ideas (no AWS yet)

### 1.1 Docker: image, container, Dockerfile
- A **Dockerfile** is a recipe: "start from Node 22, copy the code, install packages, build, run this command".
- An **image** is what you get after following the recipe: a frozen, read-only package with the operating-system files, Node, your code and the packages. It does not run by itself. Think "installer".
- A **container** is a running copy of an image. Start the same image ten times and you get ten containers. Think "the app, running".
- Why bother: the same image runs the same way on your Mac, in CI and on the server. "It works on my machine" mostly goes away. Your Mac is ARM (Apple chip) and the server we use (`t4g`) is ARM too, so the images we build here also run there.
- Our three recipes: `apps/web/Dockerfile`, `apps/api/Dockerfile`, `apps/agents/Dockerfile`. Each has two stages: a **build** stage (has compilers, produces the output) and a **runtime** stage (only what is needed to run). Only the runtime stage becomes the image. That keeps images smaller.
- A **registry** is a shop for images. You **push** an image there and a server **pulls** it. Docker Hub is one; AWS has **ECR**; GitHub has **ghcr.io**. We use ghcr.io because it is free, needs no AWS setup, and the images contain no secrets (secrets arrive as environment variables when the container starts). **Check once:** the images must be allowed to be pulled without login, so after the first push set each package to Public (GitHub profile > Packages > the package > Package settings > Change visibility).
- **Docker Compose** is a file (`deploy/docker-compose.prod.yml`) that says "run these five containers together, on one private network, with these settings". `docker compose up -d` starts them; only Caddy publishes ports to the outside.

### 1.2 Environment variables and secrets
A program reads settings (database address, API keys) from **environment variables**, so the image itself stays secret-free. On the server a file `deploy/.env` holds them; Compose passes them into the containers. That file is **written by `deploy.sh` from AWS Parameter Store** (part 6) and is never in Git.

### 1.3 CI and CD
- **CI (Continuous Integration):** every time code is pushed or a pull request is opened, a fresh machine installs the project and runs the checks (types, tests, build). Red = do not merge. Our file: `.github/workflows/ci.yml`. It runs the API tests (including the "user A cannot read user B's lease" tests and the daily-cap test), the web tests and the production web build.
- **CD (Continuous Delivery/Deployment):** after the checks, put the new version live automatically. Our file: `.github/workflows/deploy.yml`.
- **GitHub Actions** is the GitHub feature that runs these files. A **workflow** is a YAML file in `.github/workflows/`. It has **jobs**; a job has **steps**; each step runs a command or a ready-made **action** (a reusable step such as `actions/checkout`).
- **How the deploy job proves who it is to AWS: OIDC.** Old way: create an AWS access key and paste it into GitHub (a long-lived secret that can leak). New way: you tell AWS "trust tokens signed by GitHub, but only for the repository X on branch Y", and the workflow trades a short-lived GitHub token for a short-lived AWS role. **No AWS key is stored anywhere.**
- **How the deploy job reaches the server: SSM Run Command.** No SSH, no open port 22. The server has the AWS "SSM agent"; the workflow asks AWS Systems Manager to run `deploy.sh` on that instance. The instance needs the IAM role `AmazonSSMManagedInstanceCore` (part 3).

### 1.4 What happens when you push (the whole picture)
```
you push code to main
  -> GitHub starts ci.yml            (types, tests, build: red or green)
  -> GitHub starts deploy.yml        (only once you switch it on; see part 7)
       job "images": builds web, api, agents for ARM, pushes them to ghcr.io (tags: latest and the commit id)
       job "deploy": gets a short-lived AWS role (OIDC) -> SSM tells the server: run deploy.sh
  -> on the server, deploy.sh:       git pull  ->  write .env from Parameter Store  ->  docker compose pull
                                     ->  run database migrations (one-off)  ->  docker compose up -d
                                         (containers whose image or settings changed are recreated; the others are left alone)
  -> Caddy keeps serving; users see the new version after a few seconds
```

### 1.5 The words from before, once more
- **Caddy:** a small web server in a container. Browsers want HTTPS. Our Next.js server only speaks plain HTTP on port 3015. Something must listen on port 443, hold a certificate and renew it every ~60 days. Caddy does it by itself (free certificates from Let's Encrypt) in about five lines of config, **and** it is the only container with open ports, so the API, agents and database cannot be reached from the internet. Alternatives and why not: AWS load balancer + certificate (about $25 a month); Cloudflare "Flexible" HTTPS (the last hop from Cloudflare to your server is unencrypted: not recommended); **Cloudflare Tunnel** (a small `cloudflared` container dials out to Cloudflare, so you open no ports at all and need no Caddy; valid and arguably neater, but it is one more product to learn; keep it as a later option).
- **ALB, Fargate, Express Mode, RDS, ECR:** explained in `docs/aws-deploy-plan.md`, section 2. We use none of them.
- **Migration:** a script that changes the database tables to the shape this version of the code expects. `deploy.sh` runs `npm run db:migrate` before starting the new containers; already-applied migrations are skipped, so repeating it is safe.

---

## 2. Before you start (30 minutes, no cost)

| Thing | Do this |
|---|---|
| AWS account | Sign in at the console. Billing > "Account plan" and "Credits": write down the plan (Free or Paid), the credit left and its expiry. **If the plan is Free, remember it closes the account after 6 months or when credits run out.** |
| MFA | IAM > your user (or root) > "Security credentials" > assign an authenticator app. Do it before anything else. |
| Budget alert | Billing > Budgets > Create budget > "Zero spend" or "Monthly cost budget" at $10, with your email. CLI: `aws budgets create-budget ...` (easier in the console the first time). |
| Region | Top right of the console. This guide uses **us-east-1 (N. Virginia)**; every resource must be created in the same region. |
| Admin identity for yourself | Console: IAM > Users > Create user `you-admin` > "Provide user access to the AWS Management Console" > attach policy `AdministratorAccess` > enable MFA. Do not use the root user for daily work. |
| CLI sign-in | `aws --version` (2.43 is installed). Then `aws login` (opens the browser; short-lived credentials, nothing to paste). Check: `aws sts get-caller-identity` prints your account and user. **Never paste access keys into chat or a file.** |
| Cloudflare | Your domain is already there. We add one record in part 5. |
| Neon | Create a free account at neon.com (part 4). |
| GitHub | Settings > Developer settings is not needed. You will add four "variables" in part 7. |

Useful CLI habit: `aws <service> <command> help` shows every option. `--dry-run` (EC2 only) checks without creating. `--query` filters the JSON, `--output text|table|json` changes the format.

---

## 3. Build the AWS pieces (each step: GUI first, then CLI)

Pick a name once and reuse it. Below, `NAME=lease-os` and the bucket name must be globally unique, for example `lease-os-pdfs-<something-random>`.

### 3.1 The S3 bucket for the lease PDFs
**GUI:** S3 > Create bucket > name, Region us-east-1 > "Block all public access" ticked (default) > Bucket Versioning off > Default encryption "SSE-S3" (default) > Create. **Check:** the bucket row says "Bucket and objects not public".
**CLI:**
```bash
aws s3api create-bucket --bucket YOUR-BUCKET-NAME --region us-east-1        # us-east-1 needs no LocationConstraint
aws s3api put-public-access-block --bucket YOUR-BUCKET-NAME \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api get-public-access-block --bucket YOUR-BUCKET-NAME                 # all four should say true
```

### 3.2 The role the server will use (this replaces access keys)
**What it is:** an IAM *role* is a set of permissions that a machine (not a person) can wear. Our server wears one that allows: (a) read/write/delete in this one bucket under `leases/`, (b) read the parameters under `/lease-os/prod`, (c) be managed by Systems Manager.
**GUI:** IAM > Roles > Create role > Trusted entity "AWS service" > Use case "EC2" > Next > attach `AmazonSSMManagedInstanceCore` > Next > name `lease-os-ec2` > Create. Then open the role > Add permissions > Create inline policy > JSON tab > paste the policy below (replace the three placeholders) > name `lease-os-app`.
**CLI:**
```bash
cat > trust.json <<'EOF'
{ "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Principal": { "Service": "ec2.amazonaws.com" }, "Action": "sts:AssumeRole" }] }
EOF
cat > app-policy.json <<'EOF'
{ "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/leases/*" },
    { "Effect": "Allow", "Action": ["ssm:GetParametersByPath", "ssm:GetParameters", "ssm:GetParameter"],
      "Resource": "arn:aws:ssm:us-east-1:YOUR-ACCOUNT-ID:parameter/lease-os/prod*" }
  ] }
EOF
aws iam create-role --role-name lease-os-ec2 --assume-role-policy-document file://trust.json
aws iam attach-role-policy --role-name lease-os-ec2 --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws iam put-role-policy --role-name lease-os-ec2 --policy-name lease-os-app --policy-document file://app-policy.json
aws iam create-instance-profile --instance-profile-name lease-os-ec2      # the GUI makes this for you; the CLI does not
aws iam add-role-to-instance-profile --instance-profile-name lease-os-ec2 --role-name lease-os-ec2
```
(Your account ID: `aws sts get-caller-identity --query Account --output text`.) If decrypting a parameter later fails with AccessDenied on KMS, add `kms:Decrypt` to the policy; for the default key it is normally not needed [unverified].
Does the app need `s3:ListBucket`? The code only puts, gets and deletes objects by key [repo]; if a download says AccessDenied, add `s3:ListBucket` on the bucket.

### 3.3 The firewall (security group)
**GUI:** EC2 > Security Groups > Create > name `lease-os` > VPC: the default one > Inbound rules: HTTP 80 from Anywhere-IPv4, HTTPS 443 from Anywhere-IPv4 (**no SSH rule**) > Outbound: leave "all" > Create.
**CLI:**
```bash
VPC=$(aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)
SG=$(aws ec2 create-security-group --group-name lease-os --description "lease-os web" --vpc-id "$VPC" --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port 80  --cidr 0.0.0.0/0
aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port 443 --cidr 0.0.0.0/0
```

### 3.4 The server (EC2)
The setup script that runs once at first boot (the "user data"): installs Docker, Compose, git and the AWS CLI on Ubuntu 24.04 ARM.
```bash
cat > user-data.sh <<'EOF'
#!/bin/bash
set -eux
apt-get update
apt-get install -y docker.io docker-compose-v2 git unzip
systemctl enable --now docker
usermod -aG docker ubuntu
snap install aws-cli --classic
mkdir -p /opt/lease-os && chown ubuntu:ubuntu /opt/lease-os
EOF
```
**GUI:** EC2 > Launch instance > Name `lease-os` > Application image: **Ubuntu Server 24.04 LTS**, architecture **64-bit (Arm)** > Instance type **t4g.medium** (4 GB RAM; if you want to save money try `t4g.small` after measuring) > Key pair: **Proceed without a key pair** (we use Session Manager) > Network settings: select existing security group `lease-os`, "Auto-assign public IP" Enable > Storage: 30 GiB gp3 > Advanced details: IAM instance profile `lease-os-ec2`, Metadata version "V2 only (token required)", **Metadata response hop limit 2** (important: with the default 1, containers cannot fetch the role's credentials and every S3 call fails; the host can, the containers one network hop further cannot), paste `user-data.sh` into User data > Launch. **Check:** after ~2 minutes the instance shows "2/2 checks passed", and Systems Manager > Fleet Manager lists it as a managed node (this can take a few minutes).
**CLI:**
```bash
AMI=$(aws ssm get-parameters --names /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id \
      --query 'Parameters[0].Value' --output text)             # the current official image id [name from memory: verify]
aws ec2 run-instances --dry-run --image-id "$AMI" --instance-type t4g.medium \
  --iam-instance-profile Name=lease-os-ec2 --security-group-ids "$SG" \
  --block-device-mappings 'DeviceName=/dev/sda1,Ebs={VolumeSize=30,VolumeType=gp3}' \
  --metadata-options HttpTokens=required,HttpPutResponseHopLimit=2 --user-data file://user-data.sh \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=lease-os}]'
# "DryRunOperation ... would have succeeded" = good. Run it again WITHOUT --dry-run to really create it, then:
aws ec2 describe-instances --filters Name=tag:Name,Values=lease-os --query 'Reservations[].Instances[].[InstanceId,State.Name,PublicIpAddress]' --output table
```

### 3.5 A fixed public address (Elastic IP)
Without it the server's public address changes whenever it is stopped and started, and your DNS record would point at nothing. (It costs $0.005 per hour for any public IPv4, in use or not [AWS].)
**GUI:** EC2 > Elastic IPs > Allocate > Allocate; then Actions > Associate > Instance `lease-os` > Associate.
**CLI:**
```bash
ALLOC=$(aws ec2 allocate-address --domain vpc --query AllocationId --output text)
aws ec2 associate-address --instance-id i-XXXXXXXX --allocation-id "$ALLOC"
```

### 3.6 Open a shell on the server (no SSH)
**GUI:** EC2 > select the instance > Connect > **Session Manager** > Connect. You get a terminal in the browser. Run `sudo -iu ubuntu`.
**CLI:** `brew install --cask session-manager-plugin` (once), then `aws ssm start-session --target i-XXXXXXXX`.
**Check:** `docker --version`, `docker compose version`, `aws --version` all print a version (if not, the first-boot script is still running: wait and look at `/var/log/cloud-init-output.log`).

---

## 4. The database: Neon (free Postgres with pgvector)
Neon supports the `pgvector` extension on every plan including free [Neon docs]. Free plan limits at the time of writing: 1 GB storage per project, 100 compute-hours a month, and the database **suspends after 5 minutes without use**, so the first request after a quiet period is slower while it wakes up (a second or so; not measured by me). Lease text chunks and embeddings are stored at Neon, outside your AWS account; fine for the synthetic demo leases, think twice for real tenant data.
**GUI:** neon.com > sign up > Create project > Postgres **17** > Cloud **AWS** > Region **US East (N. Virginia)** (same area as the server) > Create. On the project page click **Connect**, turn **"Connection pooling" OFF** and copy the connection string (the host does **not** contain `-pooler`). Reason: the API uses a Postgres advisory lock in the rulebook guard, and a pooled (PgBouncer) connection can break that [my knowledge; not tested here]. Keep the string private: it contains the password.
You do not create tables by hand: `deploy.sh` runs the API migrations, and the agents service creates its own `rag` schema and runs `create extension if not exists vector` when it starts. Neon's default role is allowed to create that extension [unverified].
**Alternative (no Neon):** run Postgres in a container on the same server: `docker compose --profile localdb up -d db` and use `DATABASE_URL=postgresql://postgres:postgres@db:5432/lease_os`. Then you must back it up yourself (`docker compose exec db pg_dump ... | aws s3 cp - s3://BUCKET/backups/...`). Neon removes that chore.

---

## 5. The domain on Cloudflare
**GUI:** Cloudflare dashboard > your domain > DNS > Records > Add record: Type **A**, Name `lease` (so `lease.yourdomain`), IPv4 address = the Elastic IP, Proxy status **DNS only** (grey cloud), TTL Auto > Save. Do not touch the records SES uses.
**Check from your Mac:** `dig +short lease.yourdomain` prints the Elastic IP.
**Why grey cloud first:** Caddy gets its certificate by letting Let's Encrypt visit your server directly on port 80. Once the site works over HTTPS you may turn the cloud **orange** (Cloudflare in front: hides the server IP, adds protection) and set SSL/TLS > Overview > **Full (strict)**. Do not use "Flexible". If something breaks after turning it orange, turn it grey again.
Cloudflare also has a CLI/API (`wrangler`, API tokens) but the dashboard is the right tool for one record.

---

## 6. Secrets and settings (Parameter Store): add, change, and restart
**Where each kind of value lives:**
| What | Where | Why |
|---|---|---|
| Passwords, API keys, JWT secret | AWS Systems Manager **Parameter Store**, type **SecureString** (free for standard parameters [AWS]) | encrypted at rest, access controlled by IAM, no file to lose |
| Non-secret settings (domain, bucket, model name) | Parameter Store, type String | one place for everything |
| The `.env` file on the server | written by `deploy.sh` from Parameter Store, permission 600 | Compose reads it; never edit it by hand: the next deploy overwrites it |
| GitHub | only **variables** (role ARN, region, instance id), no secrets at all | OIDC and SSM mean GitHub needs no AWS key |

Parameter names are `/lease-os/prod/<NAME>` and the last part is the variable name. List of names: `deploy/.env.example`. Needed for the first deploy: `SITE_ADDRESS`, `DATABASE_URL`, `AGENTS_API_KEY`, `JWT_SECRET`, `INVITE_CODE` (leave empty or do not create it: sign-up stays closed), `WEB_ORIGIN`, `S3_BUCKET`, `S3_REGION`, `DAILY_UPLOAD_CAP` (5), `GEMINI_API_KEY`, `GEMINI_EMBED_MODEL`, `EMBED_DIMENSIONS`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`. **Do not** create `S3_ENDPOINT`, `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY`: on the server the role provides access.
**Add (GUI):** Systems Manager > Parameter Store > Create parameter > Name `/lease-os/prod/JWT_SECRET` > Tier Standard > Type **SecureString** > KMS key "alias/aws/ssm" (default) > Value > Create.
**Add (CLI):**
```bash
aws ssm put-parameter --name /lease-os/prod/JWT_SECRET --type SecureString --value "$(openssl rand -base64 48)"
aws ssm put-parameter --name /lease-os/prod/AGENTS_API_KEY --type SecureString --value "$(openssl rand -base64 32)"
aws ssm put-parameter --name /lease-os/prod/SITE_ADDRESS --type String --value lease.yourdomain
read -s -p "Gemini key: " K; echo; aws ssm put-parameter --name /lease-os/prod/GEMINI_API_KEY --type SecureString --value "$K"; unset K   # read -s keeps it out of your shell history
```
**Change a value:** console: open the parameter > Edit; CLI: the same `put-parameter` with `--overwrite`. **List without showing secrets:** `aws ssm describe-parameters --parameter-filters Key=Path,Values=/lease-os/prod`. Show one: `aws ssm get-parameter --name /lease-os/prod/LLM_MODEL --with-decryption --query Parameter.Value --output text`.
**Restart after a change.** A change in Parameter Store does nothing by itself. To apply it, run the deploy script, which rewrites `.env` and recreates only the containers whose settings changed:
- from the GitHub Actions tab: run the **deploy** workflow, or
- from your terminal, without touching GitHub:
```bash
aws ssm send-command --instance-ids i-XXXXXXXX --document-name AWS-RunShellScript \
  --parameters 'commands=["cd /opt/lease-os/deploy && sudo -u ubuntu ./deploy.sh"]' --query Command.CommandId --output text
aws ssm get-command-invocation --command-id <that id> --instance-id i-XXXXXXXX --query '[Status,StandardOutputContent]' --output text
```
Fully automatic restart on a parameter change is possible (an EventBridge rule that fires on Parameter Store changes and runs the same SSM command); I did **not** build it: for a demo, one command or one button is simpler to understand.
**Rotating `JWT_SECRET`** logs everyone out (tokens signed with the old one stop working): expected.

---

## 7. GitHub: make a push deploy
1. **AWS side, once (OIDC):**
   - Console: IAM > Identity providers > Add provider > OpenID Connect > URL `https://token.actions.githubusercontent.com` > Audience `sts.amazonaws.com`.
   - CLI: `aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com` (older CLI versions also asked for `--thumbprint-list`; if it complains, check `aws iam create-open-id-connect-provider help`).
   - Role for GitHub (trust only this repo and branch):
```bash
cat > gh-trust.json <<'EOF'
{ "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::YOUR-ACCOUNT-ID:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                        "token.actions.githubusercontent.com:sub": "repo:MitvaVirvadiya@115395431/lease-management-ai@1336098507:ref:refs/heads/main" } } }] }
EOF
cat > gh-policy.json <<'EOF'
{ "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ssm:SendCommand",
      "Resource": ["arn:aws:ec2:us-east-1:YOUR-ACCOUNT-ID:instance/i-XXXXXXXX", "arn:aws:ssm:us-east-1::document/AWS-RunShellScript"] },
    { "Effect": "Allow", "Action": ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations"], "Resource": "*" } ] }
EOF
aws iam create-role --role-name lease-os-github --assume-role-policy-document file://gh-trust.json
aws iam put-role-policy --role-name lease-os-github --policy-name deploy --policy-document file://gh-policy.json
```
   - **The `sub` line must match GitHub's token exactly.** Newer repositories use an *immutable subject claim*: GitHub puts the numeric owner and repository IDs into the name (`repo:OWNER@OWNERID/REPO@REPOID:ref:refs/heads/BRANCH`), so the plain `repo:OWNER/REPO:...` form is refused with "Not authorized to perform sts:AssumeRoleWithWebIdentity". Find your value with `gh api repos/OWNER/REPO/actions/oidc/customization/sub` (the `sub_claim_prefix` field), then add `:ref:refs/heads/main`. The line above is the value for this repository (found when the first deploy was refused; AWS CloudTrail shows the rejected subject under the event `AssumeRoleWithWebIdentity`, field `userName`).
   - **Which branch deploys is your decision.** The trust line above only lets the `main` branch of the repo assume the role. Today the compliance work lives on `claude/agents-app`, and `main` of the lease repo does not have it. Either merge it into `main` first (your call; rules for this repo say never push to `main` without being asked), or change `refs/heads/main` to `refs/heads/claude/agents-app` while testing, then back.
2. **GitHub side:** repo > Settings > Secrets and variables > Actions > **Variables** > New repository variable (these are not secret): `AWS_ROLE_ARN` (the ARN of `lease-os-github`), `AWS_REGION` (`us-east-1`), `EC2_INSTANCE_ID` (`i-...`). **Create these three now. Do NOT create `DEPLOY_ENABLED` yet:** it is the on/off switch of the deploy job (the job runs only when the variable exists and equals `true`; without it the job is shown as skipped, not failed). You add it in step 5b below, after the server has had its first manual deploy. Settings > Actions > General > Workflow permissions: leave "Read repository contents" (the workflow asks for the extra permissions it needs).
3. **First run, by hand:** Actions tab > deploy > Run workflow. The `images` job builds three ARM images and pushes them to ghcr.io (first run: 10 to 20 minutes; later runs are faster thanks to the build cache). Make the three packages **public** (see 1.1). If the `ubuntu-24.04-arm` runner is not offered for your account, change the `runs-on` line to `ubuntu-latest` and add the QEMU step: slower, same result.
4. **First time on the server** (Session Manager, then `sudo -iu ubuntu`):
```bash
git clone https://github.com/MitvaVirvadiya/lease-management-ai.git /opt/lease-os      # public repo: no password
cd /opt/lease-os && git checkout claude/agents-app                                      # or main, once merged
cd deploy && ./deploy.sh                                                                # writes .env from Parameter Store, pulls, migrates, starts
docker compose -f docker-compose.prod.yml ps                                            # all "running"/"healthy"
```
   Caddy fetches the certificate on the first request to your domain. If the site does not load, `docker compose -f docker-compose.prod.yml logs caddy`.
5. **Accounts** (no public sign-up; run once; the passwords are only in your command, not in any file):
```bash
cd /opt/lease-os/deploy
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='...at least 10 chars...' \
  docker compose -f docker-compose.prod.yml run --rm --no-deps -e ADMIN_EMAIL -e ADMIN_PASSWORD api npm run db:seed-admin
SEED_USERS_JSON='[{"email":"user1@example.com","password":"..."},{"email":"user2@example.com","password":"..."}]' \
  docker compose -f docker-compose.prod.yml run --rm --no-deps -e SEED_USERS_JSON api npm run db:seed-users
```
   These are **not** run on every deploy on purpose: re-running resets those passwords.
5b. **Switch the deploy job on (only after steps 3, 4 and 5 worked: images built and public, the site loads from a manual `./deploy.sh`, accounts created).** Repo > Settings > Secrets and variables > Actions > Variables > New repository variable: name `DEPLOY_ENABLED`, value `true` (lowercase, a Variable, not a Secret). Then run the **deploy** workflow again from the Actions tab (Branch: `main`): the `deploy` job should now run and finish green. If you switch it on earlier, the job fails because the repo is not on the server yet. To turn it off again, set the value to `false` or delete the variable.
6. **Deploy on every push (already written in `deploy.yml`; it becomes active when this file is on `main`).** What it does: every push to `main` runs, in this order and each step only if the one before passed: **ci** (API, web and agents tests, types, production web build) -> **images** (three ARM images pushed to ghcr.io with the commit id as tag, and `latest` moved) -> **deploy** (GitHub assumes the AWS role and runs `deploy.sh` on the server through SSM). If any test fails, nothing after it runs, so a broken push cannot reach the server. Details you should know:
   - Pushes that only change files under `docs/` or `*.md` do not trigger it (no point rebuilding for a text change).
   - The deploy job runs only on `main` and only while the variable `DEPLOY_ENABLED` is `true`. From any other branch (Actions > deploy > Run workflow > pick the branch) you get the tests and the images, tagged with the commit id but **never** `latest`, and no deploy: a safe way to try a change. To stop all automatic deploys, set `DEPLOY_ENABLED` to `false`.
   - Two pushes in quick succession: the second waits for the first to finish (it is queued, not cancelled).
   - `ci.yml` no longer starts by itself on a push to `main` (it runs inside deploy.yml); it still runs on every pull request.
   - A failed deploy leaves the old containers running (compose only replaces a container after its new image is pulled). Roll back with step 7.
   - Not covered by the gate: the browser smoke test (`npm run e2e -w @lease-os/web`) and the paid evals; run those by hand before important releases.
7. **Roll back:** `deploy.sh` always starts what is tagged `latest`. To go back to an older build, on the server: `cd /opt/lease-os/deploy && TAG=<commit-sha> docker compose -f docker-compose.prod.yml up -d` (the images are tagged with every commit id). Database migrations do not roll back; we have none that destroy data so far.

**Daily cap:** `DAILY_UPLOAD_CAP=5` means at most 5 new lease uploads per day for everybody together (UTC day). Uploading a file you already have does not count and costs nothing. The 6th upload gets an HTTP 429 with an explanation. Re-running a check on an existing document is not capped (known gap). A user who burns the 5 locks everyone else out for the day: fine for a demo, change it if you hand out more accounts.

---

## 8. Look after it
- **Is it up?** `curl -s -o /dev/null -w "%{http_code}\n" https://lease.yourdomain/login` should print 200. On the server: `docker compose -f docker-compose.prod.yml ps`, `... logs --tail 100 api`.
- **Memory:** `docker stats --no-stream`. If the total is near 4 GB, the server is too small.
- **Stop to save money:** stopping the instance (EC2 > Instance state > Stop) stops the compute charge but the disk and the Elastic IP keep billing.
- **Delete everything (the next day check Billing):**
```bash
aws ec2 terminate-instances --instance-ids i-XXXXXXXX
aws ec2 release-address --allocation-id eipalloc-XXXXXXXX          # after the instance is gone, or you keep paying
aws s3 rb s3://YOUR-BUCKET-NAME --force                            # deletes the PDFs
aws ssm delete-parameters --names $(aws ssm get-parameters-by-path --path /lease-os/prod --query 'Parameters[].Name' --output text)
aws ec2 delete-security-group --group-id sg-XXXXXXXX
# roles last: aws iam remove-role-from-instance-profile ..., delete-instance-profile, delete-role-policy, detach-role-policy, delete-role (each for lease-os-ec2 and lease-os-github)
```
  Neon: delete the project in its dashboard. Cloudflare: delete the record.

## 9. Cheat sheet
| I want to | Command |
|---|---|
| see who I am | `aws sts get-caller-identity` |
| list my instances | `aws ec2 describe-instances --query 'Reservations[].Instances[].[InstanceId,State.Name]' --output table` |
| open a shell on the server | `aws ssm start-session --target i-...` |
| read a setting | `aws ssm get-parameter --name /lease-os/prod/NAME --with-decryption --query Parameter.Value --output text` |
| change a setting | `aws ssm put-parameter --name /lease-os/prod/NAME --type SecureString --value ... --overwrite` |
| apply it | `aws ssm send-command ... deploy.sh` (part 6) or the "deploy" workflow button |
| see containers | `docker compose -f docker-compose.prod.yml ps` |
| see logs | `docker compose -f docker-compose.prod.yml logs --tail 100 -f api` |
| restart one service | `docker compose -f docker-compose.prod.yml restart api` |

## 10. Not verified (so you know where I might be wrong)
All AWS console labels and CLI commands above; that a hop limit of 2 is enough for the containers to get the instance role (the usual fix, not tested by me; test with `docker compose run --rm --no-deps api node -e "fetch('http://169.254.169.254/latest/api/token',{method:'PUT',headers:{'X-aws-ec2-metadata-token-ttl-seconds':'60'}}).then(r=>console.log(r.status))"` on the server: 200 is good); the Ubuntu AMI parameter name; whether `snap install aws-cli` and the SSM agent work on that AMI as I expect; OIDC provider creation without a thumbprint; whether EC2 is allowed on your account plan; the `ubuntu-24.04-arm` runner; both GitHub workflows; Neon's cold-start time, pooled-connection behaviour and extension permission; the Elastic IP, EC2 and EBS prices (third-party or from memory). What I **did** run: all three images, the production Compose stack with Caddy, migrations, both seed scripts, the daily cap tests, and the 31-check browser test against that stack on a laptop.
