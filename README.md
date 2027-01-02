# OpenTrail

OpenTrail is an open-source discovery platform designed to help developers find interesting open-source projects and beginner-friendly contribution opportunities.

The goal is to make open-source development more accessible by connecting developers with projects that match their interests, skills, and experience levels—so they can explore projects, learn, collaborate, and take their first steps into the open-source community.

**Built by QuiteBits.**

## Project status

OpenTrail is in its early development stage. The initial backend architecture and implementation plan are documented, and the first backend work items are tracked in GitHub Issues. The repository does not yet provide a complete, runnable application or a stable end-user release.

## Documentation

| Document | Description |
|---|---|
| [Backend architecture](docs/architecture/backend.md) | Accepted MVP architecture, stack, data ownership, API surface, deployment constraints, and validation items. |
| [Backend planning](docs/backend-planning/README.md) | Implementation order and the detailed planning issue descriptions. |
| [Contributing guide](CONTRIBUTING.md) | How to report problems, propose changes, develop, test, and submit pull requests. |
| [Code of Conduct](CODE_OF_CONDUCT.md) | Expectations for respectful participation. |
| [Security policy](SECURITY.md) | How to report security vulnerabilities privately. |
| [Deployment runbook](docs/deployment.md) | Zero-cost hosting setup: Neon, Render blueprint, migrations, OAuth/CORS configuration, rollback. |

## Contributing

Contributions are welcome across documentation, design, testing, research, and implementation.

