# Implement GitHub OAuth login and application sessions

**Suggested label:** `enhancement`

## Goal
Allow developers to sign in with GitHub and maintain an application-owned authenticated session.

## Scope
- Implement OAuth authorization-code flow.
- Generate, persist and verify OAuth state.
- Exchange codes server-side and fetch the minimum profile data.
- Create/update local users using GitHub's stable user ID.
- Establish, validate and revoke application sessions.
- Implement current-user and logout endpoints.
- Handle denied consent, invalid/expired codes and provider errors.

## Security constraints
- Prefer secure, HTTP-only, SameSite cookies for browser sessions unless a concrete client requirement rules this out.
- Session persistence must not depend on Render's ephemeral filesystem.
- Request only sign-in scopes; do not request repository write scopes.
- Never return OAuth tokens or log secrets/codes.

## API expectations
OAuth start/callback, `GET /api/v1/users/me`, `POST /api/v1/auth/logout`.

## Acceptance criteria
- [ ] OAuth state is verified and CSRF protected.
- [ ] GitHub stable ID is the identity key.
- [ ] Login, callback, current-user and logout have integration tests.
- [ ] Unauthenticated requests return consistent 401 responses.
- [ ] Production cookie/session settings are secure and documented.
- [ ] Failure paths return safe responses.
- [ ] Callback URLs and required environment variables are documented.
