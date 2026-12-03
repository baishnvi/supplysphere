# INC-2026-001 — Duplicate goods receipt posted stock twice

| Field | Value |
| --- | --- |
| Severity | Sev-2 (data integrity, contained) |
| Status | Resolved |
| Detected | 2026-11-18 09:14 UTC |
| Resolved | 2026-11-18 15:40 UTC |
| Affected | one purchase order, two raw-material lots |
| Data impact | 2 lots over-received by 40 units each, no dispatch affected |

> This is a simulated incident used as assessment evidence. Data is synthetic and the timeline is illustrative.

## Summary

A warehouse operator submitted a goods receipt, received a network timeout, and retried the form. The first request had committed but the response never reached the browser. The retry created a second receipt and posted it, so `stock_ledger` gained two positive movements for the same physical delivery. `v_stock_on_hand` therefore overstated the material.

## Timeline (UTC)

| Time | Event |
| --- | --- |
| 09:14 | Operator submits receipt; upstream proxy times out at 30 s. |
| 09:15 | Operator retries; second receipt posts successfully. |
| 09:16 | Low-stock alert for the same material clears unexpectedly. |
| 10:02 | Planner runs MRP and notices available stock exceeds the delivery paperwork. |
| 10:20 | Incident opened. Receipts and dispatch for the affected item frozen. |
| 10:45 | Ledger query confirms duplicate positive movements with distinct receipt IDs. |
| 11:30 | Root cause identified: no idempotency key on the receipt form and no state guard distinguishing a retried creation. |
| 13:10 | Compensating adjustment requested by warehouse, approved by finance. |
| 14:00 | Fix merged: mandatory idempotency key on create, state guard on post, regression tests. |
| 15:40 | Incident closed after ledger reconciliation and restore drill. |

## Root cause

1. **Client retry without idempotency.** The receipt form posted `POST /goods-receipts` and, on timeout, resubmitted. No `Idempotency-Key` was sent.
2. **No create-level dedupe.** The API created a new receipt header for each request. Posting was state-guarded (`DRAFT → POSTED`), but two independent drafts could each post.
3. **Timeout window.** The first transaction had already committed when the proxy gave up, which is exactly the case idempotency must cover.

## Fix

- Receipt creation now requires an idempotency key (`idempotencyKey` body field or `Idempotency-Key` header). The key and result are persisted; a repeat returns the original receipt.
- Posting is guarded with `SELECT ... FOR UPDATE` and a `DRAFT` status check, so a receipt cannot post twice even under concurrency.
- The web form generates a stable key per form session and reuses it across retries.
- Duplicate detection is covered by `procurement.test.ts → receives goods, updates stock and is idempotent on retry`.
- The same pattern was applied to purchase orders and dispatches.

## Detection gap

The double receipt was caught by a human comparing paperwork to MRP output, not by monitoring. Added: a reconciliation query in the daily ops checklist comparing receipts to purchase-order received quantities, and an alert when on-hand changes without a matching distinct reference.

## Corrective actions

| Action | Owner | Status |
| --- | --- | --- |
| Idempotency keys on receipt/PO/dispatch create | API | Done |
| Row-lock and state guard on posting | API | Done |
| Regression test for retry and concurrent post | QA | Done |
| Web form reuses key across retries | Web | Done |
| Daily receipt reconciliation check | Ops | Done |
| Backup/restore drill after correction | Platform | Done |

## Lessons

- Any mutating endpoint that a human can retry must be idempotent, not only state-guarded. State guards protect transitions; they do not protect creation.
- A proxy timeout is not a failed request. Assume the server committed.
- Compensating ledger entries, never deletion, are the correct correction for stock errors.
