#!/usr/bin/env bash
# DESTRUCTIVE: restore a custom-format dump into the Compose PostgreSQL service.
# Stop API and worker traffic first, or run during a maintenance window.
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: $0 backups/supplysphere-YYYYMMDDTHHMMSSZ.dump" >&2
  exit 1
fi

FILE="$1"
if [ ! -s "$FILE" ]; then
  echo "Backup file not found or empty: $FILE" >&2
  exit 1
fi

echo "Stopping API and worker to prevent writes..."
docker compose stop api worker

echo "Restoring $FILE ..."
docker compose exec -T postgres \
  pg_restore -U supplysphere -d supplysphere --clean --if-exists --no-owner --no-privileges \
  < "$FILE"

echo "Running migrations to confirm schema version..."
docker compose run --rm --no-deps api sh -c 'node apps/api/dist/scripts/migrate.js'

echo "Starting services..."
docker compose start api worker

echo "Restore complete. Verify /ready and stock totals before reopening traffic."
