#!/usr/bin/env bash
# Post-deploy smoke test against a running SupplySphere stack.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:8080}"
EMAIL="${SMOKE_EMAIL:-admin@supplysphere.io}"
PASSWORD="${SMOKE_PASSWORD:-Password123!}"

echo "Checking health and readiness at ${BASE_URL}..."
curl -fsS "${BASE_URL}/health" > /dev/null
curl -fsS "${BASE_URL}/ready" > /dev/null

echo "Logging in as ${EMAIL}..."
LOGIN_RESPONSE="$(curl -fsS -X POST "${BASE_URL}/api/v1/auth/login" \
  -H 'content-type: application/json' \
  -d "{\"email\":\"${EMAIL}\",\"password\":\"${PASSWORD}\"}")"
TOKEN="$(printf '%s' "$LOGIN_RESPONSE" | jq -r '.data.accessToken')"

if [ -z "$TOKEN" ] || [ "$TOKEN" = "null" ]; then
  echo "Login did not return an access token" >&2
  exit 1
fi

echo "Checking dashboard, inventory and planning..."
curl -fsS "${BASE_URL}/api/v1/dashboard" -H "authorization: Bearer ${TOKEN}" > /dev/null
curl -fsS "${BASE_URL}/api/v1/inventory/balances" -H "authorization: Bearer ${TOKEN}" > /dev/null
curl -fsS "${BASE_URL}/api/v1/inventory/ledger?pageSize=5" -H "authorization: Bearer ${TOKEN}" > /dev/null
curl -fsS -X POST "${BASE_URL}/api/v1/analytics/mrp" \
  -H "authorization: Bearer ${TOKEN}" \
  -H 'content-type: application/json' \
  -d '{"horizonDays":30,"safetyStockFactor":1,"includeWorkOrders":true}' > /dev/null

echo "Smoke test passed."
