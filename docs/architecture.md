# Architecture

## Context

SupplySphere is a modular monolith plus one read-only Python service and one asynchronous worker. The design optimises for transactional correctness of stock and production data while keeping reporting and background work isolated.

```text
┌─────────────────────────────────────────────────────────────────────┐
│ Browser — Next.js App Router                                        │
│ sessionStorage access token · TanStack Query · React Hook Form/Zod  │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ HTTPS /api/v1 (bearer token)
┌───────────────────────────────▼─────────────────────────────────────┐
│ Nginx (TLS termination, static/HTTP proxy, request limits)          │
└───────────────┬─────────────────────────────────┬───────────────────┘
                │                                 │
┌───────────────▼─────────────────┐   ┌───────────▼───────────────────┐
│ Next.js server / static assets  │   │ Express API                   │
│ port 3100                       │   │ port 4100                     │
└─────────────────────────────────┘   │ auth, RBAC, validation        │
                                      │ transactions, ledger, audit   │
                                      └───┬───────────┬───────────┬───┘
                                          │           │           │
                    ┌─────────────────────▼──┐   ┌────▼─────┐  ┌──▼──────────────┐
                    │ PostgreSQL 16          │   │ Redis 7  │  │ FastAPI planning │
                    │ system of record       │   │ BullMQ   │  │ port 8100        │
                    │ ledger, batches, BOMs  │   │ queues   │  │ read-only SQL    │
                    └─────────────────────▲──┘   └────┬─────┘  └──▲──────────────┘
                                          │           │           │
                                          │    ┌──────▼────────┐  │
                                          └────┤ Worker        ├──┘
                                               │ port 4200     │
                                               │ job tracking  │
                                               └───────────────┘
```

## Service boundaries and data ownership

| Entity | Owner | Writers | Readers |
| --- | --- | --- | --- |
| users, refresh_tokens, audit_logs | Express | auth, users, all audited modules | dashboard/audit |
| suppliers | Express | suppliers | Express, FastAPI analytics |
| items, item_unit_conversions | Express | items, CSV import | Express, FastAPI |
| warehouses, bins, plants | Express | warehouses | Express |
| purchase_orders / lines | Express | purchaseOrders | Express, FastAPI |
| goods_receipts / lines | Express | goodsReceipts | Express, FastAPI |
| stock_ledger | Express | receipts, issues, completion, dispatch, adjustments | Express, FastAPI |
| stock_reservations | Express | workOrders | Express |
| batches, production_batches | Express | receipts, production, quality | Express, FastAPI |
| boms, bom_lines | Express | boms | Express, FastAPI MRP |
| work_orders / events | Express | workOrders | Express, FastAPI |
| quality_inspections | Express | goodsReceipts, workOrders, quality | Express, FastAPI |
| dispatches / lines | Express | dispatch | Express, FastAPI |
| job_executions | Worker | worker | API admin/ops |
| webhook_events | Express | integrations | audit/ops |

**Rule:** FastAPI is read-only. It opens its own pooled connections with `application_name = supplysphere-analytics`. It never owns a table and it never performs a write.

## Request flow: issue materials to a work order

1. `POST /api/v1/work-orders/:id/issue-materials`
2. Express authenticates the bearer JWT and resolves `AuthUser` (role, plant, warehouse, supplier, token version).
3. `requireRoles('PRODUCTION_PLANNER', 'WAREHOUSE_OPERATOR')` and warehouse access checks run.
4. Zod validates the path parameter.
5. A single PostgreSQL transaction:
   - locks the work order row `FOR UPDATE`
   - verifies status is `RELEASED` or `IN_PROGRESS`
   - loads active reservations and lots
   - inserts negative `stock_ledger` rows with `batch_id`, `reference_type = 'WORK_ORDER'`
   - marks reservations `ISSUED`
   - updates work-order status and writes `work_order_events`
   - writes an `audit_logs` row with actor, request ID, IP and before/after summary
6. Commit. The database trigger asserts non-negative stock.
7. `notify-material-reservation` may already have been queued at release; no job is queued for issue.
8. Response is the full work-order detail.

