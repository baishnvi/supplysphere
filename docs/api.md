# API guide

The machine-readable contract is [`openapi.yaml`](../openapi.yaml). Running instances expose:

- `GET /api/v1/openapi.yaml`
- `GET /api/v1/docs` (Redoc)
- Postman collection: `postman/SupplySphere.postman_collection.json`

Base URL local: `http://localhost:4100/api/v1`.

## Authentication

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/auth/login` | POST | verify credentials, return access token, set refresh cookie |
| `/auth/refresh` | POST | rotate refresh token and return a new access token |
| `/auth/logout` | POST | revoke the current refresh token |
| `/auth/logout-all` | POST | increment token version, revoke every session |
| `/auth/me` | GET | current profile and scope |
| `/auth/change-password` | POST | change password and revoke sessions |

Access tokens are HS256 JWTs, valid for 15 minutes by default. They carry `sub`, `role`, `plantId`, `warehouseId`, `supplierId`, `approvalLimit` and `tokenVersion`. The API loads the user on each request and rejects a token whose version no longer matches, so logout-all and password changes take effect immediately.

Refresh tokens:

- random 256-bit values, stored only as SHA-256 hashes
- httpOnly, SameSite=Lax cookie scoped to `/api/v1/auth`
- rotated on every refresh; reuse of a rotated token revokes the family
- `Secure` when `COOKIE_SECURE=true`

### Authorization

Authorization is enforced on the server, never in the UI alone. Role checks are combined with resource-scope checks:

- **Plant**: planners, warehouse operators and quality inspectors are limited to their assigned plant.
- **Warehouse**: warehouse-bound roles cannot read or mutate another warehouse's stock.
- **Supplier**: supplier users can only see their own purchase orders, receipts, batches and quality results.
- **Approval limits**: a purchase order approver must have a limit greater than or equal to the order total and must not be the creator.
- **Adjustments**: the requester cannot approve their own adjustment; a distinct finance officer is required.

## Response format

Success:

```json
{
  "data": { "id": "…", "status": "RELEASED" },
  "meta": { "page": 1, "pageSize": 25, "total": 120, "totalPages": 5 }
}
```

Created resources use HTTP 201 with the same envelope. No-content operations use 204.

Error:

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Not enough available stock for RM-STEEL-01 (need 40, available 12)",
    "details": [{ "itemId": "…", "required": 40, "available": 12 }],
    "requestId": "5b0e3a4e-7f44-4a53-9f6a-2f31a5af5a9f"
  }
}
```

### Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Zod or business validation failed; `details` contains field errors |
| `UNAUTHORIZED` | 401 | missing, expired or revoked credentials |
| `FORBIDDEN` | 403 | role, plant, warehouse or supplier scope denied |
| `NOT_FOUND` | 404 | resource does not exist or is outside the caller's scope |
| `CONFLICT` | 409 | invalid state transition |
| `INSUFFICIENT_STOCK` | 409 | reservation, issue or dispatch exceeds available stock |
| `DUPLICATE_REQUEST` | 409 | idempotency key reused with a different payload |
| `RATE_LIMITED` | 429 | login or general rate limit exceeded |
| `UPSTREAM_UNAVAILABLE` | 502/503 | planning service or sandbox provider unavailable |
| `INTERNAL_ERROR` | 500 | unexpected failure; details are logged, never returned |

Every response carries `x-request-id`. Send your own `x-request-id` to trace a user action through Nginx, Express, PostgreSQL and the worker.

## Pagination and filtering

List endpoints accept:

| Parameter | Default | Notes |
| --- | --- | --- |
| `page` | 1 | 1-based |
| `pageSize` | 25 | max 100 |
| `q` | — | case-insensitive search where supported |
| `status` | — | module enum |
| `warehouseId`, `itemId`, `supplierId` | — | scoped filters |
| `from`, `to` | — | analytics date window (`YYYY-MM-DD`) |

Unknown query parameters are rejected by the validation layer, which keeps contracts explicit.

## Idempotency

| Operation | Key location |
| --- | --- |
| purchase order create | `idempotencyKey` body field or `Idempotency-Key` header |
| goods receipt create | same |
| dispatch create | same |
| shipping label | `Idempotency-Key` sent to the sandbox |
| MRP / forecast | `idempotencyKey` body field |

Repeating a request with the same key and payload returns the stored result. Reusing a key with a different payload returns `409 DUPLICATE_REQUEST`. State-guarded transitions (post, release, ship) are also safe to retry.

## Endpoint map

### Procurement

| Method | Path | Roles |
| --- | --- | --- |
| GET | `/suppliers`, `/suppliers/:id` | admin, procurement, finance; supplier sees own |
| POST/PATCH | `/suppliers` | admin, procurement |
| GET | `/purchase-orders`, `/purchase-orders/:id` | admin, procurement, finance, warehouse, supplier (own) |
| POST | `/purchase-orders` | admin, procurement |
| POST | `/purchase-orders/:id/submit` | admin, procurement |
| POST | `/purchase-orders/:id/approve` | admin, procurement with sufficient limit, not creator |
| POST | `/purchase-orders/:id/acknowledge` | supplier (own), admin |
| GET | `/goods-receipts`, `/goods-receipts/:id` | admin, procurement, warehouse, finance |
| POST | `/goods-receipts` | admin, warehouse |
| POST | `/goods-receipts/:id/post` | admin, warehouse |

