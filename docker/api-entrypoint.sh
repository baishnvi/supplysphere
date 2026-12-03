#!/bin/sh
set -eu

echo "Running database migrations..."
node apps/api/dist/scripts/migrate.js

if [ "${SEED_DEMO_DATA:-false}" = "true" ]; then
  echo "Applying idempotent demo seed..."
  node apps/api/dist/scripts/seed.js
fi

echo "Starting SupplySphere API..."
exec node apps/api/dist/server.js
