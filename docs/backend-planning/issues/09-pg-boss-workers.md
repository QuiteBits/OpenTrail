# Add pg-boss background jobs and worker lifecycle

**Suggested label:** `enhancement`

## Goal
Run ingestion, repository sync and recommendation refresh asynchronously using pg-boss backed by Neon PostgreSQL.

## Scope
- Add pg-boss and configure it against Neon PostgreSQL.
- Verify selected version compatibility with Node.js, PostgreSQL and Prisma.
- Prove whether enqueueing can share a Prisma transaction. If not, implement a PostgreSQL outbox or another safe enqueue boundary.
- Define typed/versioned payloads containing identifiers, not large objects.
- Register ingestion, repository-sync and recommendation-refresh workers.
- Use conservative concurrency and polling for the Render free instance.
- Configure bounded retry/backoff, expiry, failure handling and retention.
- Make handlers idempotent; coalesce repeated recommendation refreshes per user where practical.
- Implement graceful shutdown.

## Deployment constraint
API and workers initially share one Render free web-service process. It can sleep; jobs may wait until wake-up. Several minutes' latency is acceptable for this MVP. Do not claim always-on processing.

## Acceptance criteria
- [ ] Jobs enqueue and process against Neon.
- [ ] Startup/shutdown are deterministic.
- [ ] Concurrency and polling are configurable and conservative.
- [ ] Retries are bounded and failures observable.
- [ ] Duplicate delivery does not corrupt state or duplicate side effects.
- [ ] Atomic enqueue is integration-tested, or an outbox is implemented.
- [ ] Jobs resume after process restart/wake-up.
- [ ] Tests cover success, retry, duplicate delivery and shutdown.
- [ ] Queue limitations are documented.
