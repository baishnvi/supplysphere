# Assessment mapping

Every mandatory assessment from `SupplySphere_Project15_Handbook.pdf` is mapped to its implementation, tests and demonstrable evidence. Commands assume the stack is running (see `README.md`).

Legend: **Impl** = implementation, **Test** = automated test, **Evidence** = what to show an evaluator.

---

## A1 — Manufacturing frontend

**Requirement.** Working React/Next.js frontend for the manufacturing domain with authenticated, role-aware screens and forms.

**Impl.** Next.js 15 App Router, React 19, TypeScript, Tailwind.

| Screen | Path |
| --- | --- |
| Dashboard | `apps/web/app/(app)/dashboard/page.tsx` |
| Suppliers | `apps/web/app/(app)/suppliers/page.tsx` |
| Items | `apps/web/app/(app)/items/page.tsx` |
| Purchase orders | `apps/web/app/(app)/procurement/purchase-orders/page.tsx` |
| Goods receipts | `apps/web/app/(app)/procurement/goods-receipts/page.tsx` |
| Inventory | `apps/web/app/(app)/inventory/page.tsx` |
| Traceability | `apps/web/app/(app)/inventory/traceability/[batchId]/page.tsx` |
| Barcode scanner | `apps/web/app/(app)/scanner/page.tsx` |
| Planning / MRP | `apps/web/app/(app)/planning/page.tsx` |
| BOMs | `apps/web/app/(app)/production/boms/page.tsx` |
| Work orders | `apps/web/app/(app)/production/work-orders/page.tsx` |
| Quality | `apps/web/app/(app)/quality/page.tsx` |
| Dispatch | `apps/web/app/(app)/dispatch/page.tsx` |
| Analytics | `apps/web/app/(app)/analytics/page.tsx` |
| Integrations | `apps/web/app/(app)/integrations/page.tsx` |
| Admin users / audit | `apps/web/app/(app)/admin/*` |

TanStack Query for server state, React Hook Form + Zod for forms, shared UI primitives in `components/ui.tsx`, dependency-free SVG charts in `components/charts.tsx`, role-filtered navigation in `lib/nav.ts`.

**Test.** `apps/web/tests/nav.test.ts`, `apps/web/tests/format.test.ts`; `npm run build -w @supplysphere/web` compiles all routes; typecheck.

**Evidence.** Screenshots of dashboard, work-order lifecycle, quality release and dispatch at `docs/screenshots/`; `npm run build` output showing the route table.

---

## A2 — Backend APIs

**Requirement.** REST backend with versioned routes, validation, consistent errors, pagination, transactions and health endpoints.

**Impl.** Express 4 + TypeScript in `apps/api/src`.

- Modules: auth, suppliers, items, warehouses, purchaseOrders, goodsReceipts, inventory, boms, workOrders, quality, dispatch, integrations, analytics, dashboard, users.
- `lib/validation.ts` + Zod schemas at each route; `parsePagination` caps `pageSize` at 100.
- `lib/http.ts` `sendData` envelope; `lib/errors.ts` versioned error format with `requestId`.
- `withTransaction` wraps all multi-write operations.
- `/health`, `/ready`, `/metrics`; graceful shutdown in `server.ts`.
- `app.ts` mounts `/api/v1/*`, serves `openapi.yaml` and Redoc at `/docs`.

**Test.** All five suites in `apps/api/tests/` exercise success, invalid input, authorization and failure paths; `npm run typecheck -w @supplysphere/api`.

**Evidence.** `openapi.yaml` (71 paths), Redoc at `http://localhost:4100/api/v1/docs`, Postman collection run, CI API job log.

---

## A3 — Database

**Requirement.** Normalised PostgreSQL schema, migrations, constraints, indexes, views and ledger integrity.

**Impl.** `apps/api/migrations/001_init.sql` — ~30 tables covering plants, warehouses, bins, suppliers, items, conversions, BOMs, purchase orders, receipts, ledger, reservations, batches, work orders, quality, dispatch, adjustments, users, refresh tokens, audit, jobs, webhooks, planning runs.

- Views `v_stock_on_hand`, `v_stock_available`.
- Non-negative stock enforced by a deferred constraint trigger with advisory locking.
- `updated_at` triggers, FK constraints, enums, unique indexes.
- Checksum-guarded migration runner in `scripts/migrate.ts`; idempotent seed in `scripts/seed.ts`.

**Test.** CI applies migrations twice and asserts tables/views exist; `inventory.test.ts` proves ledger sums and the DB-level negative-stock rejection; `docs/database.md` documents invariants.

**Evidence.** `\dt` and view output from `psql`; migration idempotency CI step; ER diagram in `docs/database.md`.

---

## A4 — Industrial authorization

**Requirement.** Role-based access plus resource-level authorization and separation of duties.

**Impl.** Seven roles; JWT claims; `middleware/auth.ts` reloads the user and checks token version; `requireRoles` plus explicit scope helpers for plant, warehouse and supplier.

