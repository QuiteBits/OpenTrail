# OpenTrail backend planning bundle

This bundle contains:
- [`docs/architecture/backend.md`](../architecture/backend.md) — accepted MVP backend decisions and architecture.
- `issues/` — 11 detailed, ready-to-copy GitHub issue descriptions.

Suggested implementation order:
1. Document architecture
2. Bootstrap TypeScript + Express
3. Prisma + Neon schema
4. GitHub OAuth
5. GitHub ingestion
6. Project discovery API
7. Preferences + bookmarks
8. pg-boss workers (can be developed alongside ingestion once the queue proof is complete)
9. Deterministic recommendations
10. CI quality gates throughout; deployment after the application path is integrated

The issue descriptions are intentionally scoped to the agreed MVP. The architecture document marks pg-boss transaction integration and current free-tier quotas as validation items rather than assuming they are guaranteed.
