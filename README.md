# SupplySphere

**Procurement, warehouse, production planning and quality management platform.**

SupplySphere is a working manufacturing operations system. It covers supplier master data, purchase orders and approval limits, goods receipt, a ledger-backed inventory, versioned bills of materials, work-order release and material issue, quality hold/release, customer dispatch and operational analytics.

The repository is the complete submission for the 15 mandatory assessments in `SupplySphere_Project15_Handbook.pdf`. Assessment-to-code-and-evidence mapping is in [`docs/assessments.md`](docs/assessments.md).

---

## Contents

- [Architecture](#architecture)
- [Stack](#stack)
- [Quick start (local)](#quick-start-local)
- [Docker Compose](#docker-compose)
- [Demo accounts](#demo-accounts)
- [Main workflows](#main-workflows)
- [API conventions](#api-conventions)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Assumptions and limitations](#assumptions-and-limitations)

---

## Architecture

```text
Browser
  │  Next.js App Router (React 19, TypeScript, Tailwind, TanStack Query)
  ▼
Nginx / Next.js
  │  REST /api/v1
  ▼
Express API ──────────────► PostgreSQL 16 (system of record)
  │  pg + SQL transactions        ▲
  │                              │ read-only reporting
  ├──► FastAPI planning service ─┘
  │      MRP, forecast, capacity, analytics
  │
  ├──► Redis / BullMQ ──► Worker (job execution tracking, retries)
  │
  └──► Supplier sandbox, shipping sandbox, signed webhooks, CSV import/export
```

- **PostgreSQL is the single system of record.** FastAPI never writes business data; it reads the same schema for planning and reporting.
- **Express owns transactional business data.** It performs authorization, validation, ledger writes, reservations and audit logging.
- **The worker owns asynchronous side effects.** Jobs are retry-safe and tracked in `job_executions` with idempotency keys.
- **The frontend calls Express only.** Express proxies planning requests to FastAPI with an internal service token.

See [`docs/architecture.md`](docs/architecture.md) and [`docs/database.md`](docs/database.md) for boundaries, diagrams and concurrency decisions.

## Stack

| Layer | Technology |
| --- | --- |
| Web | Next.js 15 App Router, React 19, TypeScript, Tailwind CSS 3.4, TanStack Query 5, React Hook Form + Zod |
| API | Node 22, Express 4, pg, Zod, Pino, Helmet, express-rate-limit |
| Database | PostgreSQL 16 — raw SQL schema, migrations, views, triggers |
| Async | Redis 7, BullMQ 5, BullMQ worker with per-job execution tracking |
| Planning | Python 3.12, FastAPI, Pydantic v2, psycopg 3, pytest |
| Delivery | Docker, Docker Compose, Nginx, GitHub Actions |
| Docs | OpenAPI 3.0, Redoc, Postman collection, Markdown runbooks |

## Quick start (local)

### Prerequisites

- Node.js >= 20.9 (Node 22 recommended)
- npm 10+
- Docker (for PostgreSQL and Redis) or local PostgreSQL 16 / Redis 7
- Python 3.12 (for the planning service)

### 1. Install dependencies

```bash
npm install
```

### 2. Start infrastructure

```bash
docker run -d --name supplysphere-postgres \
  -e POSTGRES_USER=supplysphere \
  -e POSTGRES_PASSWORD=supplysphere_dev_password \
  -e POSTGRES_DB=supplysphere \
  -p 5437:5432 postgres:16-alpine

docker run -d --name supplysphere-redis -p 6382:6379 redis:7-alpine

docker exec supplysphere-postgres psql -U supplysphere -d supplysphere \
  -c "CREATE DATABASE supplysphere_test"
```

> The local ports are `5437` (PostgreSQL) and `6382` (Redis) to avoid colliding with any system installation. The Compose stack uses private service DNS instead, so it does not publish the database.

### 3. Configure environment

```bash
cp .env.example .env
```

Replace the placeholder secrets in `.env` for anything beyond local use. The defaults match the container ports above.

### 4. Migrate and seed

```bash
npm run db:migrate
npm run db:seed
```

The seed is idempotent and creates suppliers, items, BOMs, stock, purchase orders, work orders, inspections and dispatches.

### 5. Run the services

```bash
npm run dev
```

This starts:

| Service | URL |
| --- | --- |
| Web | http://localhost:3100 |
| API | http://localhost:4100 |
| API docs (Redoc) | http://localhost:4100/api/v1/docs |
| OpenAPI spec | http://localhost:4100/api/v1/openapi.yaml |
| API health / readiness / metrics | `/health`, `/ready`, `/metrics` |

The planning service needs its own process:

```bash
python -m venv services/analytics/.venv
services/analytics/.venv/Scripts/pip install -r services/analytics/requirements.txt   # Windows
# services/analytics/.venv/bin/pip install -r services/analytics/requirements.txt    # macOS/Linux
services/analytics/.venv/Scripts/python -m uvicorn app.main:app --app-dir services/analytics --port 8100 --reload
```

On macOS/Linux use `services/analytics/.venv/bin/python`. Health: http://localhost:8100/health.

### 6. Sign in

Open http://localhost:3100 and use `admin@supplysphere.io` / `Password123!`, or any role account below.

## Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

Then open http://localhost:8080.

Compose runs PostgreSQL, Redis, the API, the BullMQ worker, the planning service, the Next.js frontend and Nginx. Only Nginx publishes a host port. PostgreSQL and Redis are on an internal bridge network with no host ports and persistent named volumes.

Useful commands:

```bash
docker compose ps
docker compose logs -f api worker
curl -fsS http://localhost:8080/ready
docker compose exec postgres psql -U supplysphere -d supplysphere
docker compose down          # keep volumes
docker compose down -v       # destructive: remove database and Redis data
```

The API container runs migrations on start. Set `SEED_DEMO_DATA=false` to skip seeding in a shared environment. For TLS, terminate HTTPS at a load balancer or replace the Nginx listener with certificates; set `COOKIE_SECURE=true` when the public origin is HTTPS.

## Demo accounts

All seed users use `Password123!`.

| Role | Email | Scope |
| --- | --- | --- |
| Administrator | `admin@supplysphere.io` | global, full access |
| Procurement officer | `procurement@supplysphere.io` | purchasing, supplier and receipt workflows |
| Supplier | `supplier@supplysphere.io` | own purchase orders and shared lots only |
| Warehouse operator | `warehouse@supplysphere.io` | receipts, issues, adjustments, dispatch |
| Production planner | `planner@supplysphere.io` | BOMs, work orders, MRP, capacity |
| Quality inspector | `quality@supplysphere.io` | inspections, holds and releases |
| Finance officer | `finance@supplysphere.io` | adjustments, approvals, audit |

## Main workflows

### Procure to receive

1. Procurement creates a purchase order (`DRAFT`).
2. Submit it. The creator cannot approve their own order; the approver must be a different officer with a sufficient `approval_limit`.
3. Approve, then create a goods receipt against the approved order.
4. Post the receipt. The API writes positive stock ledger entries, creates or reuses batches, updates purchase order line received quantities and queues a quality inspection.
5. Quality releases the batch. Only `RELEASED` batches can be dispatched.

### Plan to produce

1. Create a BOM for a finished good, validate it (unit conversion and circular-reference checks), then activate it. Activating a version obsoletes the previous active version.
2. Create a work order and release it. Release computes BOM requirements including scrap, takes per-item PostgreSQL advisory locks and creates reservations.
3. Issue materials. Reservation quantities are consumed and negative ledger entries are written with exact batch links.
4. Start production, then complete it with the produced quantity. Completion consumes remaining reserved materials and creates a finished-goods batch in `QUALITY_HOLD`.
5. Quality inspects the output. A pass sets the batch `RELEASED`; a fail sets `REJECTED` and permanently blocks dispatch of that lot.

### Competing work orders

Release uses a deterministic per-item advisory lock inside the transaction:

```sql
SELECT pg_advisory_xact_lock(hashtext(item_id::text))
```

The transaction then compares `v_stock_available.available` with the required quantity. Concurrent releases for the same component serialize; one succeeds and the other receives `409 INSUFFICIENT_STOCK` rather than over-allocating. The stock ledger and reservation rows are written in the same transaction.

### Dispatch

1. Create a dispatch from quality-released batches.
2. Mark ready — stock and lot status are revalidated.
3. Ship — the ledger is consumed, the sandbox carrier label is requested with bounded retries, tracking is stored and the carrier sync job is queued.
4. Carrier webhooks are HMAC-SHA256 verified before they can mark a dispatch delivered.

## API conventions

- Base path: `/api/v1`
- Success envelope: `{ "data": ..., "meta": { "page": 1, "pageSize": 25, "total": 42, "totalPages": 2 } }`
- Error envelope: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...], "requestId": "uuid" } }`
- Request correlation: send `x-request-id`; the API echoes it and includes it in logs and errors.
- Auth: `Authorization: Bearer <access token>`. Refresh tokens are httpOnly cookies scoped to `/api/v1/auth`, rotated on every refresh, stored hashed, and revoked through a token version.
- Idempotency: purchase orders, receipts, dispatches and planning POSTs accept an idempotency key; duplicate requests return the original result instead of creating a second record.
- Pagination/filtering: `page`, `pageSize` (max 100), `q`, `status`, plus module filters such as `warehouseId`, `supplierId`, `itemId` and `referenceType`.
- Background jobs: `job_executions` records `QUEUED`/`RUNNING`/`COMPLETED`/`FAILED`/`RETRYING`, attempts, payload, result and error. `npm run retry-jobs -w @supplysphere/api` requeues recent failures.

Full contracts: [`openapi.yaml`](openapi.yaml), running Redoc at `/api/v1/docs`, and [`postman/SupplySphere.postman_collection.json`](postman/SupplySphere.postman_collection.json).

## Testing

```bash
npm run typecheck          # API, worker and web TypeScript
npm run test               # API integration tests + web unit tests
npm run build              # API, worker and Next.js production build
cd services/analytics && pytest --cov=app --cov-report=term-missing
```

The API suite runs against a real PostgreSQL database (`supplysphere_test`), not mocks. It covers:

- authentication success/failure, refresh rotation and revocation, role boundaries
- procurement approval limits and separation of duties
- goods receipt posting, duplicate receipts and ledger accuracy
- concurrent reservations and insufficient-stock rejection
- BOM validation, unit conversions, work-order lifecycle and quality holds
- dispatch guardrails, supplier scoping, signed webhooks and CSV import failures

The web suite covers formatting and role-based navigation. The Python suite covers MRP netting, scrap, forecast methods, capacity buckets, API envelopes, auth and validation.

CI runs all of the above plus a migration idempotency check, dependency/secret scans and Docker image builds. See [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Project structure

```text
apps/
  api/                 Express API, SQL migrations, seed and integration tests
    migrations/        001_init.sql — tables, views, triggers
    src/modules/       auth, suppliers, items, warehouses, purchaseOrders,
                       goodsReceipts, inventory, boms, workOrders, quality,
                       dispatch, integrations, analytics, dashboard, users
    tests/             Vitest + Supertest integration suites
  web/                 Next.js App Router frontend
    app/(app)/          authenticated workspace pages
    components/         UI primitives, charts, shell, toasts
    lib/                API client, auth, hooks, types, formatting
  worker/              BullMQ worker, job handlers, health/metrics
services/
  analytics/           FastAPI planning and analytics service + pytest
docker/                Dockerfiles, Nginx, entrypoint
docs/                  architecture, database, testing, deployment, runbook,
                       assessment mapping, incident record
postman/               API collection
openapi.yaml           OpenAPI 3.0 contract
docker-compose.yml     Full stack with health checks and private data services
```

## Documentation

| Document | Purpose |
| --- | --- |
| [`docs/architecture.md`](docs/architecture.md) | service boundaries, data ownership, request flow, trade-offs |
| [`docs/database.md`](docs/database.md) | ER diagram, ledger model, invariants, concurrency |
| [`docs/api.md`](docs/api.md) | auth, errors, pagination, idempotency, endpoint map |
| [`docs/testing.md`](docs/testing.md) | test strategy, commands, coverage evidence |
| [`docs/deployment.md`](docs/deployment.md) | local/staging/production, TLS, backups, migrations |
| [`docs/security.md`](docs/security.md) | authorization matrix, secrets, threat model |
| [`docs/runbook.md`](docs/runbook.md) | incident playbook for stock, receipt, BOM and queue failures |
| [`docs/incidents/INC-2026-001-duplicate-receipt.md`](docs/incidents/INC-2026-001-duplicate-receipt.md) | simulated incident, root cause, fix, regression test |
| [`docs/assessments.md`](docs/assessments.md) | all 15 assessments mapped to implementation and evidence |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | branch, review, migration and release rules |

## Assumptions and limitations

- Supplier and shipping providers are **sandbox mocks** served by the API. They demonstrate timeouts, retries, idempotency keys, API-key auth and HMAC webhooks; they are not a production EDI or carrier integration.
- Email/SMS delivery is represented by worker job records and logs, not a live notification provider.
- Planning idempotency uses a bounded in-memory cache; a multi-instance deployment should move that cache to Redis.
- Analytics queries read live PostgreSQL. There is no separate warehouse or OLAP store.
- Local Compose serves plain HTTP on port 8080. HTTPS is expected to be terminated by the deployment platform.
- All data is synthetic. The system is an educational engineering assessment, not a certified regulatory or financial system.
