# Bootstrap the TypeScript Express backend

**Suggested label:** `enhancement`

## Goal
Create the smallest working backend foundation using Node.js, strict TypeScript and Express 5.

## Scope
- Establish project structure and package scripts for development, type-check, tests, build and production start.
- Add runtime environment validation (Zod or equivalent).
- Separate app construction from process startup so tests can import the app without opening a port.
- Add central error handling, not-found handling and structured request logging with correlation IDs.
- Add `GET /health`.
- Add `.env.example` with safe placeholders.
- Add minimal test setup and an HTTP smoke test.

## Constraints
Do not add Prisma, Redis or pg-boss in this issue; they have separate issues. Do not add frontend, gateway, microservices or unnecessary generic abstractions. Pin compatible dependencies and commit the lockfile.

## Acceptance criteria
- [ ] Strict TypeScript type-check passes.
- [ ] Production build and start scripts work.
- [ ] App import does not open a network port.
- [ ] Health endpoint has a documented response.
- [ ] Invalid required environment variables fail fast with actionable messages.
- [ ] Client errors do not expose stack traces or secrets.
- [ ] HTTP smoke test passes.
- [ ] README documents local setup and scripts.
