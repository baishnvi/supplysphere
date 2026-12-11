# Deploying SupplySphere on Render

This guide deploys the full application to [Render](https://render.com) with the
free plan:

| Render resource | Purpose |
| --- | --- |
| `supplysphere-db` | PostgreSQL 16 system of record |
| `supplysphere-redis` | Redis-compatible Key Value (queue/cache) |
| `supplysphere-api` | Express API + SQL migrations + demo seed |
| `supplysphere-analytics` | FastAPI planning and analytics service |
| `supplysphere-web` | Next.js frontend |

The browser talks to the Next.js origin. Next.js proxies `/api/v1/*` to the API
service, so the refresh cookie stays first-party (`SameSite=Strict`) and CORS is
not involved.

```text
Browser
  │  https://supplysphere-web.onrender.com
  ▼
Next.js web service ──/api/v1 proxy──► Express API ──► PostgreSQL
                                            │
                                            └──────► FastAPI analytics
```

## 1. Push the deployment files

The repository must contain `render.yaml` at its root. From the project folder:

```bash
git status
git add render.yaml .node-version services/analytics/.python-version \
  apps/web/package.json apps/web/next.config.mjs apps/web/lib/api.ts \
  apps/web/vercel.json docs/render-deploy.md
git commit -m "chore: add Render deployment blueprint"
git push origin main
```

## 2. Create the Blueprint on Render

1. Open <https://dashboard.render.com/blueprints>.
2. Select **New Blueprint** / **New +** → **Blueprint**.
3. Connect GitHub if asked and select `baishnvi/supplysphere`.
4. Keep the branch `main` and the Blueprint path `render.yaml`.
5. Click **Apply**.

Render creates the database, Key Value instance and three web services. The
first deploy usually takes 5–15 minutes because npm dependencies and the
Next.js build are not cached yet.

Generated secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
`INTERNAL_SERVICE_TOKEN`, `SHIPPING_WEBHOOK_SECRET`) are created automatically.
You do not need to type them.

## 3. Check the URLs

After the Blueprint sync finishes, open each service and confirm its URL:

- API: `https://supplysphere-api.onrender.com/ready`
- Analytics: `https://supplysphere-analytics.onrender.com/health`
- Web: `https://supplysphere-web.onrender.com/login`

The expected response from `/ready` is:

```json
{ "status": "ready", "database": "up" }
```

If Render gave a service a different subdomain, update these three values in
`render.yaml`, commit and push. Render re-syncs the Blueprint automatically:

- `API_PROXY_URL` on `supplysphere-web`
- `WEB_PUBLIC_URL` on `supplysphere-api`
- `ANALYTICS_SERVICE_URL` on `supplysphere-api`

## 4. Sign in

Open `https://supplysphere-web.onrender.com/login`.

| Account | Email | Password |
| --- | --- | --- |
| Administrator | `admin@supplysphere.io` | `Password123!` |
| Procurement | `procurement@supplysphere.io` | `Password123!` |
| Warehouse | `warehouse@supplysphere.io` | `Password123!` |
| Planner | `planner@supplysphere.io` | `Password123!` |
| Quality | `quality@supplysphere.io` | `Password123!` |

Change the demo passwords before sharing the URL publicly. Update
`SEED_ADMIN_PASSWORD` / `SEED_USER_PASSWORD` in `render.yaml` (or in the Render
dashboard) and redeploy.

## 5. Keep the existing Vercel frontend (optional)

You can keep using `https://supplysphere-zeta.vercel.app` while Render hosts the
backend. The repository now contains `apps/web/vercel.json`, which rewrites
`/api/v1/*` to the Render API, and `apps/web/lib/api.ts` defaults to the relative
`/api/v1` path in production builds.

1. In Vercel, open the project → **Settings** → **Environment Variables**.
2. Set `NEXT_PUBLIC_API_URL` to `/api/v1` for Production (or delete it and let
   the new default apply).