- PO approval: approver ≠ creator and `approval_limit >= total`.
- Adjustment approval: distinct finance approver.
- Supplier portal isolation: own POs, receipts, batches, inspections only.
- Quality and dispatch transitions restricted by role.

**Test.** `auth.test.ts` (role boundary, plant/warehouse scope, token revocation); `procurement.test.ts` (separation of duties, approval limit, supplier isolation); `security-integrations.test.ts` (supplier scope, role permissions).

**Evidence.** `docs/security.md` matrix; test output showing 401/403/404 boundary cases; curl of a supplier reading another supplier's PO returning 404.

---

## A5 — Python MRP / planning

**Requirement.** Material requirements planning with BOM explosion, netting, safety stock, scrap and lead times.

**Impl.** `services/analytics/app/planning.py` + `repositories.py`.

- Gross requirements from active BOMs with scrap.
- Netting against on-hand, safety stock, active reservations and open orders.
- Unit conversion via `item_unit_conversions`.
- Suggested order dates from lead time; capacity impact per week.
- Forecast: moving average and exponential smoothing with MAPE.
- Capacity, shortages and downtime calculations.

**Test.** `services/analytics/tests/test_planning.py` (scrap, netting, dates, forecast methods, capacity buckets); 20 passing pytest tests total.

**Evidence.** `pytest -q` output; MRP response from Postman showing requirements, shortages and assumptions; planning screen screenshot.

---

## A6 — FastAPI analytics service

**Requirement.** Separate Python service exposing analytics endpoints with typed models, auth and errors.

**Impl.** `services/analytics/app/main.py`, `models.py`, `security.py`, `config.py`, `db.py`.

- Pydantic v2 models with camelCase aliases; `{data, meta?}` envelope; `{error:{code,message,details,requestId}}`.
- `x-service-token` internal auth; read-only pooled psycopg connections (`application_name = supplysphere-analytics`).
- Endpoints: supplier performance, inventory aging, production yield, order fulfilment, downtime, shortages, MRP, forecast, capacity, health, ready, metrics.
- In-memory idempotency cache for planning POSTs.

**Test.** `test_api.py` + `test_planning.py` — envelope, auth, validation, all analytics endpoints.

**Evidence.** `/docs` OpenAPI UI at `:8100/docs`, pytest output, Express proxy returning analytics data.

---

## A7 — Production workflow engine

**Requirement.** Work-order state machine with material reservation, issue, completion and quality gate.

**Impl.** `modules/workOrders/service.ts` + `routes.ts`.

- `DRAFT → RELEASED (reserve) → IN_PROGRESS (issue) → COMPLETED`, plus `ON_HOLD`, `CANCELLED`.
- Release computes requirements with scrap and per-item unit conversion, takes `pg_advisory_xact_lock(hashtext(item_id))`, compares `v_stock_available`, inserts reservations.
- Issue consumes reservations and writes batch-linked negative ledger rows.
- Completion consumes remaining reserved material and creates a finished-goods batch in `QUALITY_HOLD`.
- `work_order_events` records every transition; audit log entry per action.

**Test.** `production.test.ts` full journey; short-material release writes no partial reservation; over-production rejected; quality rejection blocks dispatch. `inventory.test.ts` concurrent over-allocation test.

**Evidence.** Work-order detail JSON showing reservations, issues and events; two concurrent release attempts where one returns 409; UI screenshots.

---

## A8 — Integrations

**Requirement.** Supplier, shipping, barcode and CSV integrations with failure handling.

**Impl.** `modules/integrations/routes.ts`, `modules/items/routes.ts`.

- Mock supplier orders + API-key auth; supplier sync.
- Mock shipping label with idempotency key and bounded retries.
- Barcode resolution `GET /items/barcode/:code` returning item, balances and batches.
- CSV import (atomic, all-or-nothing) and stock CSV export with formula-injection escaping.
- Signed shipping webhook with timing-safe HMAC-SHA256 and `webhook_events` dedupe.

**Test.** `security-integrations.test.ts` — CSV invalid row rolls back, export auth and shape, webhook bad/good signature, duplicate event idempotency, API-key enforcement.

**Evidence.** Postman integration folder; webhook curl with computed signature; import summary and resulting item count.

---

## A9 — Docker stack

**Requirement.** Containerised multi-service deployment.

**Impl.**

- `docker/api.Dockerfile`, `web.Dockerfile`, `worker.Dockerfile`, `analytics.Dockerfile` (multi-stage, non-root for analytics, tini init).
- `docker-compose.yml`: postgres, redis, analytics, api, worker, web, nginx; health checks, `depends_on` conditions, named volumes, private network, only Nginx publishes a port.
- `docker/nginx.conf` reverse proxy and security headers.
- `.dockerignore` excludes secrets, tests artifacts and docs screenshots.

**Test.** CI builds all four images; publish job starts the full stack, waits for `/ready`, runs login + balances + dashboard smoke test.

