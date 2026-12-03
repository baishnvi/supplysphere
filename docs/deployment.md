# Deployment guide

## Environments

| Environment | Purpose | Data | TLS |
| --- | --- | --- | --- |
| Local | development and demos | synthetic seed | no (localhost) |
| Staging | release candidate and evaluator review | synthetic, resettable | required |
| Production-like | assessment deployment | synthetic only | required |

All environments use the same images and environment contract. Differences are values supplied through the secret store, not code branches.

## Required environment variables

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string; use a private hostname |
| `REDIS_URL` | Redis connection string; private network |
| `QUEUE_ENABLED` | `true` in deployed environments |
| `JWT_ACCESS_SECRET` | >= 32 random chars, unique per environment |
| `JWT_REFRESH_SECRET` | >= 32 random chars, different from the access secret |
| `INTERNAL_SERVICE_TOKEN` | shared only by API and analytics |
| `SHIPPING_WEBHOOK_SECRET` | HMAC secret shared with the carrier sandbox |
| `WEB_PUBLIC_URL` | exact browser origin for CORS |
| `COOKIE_SECURE` | `true` behind HTTPS |
| `ANALYTICS_SERVICE_URL` | `http://analytics:8100` in Compose |
| `SEED_DEMO_DATA` | `false` outside local demos |

Generate secrets with `openssl rand -hex 32`. Never commit the resulting values.

## Compose deployment (staging)

1. Provision a Linux host with Docker Engine 26+ and Compose v2.
2. Create `/opt/supplysphere`, clone the repository, and create `.env` from `.env.example`.
3. Fill `.env` from the secret store. Set `COOKIE_SECURE=true` and the public `WEB_PUBLIC_URL`.
4. Put a TLS-terminating load balancer in front of port 8080, or mount certificates into Nginx and listen on 443.
5. Run:

```bash
cd /opt/supplysphere
docker compose up -d --build
./scripts/smoke-test.sh
```

6. Confirm `/ready` reports database up and `docker compose ps` shows healthy services.
7. Confirm PostgreSQL and Redis have **no published host ports**. The Compose file only publishes Nginx on 8080.

## Publishing images

CI publishes SHA-tagged and `latest` images to GHCR after tests pass:

```text
ghcr.io/<owner>/supplysphere-api:<sha>
ghcr.io/<owner>/supplysphere-worker:<sha>
ghcr.io/<owner>/supplysphere-web:<sha>
ghcr.io/<owner>/supplysphere-analytics:<sha>
```

A host can pull the SHA tag and run the same Compose topology. Do not deploy `latest` unattended.

## Controlled migrations

1. Take a backup (`./scripts/backup.sh`).
2. Apply migrations as a separate step:

```bash
docker compose run --rm --no-deps api sh -c 'node apps/api/dist/scripts/migrate.js'
```

3. If the migration is additive, start the new application revision.
4. If it is destructive, use a two-release expand/contract sequence:
   - release A: add new columns/tables, write both old and new shapes
   - backfill and verify
   - release B: stop writing the old shape, remove it in a later release
5. Verify `/ready`, a login, a stock balance and the audit trail.

The migration runner stores a SHA-256 checksum per file. It refuses to start if a previously applied migration changed.

## Backups and restore

```bash
./scripts/backup.sh                        # custom-format dump in ./backups
./scripts/restore.sh backups/supplysphere-20261203T050000Z.dump
```

- Backups run with `pg_dump --format=custom`.
- Retention defaults to 14 days.
- Store copies off-host/object storage in a real deployment; the local folder is only a demonstration.
- Test a restore at least monthly and after schema changes.
- The restore script stops API/worker, restores with `--clean --if-exists`, re-runs migrations, then restarts services.
- After restore, verify a known batch traceability chain and the ledger sum against `v_stock_on_hand`.

## Monitoring

| Signal | Endpoint / source |
| --- | --- |
| API liveness | `GET /health` |
| API readiness | `GET /ready` (database) |
| Worker liveness/readiness | worker port 4200 `/health`, `/ready` |
| Analytics health/readiness | analytics port 8100 `/health`, `/ready` |
| API metrics | `GET /metrics` (request count, status classes, latency) |
| Worker metrics | worker port 4200 `/metrics` |
| Job failures | `job_executions` where `status = 'FAILED'` |
| Webhook failures | `webhook_events.processing_error` |
| Audit trail | `/api/v1/dashboard/audit` |

Recommended alerts:

- `/ready` non-200 for 2 minutes
- API 5xx rate > 2% for 5 minutes
- `job_executions` failed count > 5 in 15 minutes
- queue depth growing for 15 minutes
- database connection saturation or disk > 80%
- backup age > 26 hours

## Rollback

1. Stop traffic at the load balancer.
2. Redeploy the previous image SHA.
3. If a destructive migration shipped, restore the pre-deploy dump before starting the old code.
4. Run the smoke test and verify stock totals.
5. Record the incident and timeline.

## Security checklist

- [ ] HTTPS only; HSTS at the edge
- [ ] database and Redis not reachable from the internet
- [ ] secrets from a secret manager, not `.env` in Git
- [ ] `COOKIE_SECURE=true`
- [ ] supplier API keys and webhook secret rotated
- [ ] least-privilege database user for the app
- [ ] container images scanned and pinned by digest
- [ ] backups encrypted at rest and restore-tested
- [ ] audit retention configured
- [ ] log redaction verified (`authorization`, `cookie`, passwords, tokens)
