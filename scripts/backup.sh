#!/usr/bin/env bash
# Create a compressed PostgreSQL custom-format backup from the Compose stack.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="${BACKUP_DIR}/supplysphere-${STAMP}.dump"

mkdir -p "$BACKUP_DIR"

echo "Backing up supplysphere to ${FILE}"
docker compose exec -T postgres \
  pg_dump -U supplysphere -d supplysphere --format=custom --no-owner --no-privileges \
  > "$FILE"

if [ ! -s "$FILE" ]; then
  echo "Backup file is empty; aborting" >&2
  rm -f "$FILE"
  exit 1
fi

echo "Backup complete: $(du -h "$FILE" | cut -f1)"
find "$BACKUP_DIR" -name 'supplysphere-*.dump' -type f -mtime +"$RETENTION_DAYS" -print -delete
