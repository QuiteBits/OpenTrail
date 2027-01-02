# Add the Neon PostgreSQL schema and Prisma data layer

**Suggested label:** `enhancement`

## Goal
Establish Neon PostgreSQL as OpenTrail's single durable database and define the initial Prisma schema.

## Scope
Model only the MVP entities:
- users and GitHub identity fields
- user preferences
- repositories/projects
- repository languages/topics where needed
- bookmarks
- recommendation runs/results
- notifications only if required by the MVP; otherwise defer

Add relations, foreign keys, unique constraints and indexes for real access paths. Use GitHub's stable repository ID as external identity. Enforce unique `(user_id, repository_id)` bookmarks. Add timestamps and repository sync metadata. Configure Prisma client lifecycle and migrations.

## Constraints
No DynamoDB or second durable database. Do not create custom queue tables; pg-boss owns its queue schema. No credentials in source control. Avoid speculative columns.

## Acceptance criteria
- [ ] Prisma schema validates and client generation succeeds.
- [ ] Migrations apply to a clean PostgreSQL database.
- [ ] Constraints prevent duplicate repositories and bookmarks.
- [ ] Indexes are justified by expected queries.
- [ ] Integration tests cover key constraints and relationships.
- [ ] Pooled app and direct migration connection configuration is documented.
- [ ] Database setup and migration commands are documented.
