#!/bin/sh
set -eu

# Next.js standalone output is created by `next build` in the Render build step.
# Run it from its own directory and bind to all interfaces so Render's proxy can
# reach the port. If standalone output is missing for any reason, fall back to
# the regular Next.js server.
if [ -f apps/web/.next/standalone/apps/web/server.js ]; then
  cd apps/web/.next/standalone/apps/web
  exec node server.js
fi

echo "Standalone build not found; starting Next.js with next start"
cd apps/web
exec ../../node_modules/.bin/next start -p "${PORT:-10000}"
