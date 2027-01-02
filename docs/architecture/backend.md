# OpenTrail Backend Architecture

**Status:** Accepted MVP direction; version-specific compatibility and provider limits must be verified during implementation.

## 1. Goals

Build a small, maintainable backend for discovering open-source projects and contribution opportunities that match a developer's interests, skills and experience. Keep the initial deployment within a zero-cost target, accepting the availability and resource limits that come with free hosting.

## 2. Architecture decisions

| Area | Decision |
|---|---|
| Architecture | Modular monolith |
| Runtime and language | Node.js + TypeScript (strict mode) |
| HTTP framework | Express 5 |
| ORM | Prisma |
| Durable database | Neon PostgreSQL |
| Background jobs | pg-boss, backed by the same PostgreSQL database |
| Cache / rate limiting | Redis-compatible service, disposable state only |
| Frontend hosting | Vercel |
| Backend hosting | Render free web service |
| Initial worker topology | API and worker loops in the same Node.js process |
| Recommendation approach | Deterministic, explainable scoring |
| Repository data source | GitHub API, ingested and normalized into PostgreSQL |

## 3. Explicitly excluded from the MVP

- Separate API gateway
- Kafka
- DynamoDB or a second durable application database
- Microservices
- Dedicated paid background-worker or cron services
- LLM-based recommendations or a separate search cluster

These may be reconsidered only when measured requirements justify the added operational cost.

## 4. Component diagram

```mermaid
flowchart LR
    Browser[Browser / Frontend on Vercel] --> API[Express API on Render]
    API --> DB[(Neon PostgreSQL)]
    API --> Cache[(Redis-compatible cache)]
    API --> Jobs[pg-boss jobs in PostgreSQL]
    Jobs --> Worker[Worker loops in same Render process]
    Worker --> GitHub[GitHub API]
    Worker --> DB
    Worker --> Reco[Deterministic recommendation module]
    Reco --> DB
```

Redis is optional for correctness. If it is unavailable, requests should continue using PostgreSQL and normal rate-limit fallbacks; cache misses must never change durable application state.

## 5. Main flows

### Authentication

1. Browser starts GitHub OAuth.
2. Express validates OAuth state and exchanges the authorization code server-side.
3. Backend resolves the GitHub identity using GitHub's stable user ID.
4. Backend creates or updates the local user and establishes an application-owned session.
5. User-specific endpoints authorize against the local user/session.

Use minimum OAuth scopes. Do not request repository write access for basic sign-in. Prefer secure, HTTP-only, SameSite cookies for browser sessions unless a demonstrated client requirement rules them out. Session persistence must not depend on Render's ephemeral filesystem.

### Repository ingestion

1. A worker calls the GitHub API using bounded pagination and rate-limit-aware requests.
2. It validates and normalizes repository metadata and contribution signals.
3. It upserts records into PostgreSQL using GitHub's stable repository ID.
4. It records sync status and timestamps so stale or failed records can be retried.
5. Discovery requests read the local catalogue; they do not call GitHub synchronously.

A repository's popularity is not evidence that it is beginner-friendly. Contribution readiness must use actual signals such as issue labels and project metadata, with their observation times.

### Recommendations

1. User preferences and catalogue data are loaded from PostgreSQL.
2. Hard eligibility filters run before ranking.
3. A deterministic scoring function ranks eligible projects.
4. Results include short explanations of matching factors.
5. Refresh work runs asynchronously; recommendation results may be eventually consistent.

### Background jobs

Use pg-boss for ingestion, repository synchronization and recommendation refresh. Payloads should contain identifiers, not large copied records. Handlers must be idempotent and use bounded retries, backoff, expiry and retention.

Before relying on atomic enqueueing with application writes, prove the selected pg-boss version's supported Prisma transaction integration with an integration test. If it cannot share the transaction, use a PostgreSQL outbox or another explicitly safe enqueue boundary.

## 6. Deployment and free-tier limitations

- Vercel hosts the frontend.
- Render's free web service hosts the Express API and worker loops in one process.
- Neon PostgreSQL is the durable source of truth and pg-boss storage.
- Redis is only for disposable cache and rate limiting.