### Inventory

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/inventory/balances` | on-hand, held, reserved, available |
| GET | `/inventory/ledger` | immutable movements |
| GET | `/inventory/batches` | batch register |
| GET | `/inventory/traceability/:batchId` | forward/backward trace |
| GET/POST | `/inventory/adjustments` | controlled correction request |
| POST | `/inventory/adjustments/:id/approve` | independent finance approval |
| POST | `/inventory/adjustments/:id/reject` | reject with reason |

### Manufacturing

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/boms` | list/create draft BOM |
| GET/PUT/DELETE | `/boms/:id` | detail/edit/delete draft |
| POST | `/boms/:id/validate` | circular reference and UOM checks |
| POST | `/boms/:id/activate` | activate and obsolete previous version |
| GET/POST | `/work-orders` | list/create |
| GET | `/work-orders/:id` | detail, reservations, issues, events, lots |
| GET | `/work-orders/:id/requirements` | calculate requirements without reserving |
| POST | `/work-orders/:id/release` | reserve components |
| POST | `/work-orders/:id/issue-materials` | consume stock |
| POST | `/work-orders/:id/start` | in progress |
| POST | `/work-orders/:id/complete` | output lot on quality hold |
| POST | `/work-orders/:id/hold` / `resume` / `cancel` | state control |

### Quality and dispatch

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/quality/inspections` | list/request inspection |
| GET | `/quality/inspections/:id` | inspection detail |
| POST | `/quality/inspections/:id/complete` | record verdict |
| POST | `/quality/batches/:batchId/hold` | hold lot |
| POST | `/quality/batches/:batchId/release` | release lot |
| GET/POST | `/dispatches` | list/create |
| GET | `/dispatches/:id` | detail and tracking |
| POST | `/dispatches/:id/ready` | validate stock |
| POST | `/dispatches/:id/ship` | consume ledger, request label |
| POST | `/dispatches/:id/delivered` | close shipment |
| POST | `/dispatches/:id/cancel` | cancel before ship |

### Planning and reporting

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/analytics/mrp` | explode BOMs, net stock, safety and open orders |
| POST | `/analytics/forecast` | moving average or exponential smoothing |
| GET | `/analytics/capacity` | weekly utilisation |
| GET | `/analytics/shortages` | below reorder point |
| GET | `/analytics/supplier-performance` | scorecards |
| GET | `/analytics/inventory-aging` | age buckets and oldest lots |
| GET | `/analytics/production-yield` | yield trend |
| GET | `/analytics/order-fulfillment` | purchase/dispatch fulfilment |
| GET | `/analytics/downtime` | held work order duration |
| GET | `/dashboard` | role-scoped dashboard |
| GET | `/dashboard/audit` | audit trail (admin/finance) |

### Integrations and operations

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/integrations/imports/items` | multipart CSV, atomic |
| GET | `/integrations/exports/stock.csv` | stock export |
| POST | `/integrations/suppliers/:id/sync` | sandbox supplier sync |
| POST | `/integrations/mock-shipping/labels` | API-key protected sandbox |
| POST | `/integrations/webhooks/shipping` | HMAC-SHA256 signed |
| GET | `/health` | liveness (not under `/api/v1` prefix) |
| GET | `/ready` | database readiness |
| GET | `/metrics` | Prometheus text metrics |

## Examples

### Login and call an endpoint

```bash
TOKEN=$(curl -sS -X POST http://localhost:4100/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"admin@supplysphere.io","password":"Password123!"}' \
  | jq -r '.data.accessToken')

curl -sS http://localhost:4100/api/v1/inventory/balances \
  -H "authorization: Bearer $TOKEN" | jq
```

### Release a work order

```bash
curl -sS -X POST http://localhost:4100/api/v1/work-orders/$WO_ID/release \
  -H "authorization: Bearer $TOKEN" | jq '.data.status'
```

### Signed shipping webhook

```bash
BODY='{"dispatchNumber":"DSP-20261203-0001","event":"DELIVERED","occurredAt":"2026-12-03T10:00:00Z"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SHIPPING_WEBHOOK_SECRET" -hex | sed 's/^.* //')
curl -sS -X POST http://localhost:4100/api/v1/integrations/webhooks/shipping \
  -H 'content-type: application/json' \
  -H "x-webhook-signature: $SIG" \
  -d "$BODY"
```

## Versioning

The URL prefix `/api/v1` is the compatibility boundary. Additive fields are non-breaking. Removing or changing a field requires a new version. The OpenAPI file is reviewed in the same pull request as contract changes.
