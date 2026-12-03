# Security policy

## Supported versions

Only the latest `main` build is supported. Assessment and demo deployments use synthetic data.

## Reporting a vulnerability

Do not open a public issue. Email the platform owner with:

- affected endpoint or screen
- reproduction steps
- impact (data exposure, authorization bypass, stock manipulation)
- suggested remediation

You should receive an acknowledgement within two working days. Please allow time for a fix before disclosure.

## Secret handling

- Real secrets belong in the deployment secret store, never in Git.
- The repository contains only `.env.example` placeholders and Compose development defaults.
- Rotate `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SERVICE_TOKEN`, `SHIPPING_WEBHOOK_SECRET`, database passwords and supplier API tokens before any shared deployment.
- Access tokens are short lived. Refresh tokens are rotated, hashed at rest and scoped to `/api/v1/auth`.
- Supplier sandbox endpoints require `x-api-key`; shipping webhooks require a timing-safe HMAC-SHA256 signature.

## Reporting data-integrity issues

Treat any unexplained change to `stock_ledger`, `stock_reservations`, batch quantities or ledger references as a production incident. Follow `docs/runbook.md`, preserve logs, and do not delete audit rows.