The Render free service can sleep after inactivity. When it sleeps, worker processing stops and pending jobs wait until the service wakes. This is acceptable only for non-urgent MVP work where several minutes of delay is acceptable. It is not an always-on worker guarantee and must not be represented as such.

Keep worker concurrency and polling conservative because API and workers share the same limited process memory and CPU. Re-check current provider limits before deployment; free plans and quotas can change.

For Neon, use an appropriate pooled connection for normal application queries and a direct connection for migrations. Do not rely on PostgreSQL LISTEN/NOTIFY through transaction pooling. Validate pg-boss polling and connection behaviour against the chosen Neon endpoint and library versions.

## 7. Data ownership and consistency

- PostgreSQL stores users, identity mappings, preferences, repositories, bookmarks and recommendation results.
- PostgreSQL is the source of truth for durable state.
- Bookmarks and preference updates are strongly consistent.
- Recommendation refresh and result availability may be eventually consistent.
- Redis data is disposable and can be reconstructed.
- pg-boss owns its queue schema; do not create a parallel custom queue implementation.

## 8. Initial API surface

This is the planned MVP surface. `GET /health`, the OAuth/session endpoints (`GET /api/v1/auth/github`, `GET /api/v1/auth/github/callback`, `GET /api/v1/users/me`, `POST /api/v1/auth/logout`), the discovery endpoints (`GET /api/v1/projects`, `GET /api/v1/projects/:id`), the preferences/bookmarks endpoints (`GET`/`PATCH /api/v1/preferences`, `GET`/`POST /api/v1/bookmarks`, `DELETE /api/v1/bookmarks/:repositoryId`), and the recommendation endpoints (`GET /api/v1/recommendations`, `POST /api/v1/recommendations/refresh`) are implemented; the remaining endpoints are not implemented yet and must not be described as available until their respective issues land.

- `GET /health`
- `GET /api/v1/users/me`
- OAuth start/callback and `POST /api/v1/auth/logout`
- `GET /api/v1/projects`
- `GET /api/v1/projects/:id`
- `GET /api/v1/preferences`
- `PATCH /api/v1/preferences`
- `GET /api/v1/bookmarks`
- `POST /api/v1/bookmarks`
- `DELETE /api/v1/bookmarks/:repositoryId`
- `GET /api/v1/recommendations`
- `POST /api/v1/recommendations/refresh` (asynchronous; return `202 Accepted`)

Keep request validation and response DTOs explicit. Bound pagination and never expose internal database records wholesale.

## 9. Engineering constraints

- Strict TypeScript; validate all external input at runtime.
- Controllers handle HTTP concerns; services own business rules; persistence access stays out of controllers.
- Avoid generic abstractions until there are multiple real use cases.
- Use database constraints as the final guard for uniqueness and ownership invariants.
- Never log secrets, OAuth codes, session tokens or full sensitive headers.
- Use bounded timeouts, retries and concurrency for external API calls and jobs.
- Gracefully stop HTTP intake and workers during process shutdown.
- Apply migrations in a controlled deployment step, not independently in every worker startup.

## 10. Validation items

1. Confirm exact Node.js, Express, Prisma and pg-boss versions are mutually compatible.
2. ~~Verify pg-boss + Prisma transaction integration, or implement an outbox.~~ **Proven during implementation:** pg-boss v12's `db` hook accepts an `executeSql` adapter over a Prisma transaction client; commit/rollback atomicity is integration-tested, so no outbox is needed for recommendation refresh.
3. Verify pg-boss polling and connection behaviour with Neon pooling. (Mitigation in place: pg-boss uses the direct connection with `useListenNotify: false` and polling; live Neon verification remains a deployment step.)
4. Measure memory use and worker concurrency within Render's free instance limits.
5. Confirm current Render, Neon and Redis-compatible free-tier quotas before deployment.
6. Confirm OAuth callback, cookie and CORS behaviour on the deployed Vercel domain.

## 11. Non-goals

The MVP does not promise always-on background processing, instant recommendation refresh, large-scale search infrastructure, multi-region availability, or production-grade capacity for an unspecified number of concurrent users. Those claims require measurement and a hosting plan that supports them.
