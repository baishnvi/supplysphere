# Security

## Authorization matrix

Roles are coarse-grained; every request additionally enforces resource scope (plant, warehouse, supplier).

| Capability | ADMIN | PROCUREMENT | SUPPLIER | WAREHOUSE | PLANNER | QUALITY | FINANCE |
| --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| View all purchase orders | ✓ | ✓ | own | ✓ | — | — | ✓ |
| Create purchase order | ✓ | ✓ | — | — | — | — | — |
| Approve purchase order | ✓ | ✓ (limit, not creator) | — | — | — | — | — |
| Acknowledge purchase order | ✓ | — | own | — | — | — | — |
| Create/post goods receipt | ✓ | — | — | ✓ | — | — | — |
| View stock and batches | ✓ | ✓ | own lots | own plant | ✓ | ✓ | ✓ |
| Request stock adjustment | ✓ | — | — | ✓ | — | — | ✓ |
| Approve stock adjustment | ✓ | — | — | — | — | — | ✓ (not creator) |
| Manage BOM / work orders | ✓ | — | — | — | ✓ | — | — |
| Release / issue materials | ✓ | — | — | ✓ | ✓ | — | — |
| Inspect / release quality | ✓ | — | — | — | — | ✓ | — |
| Create / ship dispatch | ✓ | — | — | ✓ | ✓ | — | — |
| Run MRP / forecast | ✓ | ✓ | — | — | ✓ | — | ✓ |
| View audit trail | ✓ | — | — | — | — | — | ✓ |
| Manage users | ✓ | — | — | — | — | — | — |

Scope rules:

- `plant_id` limits planners, warehouse operators and quality inspectors.
- `warehouse_id` limits warehouse-bound users on stock, receipt, adjustment and dispatch routes.
- `supplier_id` limits supplier users to their own purchase orders, receipts, batches and inspections.
- Resource not in scope is returned as `404` (not `403`) where revealing existence would leak data.

## Authentication

- Access token: HS256 JWT, 15-minute default TTL, carries `tokenVersion`.
- Every authenticated request reloads the user and compares the token version. `logout-all` and password change revoke all tokens immediately.
- Refresh token: 256-bit random, stored as SHA-256 hash in `refresh_tokens`, rotated on every refresh, reuse revokes the family.
- Refresh cookie: `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`, `Secure` when `COOKIE_SECURE=true`.
- Login is rate limited and returns a generic `401` for unknown email, wrong password and inactive account.

## Input and output safety

- Every request body, query string and path parameter is parsed by a shared Zod schema; unknown query keys are rejected.
- Numeric quantities are validated as positive with explicit precision; UUIDs are validated before reaching SQL.
- SQL uses parameter placeholders; there is no string-concatenated user input in queries.
- Responses are JSON envelopes; CSV export escapes cells to avoid formula injection (`=`, `+`, `-`, `@` prefixed cells are quoted).
- Security headers: Helmet (CSP, HSTS in production, no-sniff, frame-deny) plus Next.js response headers.
- Error middleware returns a stable code and message; stack traces and SQL errors are logged, never returned.
- Pino redacts `authorization`, `cookie`, `password`, `token` and `refresh` fields.

## Secrets

| Secret | Use | Rotation |
| --- | --- | --- |
| `JWT_ACCESS_SECRET` | access token signing | per environment; on suspected leak |
| `JWT_REFRESH_SECRET` | refresh token signing/derivation | with access secret |
| `INTERNAL_SERVICE_TOKEN` | API → analytics auth | paired rotation |
| `SHIPPING_WEBHOOK_SECRET` | HMAC verification | shared with sandbox carrier |
| `POSTGRES_PASSWORD` | database auth | via secret store |

Only `.env.example` placeholders are committed. Compose defaults are development-only values and must be overridden before any shared deployment.

## Integrations

- Supplier sandbox endpoints require `x-api-key`; requests without a matching key get `401`.
- Shipping webhook verifies `x-webhook-signature` with a timing-safe HMAC-SHA256 comparison.
- Webhook events are deduplicated by `(source, event_id)` to make retries idempotent.
- Outbound calls use bounded timeouts and a small retry budget; failures never roll back committed business transactions.

## Threat model (selected)

| Threat | Mitigation |
| --- | --- |
| Stolen access token | short TTL, token-version revocation, `logout-all` |
| Refresh token theft | httpOnly path-scoped cookie, rotation, reuse detection |
| Horizontal privilege escalation | server-side role + plant/warehouse/supplier scope checks |
| Over-allocation of stock | advisory-lock reservations, deferred non-negative trigger |
| Replayed receipt or dispatch | state guards + idempotency keys |
| Forged carrier webhook | timing-safe HMAC verification + dedupe |
| CSV formula injection | cell escaping on export |
| Secret leakage in logs | Pino redaction and no secret logging |
| Dependency compromise | `npm audit`, gitleaks in CI, pinned lockfile |

## Reporting

See [`SECURITY.md`](../SECURITY.md) for the disclosure process. Do not open a public issue for a vulnerability.
