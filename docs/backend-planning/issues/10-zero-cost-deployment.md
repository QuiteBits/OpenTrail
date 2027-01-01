# Deploy the API and worker on the zero-cost MVP hosting setup

**Suggested label:** `enhancement`

## Goal
Deploy the MVP using Vercel + Render + Neon while targeting zero cost.

## Scope
- Frontend on Vercel.
- Express API on Render free web service.
- pg-boss workers run in the same process as the API; no paid background worker.
- Configure Neon connections and environment variables.
- Configure Redis-compatible cache/rate limiting only if a free instance is available; application correctness must not depend on it.
- Configure CORS, trusted origins and production cookies.
- Add health/readiness checks, startup/shutdown logs and a controlled migration procedure.
- Document deploy, OAuth callback and rollback steps.
- Verify cold start and wake-up behaviour.

## Constraints
Render free services sleep and have limited resources. No paid cron/background services if zero cost is a hard constraint. Redis is not durable. Re-check all provider free-tier quotas before launch. Never commit secrets.

## Acceptance criteria
- [ ] API deploys and starts on Render.
- [ ] Worker runs in the same process with safe concurrency.
- [ ] Migrations are applied in a controlled, repeatable way.
- [ ] OAuth callback and CORS work with the deployed frontend.
- [ ] Wake-up and delayed job processing are tested.
- [ ] Application remains correct when Redis is unavailable.
- [ ] Deployment and rollback are documented.
- [ ] Current provider free-tier limits are checked.
