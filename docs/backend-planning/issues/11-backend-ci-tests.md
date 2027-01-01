# Add backend integration tests and CI quality gates

**Suggested label:** `enhancement`

## Goal
Protect the backend with focused automated tests and CI checks.

## Scope
- CI for dependency install, lint/format checks if configured, TypeScript type-check, tests and production build.
- PostgreSQL integration tests using an isolated test database/branch.
- Cover auth, discovery, preferences, bookmarks, recommendation scoring and pg-boss processing as modules land.
- Add an API smoke test for deployment verification.
- Mock GitHub API in tests; do not depend on live API calls.

## Constraints
Keep the suite focused. Do not require paid CI or production credentials. Avoid flaky external dependencies.

## Acceptance criteria
- [ ] CI runs on pull requests and pushes to main.
- [ ] Type-check, tests and build must pass.
- [ ] Database tests use an isolated database/branch.
- [ ] GitHub tests use deterministic fixtures/mocks.
- [ ] Secrets are not printed.
- [ ] Local test command is documented.
