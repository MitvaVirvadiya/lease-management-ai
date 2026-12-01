> **Superseded in part (2026-12-01):** the owner decided to deploy on **AWS**, not Google Cloud. This guide is the Cloud Run version and is kept as a reference. The image (`apps/agents/Dockerfile`) is cloud-agnostic; only the deploy layer below (Artifact Registry, Secret Manager, Workload Identity Federation, `deploy-cloudrun`) is GCP-specific. The AWS guide (ECR, Secrets Manager, a container service, a GitHub OIDC role) has NOT been written yet; it is milestone M5 in `docs/compliance-app-plan.md`. Verify the current AWS docs and pricing before writing it. Nothing is deployed.

# Deploying the agents service to Google Cloud Run

Cloud Run runs the container from `apps/agents/Dockerfile`. It scales to zero when idle, so a demo costs close to nothing.
The service needs a Postgres with **pgvector**. Cloud Run has no database, so use Neon (free, pgvector built in) or Cloud SQL.

## Settings the service reads (never baked into the image)

| name | where it comes from |
|---|---|
| `DATABASE_URL` | Secret Manager (the Neon connection string, `?sslmode=require`) |
| `GEMINI_API_KEY` | Secret Manager |
| `LLM_API_KEY` | Secret Manager |
| `AGENTS_API_KEY` | Secret Manager. Anything calling the service must send it as `x-api-key`. In production the service refuses to start without it. |
| `LLM_BASE_URL`, `LLM_MODEL`, `GEMINI_EMBED_MODEL`, `EMBED_DIMENSIONS` | plain env vars (see `.env.example`) |
| `PORT` | set by Cloud Run |

## One-time setup (about 20 minutes)

```bash
# 0. Choose names
PROJECT=your-gcp-project-id
REGION=asia-south1            # Mumbai
gcloud config set project $PROJECT

# 1. Turn on the services we use
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

# 2. A place for images
gcloud artifacts repositories create lease --repository-format=docker --location=$REGION

# 3. Secrets (paste each value when asked, nothing goes into shell history)
for s in DATABASE_URL GEMINI_API_KEY LLM_API_KEY AGENTS_API_KEY; do
  gcloud secrets create $s --replication-policy=automatic
  read -rsp "$s: " v && printf %s "$v" | gcloud secrets versions add $s --data-file=- && echo
done

# 4. Let the Cloud Run service account read the secrets
SA=$(gcloud projects describe $PROJECT --format='value(projectNumber)')-compute@developer.gserviceaccount.com
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor
```

## First deploy (by hand, from the repo root)

```bash
IMAGE=$REGION-docker.pkg.dev/$PROJECT/lease/agents:first
gcloud auth configure-docker $REGION-docker.pkg.dev
docker build -f apps/agents/Dockerfile -t $IMAGE . && docker push $IMAGE

gcloud run deploy lease-agents --image $IMAGE --region $REGION \
  --allow-unauthenticated \
  --min-instances 0 --max-instances 3 --memory 512Mi --cpu 1 --timeout 120 --concurrency 10 \
  --set-env-vars NODE_ENV=production,LLM_BASE_URL=https://api.inceptionlabs.ai/v1,LLM_MODEL=mercury-3,GEMINI_EMBED_MODEL=gemini-embedding-001,EMBED_DIMENSIONS=768 \
  --set-secrets DATABASE_URL=DATABASE_URL:latest,GEMINI_API_KEY=GEMINI_API_KEY:latest,LLM_API_KEY=LLM_API_KEY:latest,AGENTS_API_KEY=AGENTS_API_KEY:latest
```

Smoke test (use the URL the command prints):

```bash
URL=https://lease-agents-xxxx.a.run.app
curl $URL/health                                              # {"ok":true}
curl -s -o /dev/null -w "%{http_code}\n" -X POST $URL/documents   # 401: the key is enforced
curl -H "x-api-key: $KEY" -F "file=@lease.pdf;type=application/pdf" $URL/documents
curl -H "x-api-key: $KEY" -H "content-type: application/json" -X POST -d '{}' $URL/documents/<id>/check
```

## Automatic deploys from GitHub (optional)

`.github/workflows/agents.yml` already has a deploy job. It stays **skipped** until you add these repository variables
(Settings, Secrets and variables, Actions, Variables): `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_SERVICE_ACCOUNT`, `GCP_WORKLOAD_IDENTITY_PROVIDER`.
It authenticates with Workload Identity Federation, so no service-account key is ever stored in GitHub.
Setup guide: https://github.com/google-github-actions/auth#workload-identity-federation-through-a-service-account

## Decisions worth defending

- **Scale to zero, max 3 instances:** idle cost is about zero; the cap limits cost and LLM/embedding rate-limit pressure. Price: the first request after idle is slower (cold start).
- **`--allow-unauthenticated` plus our own API key:** simple for a demo. In production put the service behind IAM (`--no-allow-unauthenticated`) so only the REST API's service account can call it.
- **Migrations run at startup** (`create ... if not exists`, safe to repeat). For a team, make migration a separate release step so a slow or failing migration cannot block a new instance from starting.
- **A check has a 90 s budget** (under Cloud Run's 120 s limit). When it runs out, unfinished rules become `error` and in-flight LLM calls are aborted. If half or more of the rules fail with `error` (provider down), the API returns **503 + Retry-After** and saves nothing, so a human is never handed an empty analysis.
- **Check is synchronous (4 to 20 s).** Fine for a demo. At scale, return a job id and let the caller poll.
- **Secrets live in Secret Manager**, never in the image or in git.
- **The Mercury API shuts down on 2026-12-28.** To move providers, change `LLM_BASE_URL`, `LLM_MODEL` and the `LLM_API_KEY` secret, then redeploy. No code change.

## Optional: Langfuse tracing

Add `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` (Secret Manager, same as the other keys) and `LANGFUSE_BASE_URL` (plain env var) to `--set-secrets` / `--set-env-vars`. Without them tracing is off and nothing else changes. Only metadata is sent (rule ids, statuses, token counts, timings), never lease text. Each check flushes before it replies, because Cloud Run may freeze the instance after the response.
