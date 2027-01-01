# Implement the project discovery and filtering API

**Suggested label:** `enhancement`

## Goal
Expose a stable API for browsing and filtering the locally stored repository catalogue.

## Scope
- Implement paginated project listing and project detail.
- Initial filters: language, topic and contribution-readiness signals actually stored.
- Text search over repository name and description using PostgreSQL.
- Validate query parameters and define stable response DTOs.
- Use deterministic ordering and bounded pagination.
- Return only fields required by the client.
- Add indexes based on implemented query patterns.

## Routes
- `GET /api/v1/projects`
- `GET /api/v1/projects/:id`

## Constraints
Do not call GitHub synchronously for each request. Enforce a maximum page size. Keep recommendations separate. No Elasticsearch/OpenSearch.

## Acceptance criteria
- [ ] Invalid filters return 400.
- [ ] Pagination is stable and bounded.
- [ ] Unknown project IDs return 404.
- [ ] Queries avoid N+1 patterns and use appropriate indexes.
- [ ] Response shape is documented.
- [ ] Integration tests cover filters, pagination, search, empty and not-found cases.
