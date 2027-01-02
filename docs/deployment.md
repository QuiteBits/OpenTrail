# Deployment runbook (zero-cost MVP)

Target topology: frontend on Vercel, Express API + pg-boss workers in one Render free web service, Neon PostgreSQL as the only durable database. Redis is **not** used; correctness never depends on it. Render free services sleep when idle — queued jobs wait until the next wake-up, which is acceptable for this MVP and must not be represented as always-on processing.

> Provider free-tier limits change frequently. Re-check current Render, Neon, and (if ever added) Redis-compatible quotas on the day of deployment; do not rely on limits recorded elsewhere.

## 1. Neon PostgreSQL

1. Create the project/database.
2. Copy two connection strings:
   - **Pooled** endpoint → `DATABASE_URL` (application queries).
   - **Direct** endpoint → `DIRECT_URL` (Prisma migrations and pg-boss; pg-boss polling/advisory locking and migrations must not run through transaction pooling).
3. Ensure TLS as required by the endpoint (`sslmode=require` in the connection string when applicable).

## 2. Apply migrations (controlled step)

Migrations are applied **outside** the running service — never implicitly at every startup:

```bash
cd server
DATABASE_URL=<direct-url> DIRECT_URL=<direct-url> npm run db:deploy
DATABASE_URL=<direct-url> DIRECT_URL=<direct-url> npm run db:status
```

Run this before deploying a revision that adds migrations (for example from a maintainer machine or CI with the direct connection string available as a secret). Re-running is safe: applied migrations are skipped.

## 3. Render API service

The repository ships `render.yaml` (blueprint): free web service, build `cd server && npm ci --include=dev && npm run db:generate && npm run build` (dev dependencies are required to compile, and the Prisma client is generated explicitly rather than relying on install scripts), start `cd server && npm start`, health check `GET /health`. Import the blueprint or create the service manually with those commands, then set the `sync: false` variables in the Render dashboard:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon pooled connection string |
| `DIRECT_URL` | Neon direct connection string (also used by pg-boss) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | OAuth app credentials |
| `GITHUB_REDIRECT_URI` | `https://<render-domain>/api/v1/auth/github/callback` |
| `GITHUB_TOKEN` | Optional; raises GitHub API limits for ingestion |
| `APP_BASE_URL` | Frontend URL to redirect to after login (optional) |
| `CORS_ALLOWED_ORIGINS` | Comma-separated frontend origin(s), e.g. `https://<frontend-domain>` |
| `SESSION_COOKIE_SAMESITE` | `none` for the cross-domain Vercel↔Render setup (blueprint default); `lax` only when the frontend and API share a site |
| `SESSION_COOKIE_SECURE` | `true` in production (enforced in production regardless) |

`GET /health` is a liveness check only: it intentionally does not open a database connection, so a healthy response does not prove database reachability. Check application logs for worker/database startup errors.

## 4. GitHub OAuth app

Register the redirect URI exactly as `https://<render-domain>/api/v1/auth/github/callback` (matching `GITHUB_REDIRECT_URI`). Request only the `read:user` scope (the application does this itself).

## 5. Frontend (Vercel, when it exists)

- Point API calls at the Render origin.
- Add its exact origin to `CORS_ALLOWED_ORIGINS` (credentials mode requires an echo of that origin, never `*`).
- With `SESSION_COOKIE_SAMESITE=none`, cookies are `Secure; HttpOnly; SameSite=None` and will be sent on cross-site credentialed fetches. The OAuth state cookie also uses these attributes.

## 6. Rollback

1. In Render, redeploy the previous commit (or roll back to the previous deploy from the service Events page).
2. If the rolled-back revision is incompatible with migrations applied since, restore the database from a Neon backup/branch point taken before the migration — application rollback alone cannot undo applied migrations.
3. Re-check `/health` and logs; queued pg-boss jobs from newer code remain in PostgreSQL and will be retried by handlers that understand their payload versions. Treat unknown payloads as a reason to restore the matching code revision first.

## 7. Initial catalogue ingestion

A fresh database has an empty catalogue: startup registers workers and a daily 06:00 UTC ingestion schedule, but the first run happens at the next scheduled time. Populate the catalogue immediately after the first successful deploy by running the ingestion runner once with the same database configuration as the service (for example from a maintainer machine with `DATABASE_URL`/`DIRECT_URL` set to the Neon endpoints, or via Render's shell if available):

```bash
cd server
npm ci --include=dev
npm run ingest:prod
```

The command exits nonzero if any repository failed or GitHub rate-limited the run. Verify with `GET /api/v1/projects` that successfully synced repositories are returned before proceeding; an empty result here means ingestion has not completed yet. Thereafter the daily schedule keeps the catalogue fresh, and `npm run ingest:prod` remains the manual repair path.

## 8. Wake-up verification

After deployment: call `GET /health` (cold start may take a minute on the free plan), sign in via GitHub, trigger a recommendation refresh, and confirm the run completes. Then let the service sleep and confirm a queued job completes after the next wake-up rather than immediately.