**Evidence.** `docker compose ps` all healthy; `curl localhost:8080/ready`; compose logs artifact in CI.

---

## A10 — Git governance

**Requirement.** Branching, reviews, protected paths and traceable history.

**Impl.** `CONTRIBUTING.md`, `.github/CODEOWNERS` (domain owners for ledger, migrations, workflows), `.github/PULL_REQUEST_TEMPLATE.md` (domain impact, migration, testing, security checklists), `SECURITY.md`.

**Test/evidence.** This repository's commit history; PR template; CODEOWNERS review requirement for inventory and migrations.

---

## A11 — CI/CD

**Requirement.** Automated verification and delivery.

**Impl.** `.github/workflows/ci.yml`:

- `api`: typecheck + integration tests against PostgreSQL and Redis services.
- `web`: typecheck, unit tests, production build.
- `worker`: typecheck + build.
- `schema`: migrate an empty DB twice, assert tables/views.
- `analytics`: pytest with coverage, compile check.
- `security`: `npm audit` and gitleaks.
- `docker`: build four images with layer caching.
- `publish`: SHA/latest images to GHCR, full Compose smoke test, logs artifact.
- `deploy-staging`: manual environment approval, SSH deploy of the SHA.

**Evidence.** Workflow file; CI run artifacts (`api-coverage`, `analytics-coverage`, `web-build`, `compose-logs`).

---

## A12 — Inventory and production testing

**Requirement.** Prove stock accuracy and production correctness under normal and adversarial conditions.

**Impl/Test.** `inventory.test.ts`:

- ledger sum equals on-hand
- DB rejects negative stock
- approved adjustment changes stock; creator cannot approve
- BOM unit conversion applied before reservation
- concurrent work orders cannot over-allocate
- batch traceability spans receipt → production → dispatch

`production.test.ts` full lifecycle, shortage, over-production, quality rejection, dispatch guard.

**Evidence.** Test output; SQL before/after showing equal ledger and view totals; traceability JSON chain.

---

## A13 — API documentation

**Requirement.** Complete, usable API contract and examples.

**Impl.** `openapi.yaml` (OpenAPI 3.0.3, 71 paths, schemas, error responses, examples), served at `/api/v1/openapi.yaml` and rendered by Redoc at `/api/v1/docs`. `postman/SupplySphere.postman_collection.json` with login that populates the token. `docs/api.md` explains auth, errors, pagination, idempotency and the endpoint map.

**Evidence.** Redoc screenshot; Postman collection run; OpenAPI validation (`python -c yaml.safe_load`).

---

## A14 — Deployment

**Requirement.** Reproducible deployment with secrets, migrations, health checks, backup and rollback.

**Impl.** `docs/deployment.md`; `scripts/deploy.sh` (SHA deploy, pre-deploy backup, readiness gate), `scripts/backup.sh`, `scripts/restore.sh`, `scripts/smoke-test.sh`; Compose health checks; CI publish and staging deploy jobs; secret inventory and rotation policy.

**Evidence.** Deployment guide; successful `scripts/smoke-test.sh` run; backup file listing; restore drill notes in the incident record.

---

## A15 — Incident simulation

**Requirement.** A realistic incident with detection, root cause, fix, regression test and prevention.

**Impl/Evidence.** `docs/incidents/INC-2026-001-duplicate-receipt.md` — duplicate goods receipt from a client retry; timeline, root cause (no idempotency on create), fix (idempotency key + row-locked state guard), corrective actions and lessons. Regression coverage in `procurement.test.ts → receives goods, updates stock and is idempotent on retry`; runbook entry in `docs/runbook.md`.

---

## Cross-cutting requirements checklist

| Requirement | Where |
| --- | --- |
| Server-side validation | Zod schemas per route, Pydantic models in FastAPI |
| Transactions | `withTransaction` in every multi-write path |
| Concurrency control | row locks + advisory locks + deferred stock trigger |
| Idempotency | PO/receipt/dispatch create, planning POSTs, jobs, webhooks |
| Retries and timeouts | analytics client, shipping client, BullMQ backoff, job timeout |
| Request IDs | `x-request-id` middleware, echoed in errors and logs |
| Pagination and filtering | `parsePagination` and module filters |
| Versioned consistent errors | `/api/v1` + `lib/errors.ts` envelope |
| Health and readiness | API, worker, analytics, container health checks |
| Structured logs | Pino JSON with redaction; Nginx JSON access log |
| Metrics | `/metrics` on API and worker |
| Graceful shutdown | `server.ts`, worker close on SIGTERM |
| Audit history | `audit_logs` + `/dashboard/audit` |
| No committed secrets | `.env.example` only, gitleaks in CI |
| Competing work orders | advisory-lock reservation test |
| Stock ledger accuracy | append-only ledger + view + trigger tests |
| Batch traceability | `/inventory/traceability/:batchId` + test |
