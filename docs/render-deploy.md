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
  │  https://<your-web-service>.onrender.com
  ▼
Next.js web service ──/api/v1 proxy──► Express API ──► PostgreSQL
                                            │
                                            └──────► FastAPI analytics
```

Render assigns the actual `*.onrender.com` names; they often include a short
suffix because the plain names are already taken by other workspaces.

## 1. Push the deployment files

The repository must contain `render.yaml` at its root. From the project folder:

```bash
git status
git add render.yaml docs/render-deploy.md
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

The default `*.onrender.com` names are often already taken, so Render will
usually append a short suffix (for example
`https://supplysphere-web-a1b2.onrender.com`). You do **not** need to edit
`render.yaml`: the API's `ANALYTICS_SERVICE_URL` and the web service's
`API_PROXY_URL` are read automatically from each service's
`RENDER_EXTERNAL_URL`. `WEB_PUBLIC_URL` is intentionally left at its default
because the browser never calls the API cross-origin (Next.js proxies it).

After the Blueprint sync finishes, open each service in the Render Dashboard and
click its URL:

- API: `/ready` — expected body
  ```json
  { "status": "ready", "database": "up" }
  ```
- Analytics: `/health` — expected `"status": "ok"`
- Web: `/login` — the SupplySphere sign-in page

If `/ready` or `/health` fails, open the service's **Logs** tab first.

## 4. Sign in

Open the web service's URL from the Render Dashboard, then `/login`.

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
backend. `apps/web/lib/api.ts` already defaults to the relative `/api/v1` path in
production builds, and `apps/web/next.config.mjs` proxies `/api/v1/*` to
`API_PROXY_URL`.

1. Copy the API service's public URL from the Render Dashboard (for example
   `https://supplysphere-api-a1b2.onrender.com`).
2. In Vercel, open the project → **Settings** → **Environment Variables**.
3. Add `API_PROXY_URL` for Production with that API URL (no trailing slash).
4. Set `NEXT_PUBLIC_API_URL` to `/api/v1` for Production.
5. Redeploy the project so the new environment variables and client bundle are
   used.

Because the browser calls the Vercel origin, the refresh cookie is first-party
there too. If you later rename or recreate the Render API, update
`API_PROXY_URL` in Vercel and redeploy.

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
same region (`singapore` in `render.yaml`; any single region works) so the
internal connection strings work.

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
   - Start: `sh docker/web-entrypoint.sh`
   - Health check: `/login`
   - Add `NEXT_PUBLIC_API_URL=/api/v1`,
     `API_PROXY_URL=https://<your-api-service>.onrender.com`,
     `HOSTNAME=0.0.0.0`, and `PORT=10000`.
6. Set the API's `ANALYTICS_SERVICE_URL` to the analytics service URL (with
   `https://`). Optionally set `WEB_PUBLIC_URL` to the web service URL; it only
   affects direct cross-origin API calls, which the proxy avoids.

## Troubleshooting

**The web page loads but every API call fails with 404**

`API_PROXY_URL` is missing or wrong. Check the web service's environment and the
actual API URL, then redeploy.

**Login works, but refreshing the page signs the user out**

The browser is calling the API on a different origin, so the `SameSite=Strict`
refresh cookie is not sent. Use the same-origin proxy:
`NEXT_PUBLIC_API_URL=/api/v1` plus `API_PROXY_URL` (Render, or Vercel's
environment variables). Do not point `NEXT_PUBLIC_API_URL` directly at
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
