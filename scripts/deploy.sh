#!/usr/bin/env bash
# Controlled deployment for a Linux host running Docker Compose.
# Invoked by the staging deployment job after manual environment approval.
set -euo pipefail

TARGET_SHA="${1:-main}"
APP_DIR="${APP_DIR:-/opt/supplysphere}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"

cd "$APP_DIR"

echo "Fetching release ${TARGET_SHA}..."
git fetch --all --tags --prune
git checkout --detach "$TARGET_SHA"

if [ ! -f .env ]; then
  echo "Missing ${APP_DIR}/.env. Provision secrets before deploying." >&2
  exit 1
fi

echo "Taking a pre-deploy backup..."
./scripts/backup.sh

echo "Building and starting the new revision..."
docker compose -f "$COMPOSE_FILE" build --pull
docker compose -f "$COMPOSE_FILE" up -d --remove-orphans

echo "Waiting for readiness..."
for attempt in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:8080/ready > /dev/null; then
    echo "Deployment healthy after ${attempt} checks"
    docker image prune -f > /dev/null
    exit 0
  fi
  sleep 5
done

echo "Deployment failed readiness. Recent logs:" >&2
docker compose -f "$COMPOSE_FILE" logs --no-color --tail=200 >&2
exit 1
