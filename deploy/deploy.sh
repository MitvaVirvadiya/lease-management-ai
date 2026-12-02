#!/usr/bin/env bash
# Runs ON THE SERVER (by hand over SSH/Session Manager, or by the GitHub Action through AWS SSM).
# 1) update the compose files from Git  2) write .env from Parameter Store  3) pull images
# 4) run database migrations (one-off)   5) start / restart only what changed.
set -euo pipefail
cd "$(dirname "$0")"

REGION="${AWS_REGION:-us-east-1}"
PREFIX="${PARAM_PREFIX:-/lease-os/prod}"
COMPOSE=(docker compose -f docker-compose.prod.yml)

git -C .. pull --ff-only

# Parameter Store -> .env (the file is only readable by its owner; SecureString values are decrypted here, on the server)
umask 077
aws ssm get-parameters-by-path --path "$PREFIX" --with-decryption --region "$REGION" \
  --query 'Parameters[].[Name,Value]' --output text |
  while IFS=$'\t' read -r name value; do printf '%s=%s\n' "${name##*/}" "$value"; done > .env.new
[ -s .env.new ] || { echo "no parameters found under $PREFIX: refusing to continue"; rm -f .env.new; exit 1; }
mv .env.new .env

"${COMPOSE[@]}" pull
"${COMPOSE[@]}" run --rm --no-deps api npm run db:migrate   # safe to repeat: already-applied migrations are skipped
"${COMPOSE[@]}" up -d --remove-orphans                      # containers whose image or environment changed are recreated
"${COMPOSE[@]}" ps