If any step fails, the transaction rolls back, the HTTP error envelope is returned, and the request ID lets an operator correlate the API log with PostgreSQL logs.

## Concurrency and correctness

### Stock never goes negative

`stock_ledger` is append-only. `v_stock_on_hand` sums it. A deferred constraint trigger validates the post-transaction balance for every affected `(item_id, warehouse_id)` and raises `INSUFFICIENT_STOCK` if the sum is negative.

### Competing reservations

Release computes component requirements, then for each component:

1. `pg_advisory_xact_lock(hashtext(item_id::text))`
2. Read `v_stock_available.available` (on-hand minus held minus reserved)
3. Compare with required quantity
4. Insert `stock_reservations`

Because the lock is transaction-scoped and keyed by item, concurrent releases serialize per component. If the first order consumes the available quantity, the second gets a deterministic `409 INSUFFICIENT_STOCK` instead of over-allocating. Lock ordering is stable (requirements are processed in a deterministic order), which avoids deadlocks.

### Idempotent mutations

- Purchase order creation, goods receipt creation, dispatch creation and planning POSTs accept an idempotency key.
- The first successful request stores the key and result; a repeat returns the original result.
- Receipt posting is state-guarded: only a `DRAFT` receipt can be posted, so a retry cannot double-post.
- Shipping is state-guarded and calls the carrier with an idempotency key.
- BullMQ jobs use `jobId` and `job_executions.idempotency_key` to make replay safe.

### Optimistic concurrency

Requests that need state transitions use `SELECT ... FOR UPDATE` on the aggregate row (purchase order, work order, receipt, dispatch, batch). This prevents lost updates and duplicate transitions.

## Asynchronous work

Queues use Redis with BullMQ:

| Job | Trigger | Effect |
| --- | --- | --- |
| `recalculate-stock-alerts` | receipt posted; scheduler every 5 min | recompute low-stock alerts |
| `sync-shipping-provider` | dispatch shipped | reconcile carrier tracking |
| `notify-material-reservation` | work order released | notify reserved components |
| `notify-quality-hold` | production completed | notify quality-held output lot |
| `notify-quality-result` | inspection completed | notify disposition |

Each job is wrapped in a 60-second timeout. BullMQ retries three times with exponential backoff. The worker inserts `RUNNING`, then `COMPLETED`/`FAILED`/`RETRYING` into `job_executions`. A queue outage must never roll back a committed business transaction: `enqueueJob` logs and returns instead of throwing.

## Frontend architecture

- `app/(app)/layout.tsx` guards authenticated routes and renders the role-filtered shell.
- `lib/api.ts` is the single fetch layer: bearer token, refresh-on-401, typed envelopes, consistent `ApiError`.
- `lib/hooks.ts` centralises query keys, list/detail queries, mutations, toasts and cache invalidation.
- `lib/nav.ts` is the single source of truth for role-based navigation.
- Server state lives in TanStack Query. Local form state uses React Hook Form + Zod. No global Redux store is needed because there is no complex client-only state.
- The access token is kept in `sessionStorage` (cleared when the tab closes) while the refresh token is httpOnly and path-scoped. This reduces XSS token theft surface compared with localStorage.

## Trade-offs

| Decision | Why | Cost |
| --- | --- | --- |
| Modular monolith for business data | one ACID database for ledger, BOM, production and quality avoids distributed transactions | deploy API as one unit |
| Raw SQL + `pg` instead of an ORM | the ledger, advisory locks and views are easier to audit and tune; no hidden queries | more SQL to maintain; mitigated by typed row interfaces and integration tests |
| Python FastAPI reads the same database | planning logic is isolated and independently testable without duplicating data | schema changes are a cross-language contract |
| BullMQ instead of in-process jobs | retries, backoff, scheduling and visibility survive API restarts | Redis becomes a dependency for async features, not for synchronous business correctness |
| Access token in sessionStorage | simpler than an in-memory-only token across reloads, shorter exposure than localStorage | still XSS-readable; CSP and output encoding remain required |
| Data attributes + CSS charts | no chart dependency, small bundle, accessible text tables alongside | fewer chart interactions than a full charting library |
