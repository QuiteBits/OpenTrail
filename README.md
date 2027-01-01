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

The backend lives in [`server/`](server/) (Node.js 20+, TypeScript, Express 5). No database or other service is required yet.

```bash
cd server
npm install
cp .env.example .env   # safe placeholder values; edit locally as needed
npm run dev            # development server with reload (tsx watch)
```

Available scripts (run from `server/`):

| Command | Purpose |
|---|---|
| `npm run dev` | Start the API in development mode with auto-reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled production build |
| `npm run typecheck` | Strict TypeScript check (sources and tests) |
| `npm test` | Run the test suite (Vitest + Supertest) |

Configuration is validated at startup with Zod; invalid values fail fast with a message naming the offending variable. See [`server/.env.example`](server/.env.example) for the variables.

`GET /health` returns `200` with a stable body:

```json
{"status":"ok"}
```

Unknown routes return `404` and errors return JSON shaped as `{"error":{"code":"...","message":"...","requestId":"..."}}`. Responses never include stack traces, and request logs never include credentials, cookies, authorization headers, or query strings. Importing the Express app (`createApp` in `server/src/app.ts`) does not open a port; process startup lives in `server/src/server.ts`, which also handles graceful shutdown on `SIGTERM`/`SIGINT`.

## License

A license has not yet been declared in this repository. Until one is added, do not assume the code is available for unrestricted reuse or redistribution.