3. If the Vercel **Root Directory** is `apps/web`, `apps/web/vercel.json` is
   picked up automatically.
4. Redeploy the project so the new client bundle and rewrite are used.

Because the browser calls the Vercel origin, the refresh cookie is first-party
there too.

## 6. Optional: background worker (paid plan only)

Render does not offer Free background workers, so the Blueprint sets
`QUEUE_ENABLED=false` and omits the worker. With that setting:

- purchase orders, receipts, stock, BOMs, work orders, quality and dispatch work
- `notify-*` / `sync-shipping-provider` jobs are skipped (the API logs
  “Queue disabled; job not enqueued”)
- `job_executions` rows for asynchronous jobs are not created

To enable the worker:

1. Uncomment the `supplysphere-worker` block at the bottom of `render.yaml`.
2. Change `QUEUE_ENABLED` on `supplysphere-api` to `"true"`.
3. Commit and push. The worker uses the `0.5c-512mb` paid plan (about US$7/month
   at the time of writing).

## Manual setup without a Blueprint

Use this only if you prefer creating resources one by one. Create them in the
same region (`oregon`) so the internal connection strings work.

1. **Postgres** → New → Postgres → name `supplysphere-db`, PostgreSQL 16, Free.
2. **Key Value** → New → Key Value → name `supplysphere-redis`, Free,
   maxmemory policy `noeviction`, no external access.
3. **API** → New → Web Service → Node:
   - Build: `npm ci --include=dev --no-audit --no-fund && npm run build -w @supplysphere/api`
   - Start: `sh docker/api-entrypoint.sh`
   - Health check: `/ready`
   - Add the environment variables listed in `render.yaml` (use the Postgres
     internal connection string for `DATABASE_URL` and the Key Value internal
     URL for `REDIS_URL`).
4. **Analytics** → New → Web Service → Python:
   - Root directory: `services/analytics`
   - Build: `pip install -r requirements.txt`
   - Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Health check: `/health`
   - Add `DATABASE_URL` and the same `INTERNAL_SERVICE_TOKEN` as the API.
5. **Web** → New → Web Service → Node:
   - Build: `npm ci --include=dev --no-audit --no-fund && npm run build -w @supplysphere/web && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static`
   - Start: `node apps/web/.next/standalone/apps/web/server.js`
   - Health check: `/login`
   - Add `NEXT_PUBLIC_API_URL=/api/v1` and
     `API_PROXY_URL=https://<your-api-service>.onrender.com`.
6. Update the API's `WEB_PUBLIC_URL` and `ANALYTICS_SERVICE_URL` after the other
   services have URLs.

## Troubleshooting

**The web page loads but every API call fails with 404**

`API_PROXY_URL` is missing or wrong. Check the web service's environment and the
actual API URL, then redeploy.

**Login works, but refreshing the page signs the user out**

The browser is calling the API on a different origin, so the `SameSite=Strict`
refresh cookie is not sent. Use the same-origin proxy:
`NEXT_PUBLIC_API_URL=/api/v1` plus `API_PROXY_URL` (Render) or
`apps/web/vercel.json` (Vercel). Do not point `NEXT_PUBLIC_API_URL` directly at
`*.onrender.com`.

**First request after 15 minutes is slow or returns 502**

Free web services sleep after 15 minutes. The first request wakes them up
(about one minute). This is expected on the Free plan. The analytics page may
need one retry after a cold start.

**`/ready` returns `database: down`**

Check the API logs. The most common causes are a missing `DATABASE_URL` or a
Postgres instance that is still provisioning. Free Postgres expires 30 days
after creation; upgrade it to keep it permanently.

**The analytics page says the planning service is unavailable**

Open the analytics service's `/health` URL, then retry. Free analytics services
cold-start slowly. `ANALYTICS_TIMEOUT_MS` is set to 30000 and the API retries
twice.

**Render says no Free plan is available for a worker**

Background workers are paid-only. Leave the worker commented out (default) or
upgrade that one service to `0.5c-512mb`.
