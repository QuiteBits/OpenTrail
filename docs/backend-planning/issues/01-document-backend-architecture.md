# Document the backend architecture and accepted decisions

**Suggested label:** `documentation`

## Goal
Add `docs/architecture/backend.md` and link it from the README.

## Decisions to record
- Modular monolith; no microservices.
- Node.js + strict TypeScript; Express 5; Prisma.
- Neon PostgreSQL is the only durable application database.
- pg-boss uses PostgreSQL for background jobs. Verify exact version/API and Prisma transaction integration before relying on atomic enqueueing.
- Redis-compatible service is disposable cache/rate-limit state only, never durable storage or the job queue.
- Vercel frontend; Render free web service backend.
- API and worker loops share one Render process initially, with conservative concurrency. The service can sleep; queued work waits until wake-up.
- No separate API gateway, Kafka, DynamoDB or paid always-on worker in the MVP.
- Deterministic recommendations first; no LLM dependency.
- Bookmark and preference writes are strongly consistent; recommendation results may be eventually consistent.

## Required content
Context, architecture diagram, technology choices, main flows, deployment topology, free-tier caveats, security/reliability constraints, non-goals and validation items.

## Acceptance criteria
- [ ] Document matches the accepted decisions without adding unapproved infrastructure.
- [ ] Mermaid diagram matches the described flows.
- [ ] Free-tier limitations and trade-offs are explicit.
- [ ] Unverified assumptions are marked as validation items.
- [ ] README links to the document.
- [ ] No secrets or real environment values are committed.
