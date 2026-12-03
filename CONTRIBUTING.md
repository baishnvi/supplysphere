# Contributing

## Branching

| Branch | Purpose |
| --- | --- |
| `main` | release-ready, protected, CI required |
| `develop` | integration branch |
| `feat/<area>-<summary>` | feature work |
| `fix/<area>-<summary>` | bug fixes |
| `docs/<summary>` | documentation |

Rebase or merge `develop` before opening a pull request. Keep commits focused and use imperative messages, e.g. `feat(work-orders): reserve materials under advisory locks`.

## Pull requests

1. Fill the PR template, including domain impact and test evidence.
2. A pull request needs one approval. Inventory, ledger, migration and `.github/workflows` changes need a second reviewer from the owning team (see `.github/CODEOWNERS`).
3. CI must be green: API tests, web tests/build, worker build, analytics pytest, migration idempotency, container builds.
4. Do not merge with failing or skipped required checks.

## Code style

- TypeScript strict mode; no `any` in new code without a comment explaining why.
- Validate every external input with Zod at the route boundary.
- Keep SQL in the module that owns the table; use parameter placeholders.
- Wrap multi-write operations in `withTransaction`.
- Take row locks (`FOR UPDATE`) for state transitions and advisory locks for stock reservations.
- Emit audit records for privileged or stock-affecting actions.
- Return the standard `{data}` / `{error}` envelopes; use the error classes rather than ad-hoc responses.

## Migrations

- Add a new numbered file in `apps/api/migrations/`.
- Never edit an applied migration; the checksum guard blocks startup.
- Include indexes and constraints with the table change.
- For destructive changes, document expand/contract and backfill steps in the PR.
- Apply twice locally to confirm idempotency.

## Tests

Every change needs:

- one happy path
- one invalid-input case
- one authorization or boundary case
- one failure path

API tests run against real PostgreSQL. Do not mock the database for stock, reservation or ledger behaviour.

## Secrets

Never commit credentials, tokens or real connection strings. Use `.env.example` placeholders. If a secret is committed, rotate it immediately and remove it from history.

## Releases

1. CI publishes SHA-tagged images from `main`.
2. Deploy the SHA tag, never `latest`.
3. Run `scripts/smoke-test.sh` after deploy.
4. Record the release and any migration in the deployment log.
