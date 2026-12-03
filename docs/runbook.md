# Operations runbook

Each section lists symptoms, immediate action, diagnosis and follow-up. Always capture the `x-request-id` from the failing response first.

## Service map

| Service | Health | Logs |
| --- | --- | --- |
| Nginx | `GET /health` | `docker compose logs nginx` |
| API | `GET /ready` | `docker compose logs api` |
| Worker | `:4200/ready` | `docker compose logs worker` |
| Analytics | `:8100/ready` | `docker compose logs analytics` |
| PostgreSQL | `pg_isready` | `docker compose logs postgres` |
| Redis | `redis-cli ping` | `docker compose logs redis` |

## API not ready

1. `curl -sS localhost:8080/ready` — inspect the failing dependency in the body.
2. If database is down: `docker compose ps postgres`; check disk and connection limits.
3. If migrations failed at boot: `docker compose logs api | tail -50`; a checksum mismatch means an applied migration was edited. Restore the original file or add a new migration; never edit history.
4. If analytics is down, the API still serves business routes; only planning endpoints return `503 UPSTREAM_UNAVAILABLE`.

## Negative stock error

Symptom: a receipt, issue, completion or dispatch returns `409 INSUFFICIENT_STOCK` unexpectedly.

1. Compare the ledger with the view:
   ```sql
   SELECT item_id, warehouse_id, SUM(quantity) FROM stock_ledger GROUP BY 1,2;
   SELECT * FROM v_stock_on_hand WHERE item_id = '<id>';
   SELECT * FROM v_stock_available WHERE item_id = '<id>';
   ```
2. Confirm there is no missing historical movement. The trigger is the last line of defence; a legitimate movement should never make the sum negative. If it does, an earlier bug wrote an unbalanced row.
3. Do **not** delete ledger rows. Create a compensating `stock_adjustment` with a reason, requested by warehouse and approved by a different finance officer.
4. Record the incident, affected batches and any dispatches that used the stock.

## Duplicate goods receipt

Symptom: two receipts posted for the same purchase order line.

1. Receipt posting is state-guarded (`DRAFT → POSTED`). A duplicate usually means two distinct receipts were created.
2. Query `goods_receipts` for the PO and compare created timestamps and `created_by`.
3. If stock was double-booked, raise a compensating adjustment for the excess and notify procurement.
4. Check whether the client retried without an idempotency key; add one on the client and keep the state guard.

## Work order release cannot reserve

1. `GET /work-orders/:id/requirements` shows required vs available per component.
2. Check active reservations from other work orders:
   ```sql
   SELECT item_id, SUM(quantity) FROM stock_reservations
   WHERE status = 'ACTIVE' GROUP BY item_id;
   ```
3. Check held lots (`batches.quality_status IN ('QUALITY_HOLD','REJECTED')`) — held stock is not available.
4. If available stock is genuinely short, expedite a purchase order or reduce planned quantity. Do not manually insert reservations.

## Quality hold blocks dispatch

1. `GET /inventory/batches?status=QUALITY_HOLD` lists held lots.
2. Only a passing inspection or an explicit release moves a batch to `RELEASED`.
3. If a release was wrong, place the batch back on hold with a reason; the audit trail records both actions.
4. Never update `batches.quality_status` directly in SQL.

## Queue backlog or failing jobs

1. `docker compose logs worker` and check `job_executions`:
   ```sql
   SELECT job_name, status, COUNT(*) FROM job_executions
   WHERE created_at > now() - interval '1 day' GROUP BY 1,2 ORDER BY 1,2;
   SELECT * FROM job_executions WHERE status = 'FAILED' ORDER BY created_at DESC LIMIT 20;
   ```
2. Requeue recent failures: `npm run retry-jobs -w @supplysphere/api`.
3. If Redis is unavailable, the API keeps committing business transactions; enqueue failures are logged and skipped. Restore Redis, then replay the affected notifications from the records.
4. If a job is poison (always fails), inspect `error`, fix the handler, and requeue with a fresh idempotency key.

## Shipping webhook rejected

1. `401` means the HMAC signature did not match. Recompute over the raw body with the shared secret; do not re-serialise the JSON.
2. Confirm clocks are within tolerance if the payload includes a timestamp.
3. `202` with no state change may mean the event was already processed — check `webhook_events`.
4. If a dispatch is stuck in `SHIPPED`, the worker `sync-shipping-provider` job reconciles tracking; check its result.

## Analytics / MRP errors

1. `GET :8100/ready` checks the database connection.
2. `503 UPSTREAM_UNAVAILABLE` from `/analytics/*` means Express could not reach FastAPI within the timeout. Check the analytics container and `ANALYTICS_SERVICE_URL`.
3. MRP is read-only and idempotent; it is safe to retry.

## Database restore drill

1. `./scripts/backup.sh`
2. `./scripts/restore.sh <dump>` (stops API/worker, restores, migrates, restarts).
3. Verify `/ready`, a login, `v_stock_on_hand` totals and one batch traceability chain before reopening traffic.

## Escalation

1. Page the on-call platform engineer.
2. If stock integrity is in question, freeze dispatch and receipts, preserve logs, and open an incident record under `docs/incidents/`.
3. Communicate status, impact and next update time. Do not speculate on root cause before evidence.
