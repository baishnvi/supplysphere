# Database design

PostgreSQL 16 is the system of record. The schema is defined by numbered SQL migrations in `apps/api/migrations/`. `schema_migrations` records the filename, SHA-256 checksum and application time; editing an applied migration is rejected by the migration runner.

## Entity relationship diagram

```mermaid
erDiagram
  plants ||--o{ warehouses : contains
  warehouses ||--o{ bins : contains
  warehouses ||--o{ stock_ledger : holds
  suppliers ||--o{ purchase_orders : receives
  suppliers ||--o{ batches : supplies
  users ||--o{ purchase_orders : creates
  purchase_orders ||--|{ purchase_order_lines : has
  purchase_orders ||--o{ goods_receipts : fulfilled_by
  goods_receipts ||--|{ goods_receipt_lines : has
  items ||--o{ purchase_order_lines : ordered
  items ||--o{ goods_receipt_lines : received
  items ||--o{ stock_ledger : moves
  items ||--o{ batches : identified_by
  items ||--o{ boms : produced_by
  boms ||--|{ bom_lines : contains
  items ||--o{ bom_lines : component
  items ||--o{ work_orders : produces
  boms ||--o{ work_orders : selected_by
  work_orders ||--o{ work_order_events : records
  work_orders ||--o{ stock_reservations : reserves
  work_orders ||--o{ production_batches : outputs
  batches ||--o{ production_batches : lot
  batches ||--o{ quality_inspections : inspected_by
  quality_inspections ||--o{ quality_results : records
  dispatches ||--|{ dispatch_lines : has
  batches ||--o{ dispatch_lines : ships
  users ||--o{ audit_logs : acts
  users ||--o{ refresh_tokens : owns
  items ||--o{ item_unit_conversions : converts
  items ||--o{ stock_adjustments : adjusted
```

## Core tables

| Table | Purpose | Key invariants |
| --- | --- | --- |
| `plants` | manufacturing sites | unique code |
| `warehouses` | storage locations belonging to a plant | plant FK, unique code per plant |
| `bins` | optional fine-grained locations | warehouse FK |
| `suppliers` | supplier master | unique code, status enum |
| `items` | raw materials, components, finished goods, consumables | unique SKU, item type, base UOM |
| `item_unit_conversions` | item-specific unit conversions | unique `(item_id, from_uom, to_uom)`, positive factor |
| `boms` | versioned bill of materials | one `ACTIVE` version per item, enforced in the service transaction |
| `bom_lines` | components per BOM | positive quantity, scrap 0–99.99, no duplicate component per BOM |
| `purchase_orders` | header with supplier, currency, status, totals | approval limit and separation of duties enforced in service |
| `purchase_order_lines` | ordered/received quantities and price | `received_qty <= ordered_qty` checked when posting receipts |
| `goods_receipts` | receipt header and warehouse | one posting transition from `DRAFT` |
| `goods_receipt_lines` | received lot, quantity, batch link | batch is created or reused on posting |
| `stock_ledger` | append-only quantity movements | signed quantity, reference type/id, optional batch |
| `stock_reservations` | soft allocations per work order | `ACTIVE`, `ISSUED`, `RELEASED`; cannot exceed available |
| `batches` | physical lot with quality status | `AVAILABLE`, `QUALITY_HOLD`, `RELEASED`, `CONSUMED`, `REJECTED` |
| `production_batches` | production output record | links work order, batch, produced quantity |
| `work_orders` | production order and state machine | status transitions guarded with row locks |
| `work_order_events` | immutable state history | actor, note, timestamp |
| `quality_inspections` | inspection header, checklist, disposition | pending → passed/failed/conditional |
| `quality_results` | checklist result rows | one result per inspection/check |
| `dispatches` | customer shipment header | only released batches, ledger consumed on ship |
| `dispatch_lines` | shipped batch and quantity | quantity within released lot balance |
| `stock_adjustments` | controlled manual correction | independent finance approval before ledger write |
| `audit_logs` | append-only governance history | actor, action, entity, before/after, request ID, IP |
| `refresh_tokens` | hashed refresh sessions | hash, expiry, revoked, replaced-by |
| `job_executions` | BullMQ job history | unique idempotency key, attempts, payload, result/error |
| `webhook_events` | inbound integration dedupe | unique `(source, event_id)` |
| `planning_runs` | planning execution metadata | horizon, assumptions, result, duration |

## Views

### `v_stock_on_hand`

```sql
SELECT item_id, warehouse_id, SUM(quantity) AS on_hand
FROM stock_ledger
GROUP BY item_id, warehouse_id;
```

Physical stock, including quarantine and held lots.

### `v_stock_available`

Available stock is derived, never stored:

```text
available = on_hand
          - held quantity (batches in QUALITY_HOLD or REJECTED)
          - active reservations
```

The exact definition lives in `001_init.sql`; services query this view rather than recomputing the formula.

## Ledger rules

1. **Every quantity change is a ledger row.** Receipts, issues, completion consumption, dispatch, adjustments and reversals all write signed rows.
2. **No direct balance updates.** There is no mutable `stock_balances` table. The view is the truth.
3. **Batch linkage.** Batch-tracked items must reference a `batch_id` on movements. Traceability reports walk the ledger forwards (where the batch was consumed) and backwards (where it came from).
4. **Negative stock prevention.** A deferred constraint trigger checks the post-transaction sum for each affected item/warehouse and raises an error if negative.
5. **Immutable history.** Application code never updates or deletes ledger rows. Corrections are compensating entries, linked through adjustment records.

## State machines

| Aggregate | Allowed transitions |
| --- | --- |
| Purchase order | `DRAFT → SUBMITTED → APPROVED → PARTIALLY_RECEIVED → RECEIVED`; cancel before received |
| Work order | `DRAFT → RELEASED → IN_PROGRESS → COMPLETED`; `RELEASED/IN_PROGRESS → ON_HOLD → RELEASED/IN_PROGRESS`; cancel from `DRAFT/RELEASED/ON_HOLD` |
| Receipt | `DRAFT → POSTED`; `DRAFT → CANCELLED` |
| Inspection | `PENDING → PASSED/FAILED/CONDITIONAL` |
| Batch | `QUALITY_HOLD → RELEASED/REJECTED`; `AVAILABLE → CONSUMED`; release is required before dispatch |
| Dispatch | `DRAFT → READY → SHIPPED → DELIVERED`; cancel from `DRAFT/READY` |
| Adjustment | `PENDING → APPROVED/REJECTED` |

All transitions run inside a transaction with `SELECT ... FOR UPDATE` on the aggregate row.

## Migration policy

- Migrations are forward-only and numbered (`001_init.sql`, `002_...`).
- Never edit a migration that has been applied; the checksum guard will fail startup.
- Destructive changes require a documented backfill and rollback plan.
- Inventory/ledger and migration paths require code owner review (see `.github/CODEOWNERS`).
- CI applies migrations to an empty database twice to verify idempotency.
- Production migrations run as a separate controlled step before the new API revision receives traffic; see `docs/deployment.md`.
