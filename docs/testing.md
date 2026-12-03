# Test strategy and evidence

## Layers

| Layer | Tool | What is covered |
| --- | --- | --- |
| API integration | Vitest + Supertest + real PostgreSQL | auth, RBAC, validation, transactions, ledger, reservations, receipts, quality, dispatch, integrations |
| Web unit | Vitest | formatting, role-based navigation, permission helpers |
| Planning service | pytest + FastAPI TestClient | MRP netting/scrap, forecasts, capacity, envelopes, auth, validation |
| Schema | migration runner + SQL assertions | migrations apply twice; core tables and views exist |
| Full stack | Docker Compose smoke test in CI | readiness, login, balances, dashboard through Nginx |
| Manual/visual | browser + Postman | assessment screenshots, API collection runs |

The API tests are intentionally integration tests. Stock correctness depends on PostgreSQL views, triggers, advisory locks and transactions; mocking the database would not prove the capstone requirement.

## Commands

```bash
# TypeScript
npm run typecheck

# API integration suite (requires PostgreSQL)
npm run test -w @supplysphere/api

# Web unit suite
npm run test -w @supplysphere/web

# Both
npm run test

# Production builds
npm run build

# Python
cd services/analytics
pytest --cov=app --cov-report=term-missing
```

`apps/api/vitest.config.ts` sets `QUEUE_ENABLED=false` and points at `TEST_DATABASE_URL`. `tests/setup.ts` creates the schema when missing. Each suite calls `resetDatabase()` and seeds only the data it needs, keeping suites independent. `fileParallelism: false` prevents one suite truncating tables while another reads them.

## Coverage by assessment

### Authentication and authorization

`apps/api/tests/auth.test.ts`

- login success and invalid password
- unknown email and inactive user produce the same generic 401
- access token required for protected routes
- refresh rotation, reuse detection and revocation
- role boundary: supplier cannot access internal dashboard
- plant/warehouse scope rejection

### Procurement

`apps/api/tests/procurement.test.ts`

- create → submit → approve → receipt → post
- creator cannot approve their own order
- approver limit exceeded returns 403
- over-receipt is rejected
- duplicate receipt posting is rejected
- supplier sees only its own purchase orders

### Inventory and stock accuracy

`apps/api/tests/inventory.test.ts`

- ledger sum equals on-hand
- adjustments require a distinct finance approver
- negative stock is rejected
- batch traceability links receipt, issue and dispatch
- barcode lookup returns the item and lots

### Production and concurrency

`apps/api/tests/production.test.ts`

- BOM validation rejects a circular reference
- unit conversion is applied to component requirements
- release reserves stock
- a competing work order cannot over-allocate the same component
- issue materials writes exact batch-linked ledger rows
- completion creates a `QUALITY_HOLD` output lot
- quality release and dispatch guardrails

### Integrations and security

`apps/api/tests/security-integrations.test.ts`

- supplier sandbox requires a valid API key
- shipping webhook rejects a bad signature and accepts a valid one
- CSV import rejects an invalid row and rolls back the whole file
- stock CSV export is scoped and well-formed
- rate limits and request IDs
- error envelopes do not leak stack traces

### Planning service

`services/analytics/tests/test_planning.py`, `test_api.py`

- gross requirements include BOM scrap
- net requirements respect on-hand, safety stock and open orders
- suggested order date uses lead time
- moving average and exponential smoothing forecasts
- capacity bucket boundaries and overload flags
- camelCase API aliases and `{data, meta}` envelope
- `x-service-token` required
- invalid payload returns a structured 422/400 error

### Web

`apps/web/tests/format.test.ts`, `nav.test.ts`

- currency, number and date formatting with fallbacks
- role-filtered navigation
- unauthenticated access rejected
- nested route resolution

## Captured evidence

CI uploads:

- `api-coverage` — HTML/JSON coverage from the API suite
- `analytics-coverage` — `coverage.xml`
- `web-build` — Next.js production build output
- `compose-logs` — logs from the full-stack smoke test

Assessment screenshots are stored under `docs/screenshots/`. The Postman collection doubles as executable API evidence: run **Login as admin**, then any folder, and the token variable is populated automatically.

## Failure-path philosophy

Every assessment requires at least one failure path. The suite favours explicit negative assertions:

- invalid input → 400 with field details
- wrong role → 403
- wrong scope → 404/403 without data leakage
- invalid state transition → 409
- insufficient stock → 409 `INSUFFICIENT_STOCK`
- duplicate request → original result or 409 `DUPLICATE_REQUEST`
- upstream dependency down → 502/503 with request ID

When adding a feature, the minimum test set is: one happy path, one invalid input, one authorization/boundary case, one failure path. Pull requests are checked against this list.