Before starting a substantial change, check the [open issues](https://github.com/QuiteBits/OpenTrail/issues) and discuss the scope to avoid duplicated work. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow and pull request expectations.

Please use the issue templates for [bug reports](https://github.com/QuiteBits/OpenTrail/issues/new?template=bug_report.yml) and [feature requests](https://github.com/QuiteBits/OpenTrail/issues/new?template=feature_request.yml). Do not report security vulnerabilities in public issues; follow [SECURITY.md](SECURITY.md).

## Roadmap

The current backend work is tracked in [GitHub Issues](https://github.com/QuiteBits/OpenTrail/issues). The planned sequence covers:

1. Architecture review and backend bootstrap.
2. PostgreSQL schema and persistence.
3. GitHub authentication and repository ingestion.
4. Project discovery, preferences, and bookmarks.
5. Background processing and deterministic recommendations.
6. Deployment, integration tests, and CI quality gates.

The sequence may change as implementation uncovers technical constraints. The architecture document calls out provider limits and pg-boss/Prisma transaction behaviour that must be verified rather than assumed.

## Development setup

The backend lives in [`server/`](server/) (Node.js `^22.12.0 || ^24.0.0 || >=26.0.0`, TypeScript, Express 5). With no database variables set, the API starts and `GET /health` responds without any database connection. When `DATABASE_URL`/`DIRECT_URL` are configured, startup also connects pg-boss workers to PostgreSQL before serving HTTP (see [Background jobs](#background-jobs-pg-boss)); database-backed features use Prisma thereafter.

```bash
cd server
npm install
cp .env.example .env   # safe placeholder values; edit locally as needed
npm run dev            # development server with reload (tsx watch)
```

Note: `.env.example` contains placeholder `DATABASE_URL`/`DIRECT_URL` values. Copying it verbatim activates database startup against an unreachable placeholder host, so the setup above will not serve `/health` until you either point both variables at a reachable PostgreSQL (database-enabled development requires a reachable database, because workers connect during startup) or **remove both variables** from `.env` for database-free startup.

Available scripts (run from `server/`):

| Command | Purpose |
|---|---|
| `npm run dev` | Start the API in development mode with auto-reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled production build |
| `npm run typecheck` | Strict TypeScript check (sources and tests) |
| `npm test` | Run the test suite (Vitest + Supertest) |
| `npm run format` / `npm run format:check` | Format sources/tests with Prettier / verify formatting |
| `npm run lint` | ESLint over sources and tests |
| `npm run db:generate` | Generate the Prisma client |
| `npm run db:migrate` | Create and apply a development migration |
| `npm run db:deploy` | Apply migrations to a database (deployment) |
| `npm run db:status` | Show migration status |

Configuration is validated at startup with Zod; invalid values fail fast with a message naming the offending variable. See [`server/.env.example`](server/.env.example) for the variables.

### Repository ingestion

A bounded GitHub ingestion sync maintains the local catalogue so discovery never calls GitHub synchronously:

```bash
cd server
npm run ingest        # development (tsx)
npm run ingest:prod   # compiled build
```

It searches GitHub with the documented discovery queries in `server/src/ingestion/service.ts` (star/topic criteria, bounded pages and repository count per run), then upserts each repository by GitHub's stable numeric ID with its languages, normalized topics, star/fork/issue counts, archived/fork flags, a sync timestamp, and observed `good first issue` / `help wanted` label signals (with observation time). Transient failures retry with bounded backoff (honoring `Retry-After`); rate-limit exhaustion stops the run cleanly; per-repository failures are recorded on the row (`syncError`) without aborting the sync. Set `GITHUB_TOKEN` to raise GitHub API limits — public ingestion works without one. When workers are running, a pg-boss schedule registers a daily ingestion run (06:00 UTC); `repository-sync` jobs are enqueued through `JobService` (used by tests and future administrative triggers) and have no automatic producer yet.

### Project discovery API

`GET /api/v1/projects` serves the locally stored catalogue (never GitHub synchronously) and `GET /api/v1/projects/:id` returns one project. Archived repositories are excluded from listings. Query parameters (all validated; invalid values return `400 validation_failed`):

| Parameter | Meaning |
|---|---|
| `page`, `pageSize` | 1-based page (default 1) and page size (default 20, max 50) |
| `language` | Primary language, case-insensitive exact match |
| `topic` | Topic tag, case-insensitive exact match |
| `search` | Case-insensitive substring match over full name and description |
| `minStars` | Minimum star count |
| `goodFirstIssue` | `true`/`false` filter on the observed good-first-issue label signal |
| `sort` | `stars_desc` (default), `stars_asc`, `updated_desc`, or `name_asc`; ties break deterministically |

List responses use the envelope `{items, page, pageSize, total, totalPages}` with an explicit DTO per project (including language byte counts and sorted topics, excluding internal sync fields); the detail endpoint returns `{project}` with the same DTO. Unknown project IDs return `404 project_not_found`; malformed IDs return `400`.

### Preferences and bookmarks

Authenticated routes (see [Authentication](#authentication)); unauthenticated requests return `401 unauthenticated`.

- `GET /api/v1/preferences` — `{preferences:{userId, languages, topics, experienceLevel}}`; defaults are empty lists and `null` before anything is saved.
- `PATCH /api/v1/preferences` — partial update of `languages` (max 20, trimmed, de-duplicated case-insensitively), `topics` (max 20, trimmed, lowercased, de-duplicated), and `experienceLevel` (`BEGINNER`/`INTERMEDIATE`/`ADVANCED`, or `null` to clear). Absent fields are unchanged. Invalid values return `400 validation_failed`.
- `POST /api/v1/bookmarks` with `{repositoryId}` — `201` with the bookmark; unknown project `404 project_not_found`; duplicate `409 bookmark_exists`.
- `GET /api/v1/bookmarks?page&pageSize` — the caller's bookmarks, newest first, each with its project DTO.
- `DELETE /api/v1/bookmarks/:repositoryId` — `204`; a bookmark that is missing or belongs to another user returns `404 bookmark_not_found` (ownership is never leaked).

All operations are strongly consistent in PostgreSQL; the unique `(userId, repositoryId)` constraint backstops duplicate handling.

### Recommendations

Deterministic, explainable scoring (version `1`, in `server/src/recommendations/scoring.ts`) over signals ingestion actually collects — no LLM or external service:

- Hard eligibility: archived and fork repositories are excluded; only successfully synced repositories are scored.
- Ranking factors (weights in `RECOMMENDATION_WEIGHTS`): primary-language match (+30), topic overlap (+10 each, capped +30), experience fit (beginners: good-first-issue label +20, help-wanted +10, accepts issues +5; intermediate: +10/+5), open issues (+5), and star tiers (+5/+10/+15). Every point contribution produces a short human-readable reason.
- Ties break by stars, then last update, then GitHub ID, so identical inputs always produce identical rankings.

`GET /api/v1/recommendations` returns the latest completed run (`{run, stale, recommendations[]}` with rank, score, reasons, and the project DTO); results older than 7 days are flagged `stale: true`. `POST /api/v1/recommendations/refresh` creates a pending run, schedules its processing, and returns `202 {runId, status}`. In this issue processing runs in the same process via an injectable scheduler; the pg-boss issue replaces that scheduler with durable background jobs.

### Background jobs (pg-boss)

When `DATABASE_URL` is configured, startup also runs pg-boss workers in the same process (Render free-tier topology; the service may sleep, and queued jobs then wait until wake-up — there is no always-on guarantee). Queues: `github-ingestion`, `repository-sync` (one repository by internal ID), and `recommendation-refresh` (one user/run). Payloads contain identifiers only and are Zod-validated in handlers; handlers are idempotent (a completed recommendation run is never recomputed into duplicate results, private repositories are skipped on sync).

Transactional enqueue is proven and integration-tested: pg-boss v12 accepts a custom `db` with `executeSql(text, values)`, which `prismaTransactionDb` in `server/src/jobs/boss.ts` adapts from a Prisma transaction client. `POST /api/v1/recommendations/refresh` therefore creates its pending run and enqueues the job inside one Prisma transaction — a rollback leaves neither the run nor the job. Refresh sends use a per-user singleton key, and the handler drains any further pending runs for that user, so repeated refreshes coalesce safely.

Retry policy is bounded (3 retries, exponential backoff from 30s capped at 600s, 15-minute expiry, 7-day completed-job retention). pg-boss connects with `DIRECT_URL` when set (falling back to `DATABASE_URL`) with `useListenNotify: false`, because LISTEN/NOTIFY needs a session-pinned connection that Neon transaction pooling cannot provide; polling is used instead. Graceful shutdown stops HTTP intake, then workers, then the Prisma client. Without `DATABASE_URL`, no workers start and the API still serves `/health`.

### Database

PostgreSQL is the only durable database (Neon in production). The Prisma schema in [`server/prisma/schema.prisma`](server/prisma/schema.prisma) models users (by stable GitHub numeric ID), user preferences, repositories (by stable GitHub numeric ID) with their languages and topics, bookmarks (unique per user/repository), and recommendation runs/results. No queue tables exist in this schema; pg-boss will own its schema in a later issue.

Two connection strings are configured:

- `DATABASE_URL` — the **pooled** connection used by the running application (Neon's pooled endpoint).
- `DIRECT_URL` — the **direct** (non-pooled) connection used by Prisma migrations. Migrations must not run through transaction pooling.

Both are optional at process startup: the server boots and serves `/health` without them, and using the database without `DATABASE_URL` set fails immediately with a configuration error naming the variable. Never commit real values.

Run migrations against a local PostgreSQL (for example `docker run -e POSTGRES_PASSWORD=... -p 5432:5432 postgres:16-alpine`) with both variables pointing at it, then:

```bash
cd server
npm run db:deploy   # apply committed migrations to a clean database
npm run db:status
```

Database integration tests run against an isolated test database when `TEST_DATABASE_URL` is set, and are reported as skipped otherwise. The test database is separate from the application database: create it and apply the migrations to it first (with a local PostgreSQL, for example):

```bash
docker run -d --name opentrail-test-db -e POSTGRES_DB=opentrail_test -p 5432:5432 postgres:16-alpine
createdb -h 127.0.0.1 -U postgres opentrail_test   # only if your PostgreSQL does not create it via POSTGRES_DB
DATABASE_URL=postgresql://postgres@127.0.0.1:5432/opentrail_test DIRECT_URL=postgresql://postgres@127.0.0.1:5432/opentrail_test npm run db:deploy
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/opentrail_test npm test
```

Include credentials in the URLs exactly as your local PostgreSQL requires them; the test setup truncates only the tables it migrated into that database.

CI (`.github/workflows/backend.yml`) runs on pull requests and pushes to `main` that touch `server/`: it installs from the lockfile, checks formatting and lint, typechecks, applies migrations to an isolated PostgreSQL service database, runs the full test suite against it, builds, and smoke-tests the production build's `/health` endpoint. No production credentials are required or printed. The same sequence locally is `npm run format:check && npm run lint && npm run typecheck && npm run db:deploy && npm test && npm run build` with the test-database variables above set.

Prisma is pinned to the 6.x line for this foundation. Upgrading to the current major is a separate, deliberate change; note the Prisma CLI's own transitive advisories do not affect the runtime client.

`GET /health` returns `200` with a stable body:

```json
{"status":"ok"}
```

Unknown routes return `404` and errors return JSON shaped as `{"error":{"code":"...","message":"...","requestId":"..."}}`. Responses never include stack traces, and request logs never include credentials, cookies, authorization headers, or query strings. Importing the Express app (`createApp` in `server/src/app.ts`) does not open a port; process startup lives in `server/src/server.ts`, which also handles graceful shutdown on `SIGTERM`/`SIGINT`.

### Authentication

GitHub OAuth (authorization-code flow, `read:user` scope only) with database-backed sessions — no session state is kept on the server filesystem:

- `GET /api/v1/auth/github` — begins login (stores a single-use, 10-minute OAuth `state` in the database and binds it to this browser with a short-lived `HttpOnly` cookie) and redirects to GitHub.
- `GET /api/v1/auth/github/callback` — verifies state, exchanges the code server-side, upserts the local user by GitHub's stable numeric ID, sets an `HttpOnly` session cookie (`SameSite=Lax` by default, configurable via `SESSION_COOKIE_SAMESITE`; `Secure` is always set in production and whenever `SameSite=None`), then redirects to `APP_BASE_URL` if configured, otherwise returns the user as JSON.
- `GET /api/v1/users/me` — current user; unauthenticated requests get `401 {"error":{"code":"unauthenticated",...}}`.
- `POST /api/v1/auth/logout` — revokes the session and clears the cookie (`204`).

Required when sign-in is used (the server still boots without them; invoking auth then returns `503`): `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `GITHUB_REDIRECT_URI` set to the deployed callback URL above, registered exactly in the GitHub OAuth app. `SESSION_TTL_DAYS` (default 30) controls session lifetime. OAuth codes and tokens are never logged or returned to clients; only SHA-256 hashes of session tokens and OAuth states are stored.

## License

A license has not yet been declared in this repository. Until one is added, do not assume the code is available for unrestricted reuse or redistribution.
