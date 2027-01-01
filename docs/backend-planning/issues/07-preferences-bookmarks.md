# Implement user preferences and project bookmarks

**Suggested label:** `enhancement`

## Goal
Allow authenticated users to save projects and manage preferences used by discovery and recommendations.

## Scope
- Read/update preferences.
- Initial dimensions: languages, topics and experience level; define exact allowed values in the API contract.
- Validate and normalize preference input.
- Create/list/delete bookmarks.
- Enforce ownership and unique user/repository bookmarks.
- Keep these operations strongly consistent.

## Routes
- `GET /api/v1/preferences`
- `PATCH /api/v1/preferences`
- `GET /api/v1/bookmarks`
- `POST /api/v1/bookmarks`
- `DELETE /api/v1/bookmarks/:repositoryId`

## Constraints
All user-specific routes require authentication. PostgreSQL is durable storage. Redis must not be required for correctness. No social sharing features.

## Acceptance criteria
- [ ] All routes require authentication.
- [ ] Users cannot access another user's data by changing IDs.
- [ ] Duplicate bookmarks are handled consistently.
- [ ] Preference values are validated and persisted.
- [ ] Database constraints backstop application validation.
- [ ] Integration tests cover CRUD, authorization and duplicates.
- [ ] API contract and error responses are documented.
