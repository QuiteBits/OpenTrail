# Contributing to OpenTrail

Thank you for your interest in contributing. OpenTrail aims to make open-source discovery and beginner-friendly contribution opportunities easier to find. Contributions to code, documentation, design, testing, and project research are welcome.

## Before you start

1. Read the [README](README.md) to understand the project and its current status.
2. Review the [backend architecture](docs/architecture/backend.md) before proposing backend changes.
3. Check [open issues](https://github.com/QuiteBits/OpenTrail/issues) for existing work. Comment on an issue before starting a substantial change so effort is not duplicated.
4. For a significant feature or architectural change, open an issue first and explain the problem, proposed approach, and alternatives.

The project is currently in its planning and initial implementation stage. The backend bootstrap (`server/`) provides the development, type-check, test, build, and production-start commands documented in the [README development setup](README.md#development-setup); other components may not exist yet, so check the relevant issue before assuming a command or service is available.

## Ways to contribute

- Improve documentation, examples, and onboarding.
- Report reproducible bugs and confusing behaviour.
- Propose focused features that support project discovery and contribution matching.
- Implement an issue with an agreed scope.
- Add tests for new behaviour and regression coverage for fixes.
- Review pull requests constructively.

## Development workflow

1. Fork the repository and clone your fork.
2. Create a focused branch from the current default branch, for example `feat/project-filtering` or `docs/contributing`.
3. Keep the change small enough to review. Avoid unrelated refactors and dependency additions.
4. Follow the conventions and validation commands documented by the relevant package. If those are not yet established, explain what you tested in the pull request.
5. Run the relevant tests, type checks, linting, and formatting checks before submitting.
6. Commit with a clear message describing the change.
7. Open a pull request against `main`, link the related issue (for example, `Closes #12`), and complete the pull request checklist.

Do not commit secrets, OAuth credentials, local environment files, generated build output, or personal access tokens.

## Code and architecture expectations

- Follow the accepted architecture in [docs/architecture/backend.md](docs/architecture/backend.md).
- Prefer TypeScript strictness and runtime validation for external input when working on the backend.
- Keep HTTP handling, business logic, and persistence responsibilities separated.
- Make background jobs idempotent and bound retries, timeouts, and concurrency.
- Add or update tests when behaviour changes.
- Avoid introducing infrastructure or abstractions without a demonstrated requirement.
- Document any deliberate deviation from an accepted architecture decision in the pull request.

## Pull request expectations

A good pull request:

- Solves one clearly stated problem.
- Links the issue or explains why an issue was unnecessary.
- Describes the behaviour before and after the change.
- Includes tests or a clear explanation of why tests are not applicable.
- Updates documentation when public behaviour, setup, configuration, or architecture changes.
- Calls out migrations, configuration changes, operational risks, and follow-up work.

Maintainers may ask for changes or close work that is out of scope, unsafe, untestable, or inconsistent with project direction. Please keep review discussion respectful and focused on the work.

## Questions

For general questions, use GitHub Discussions if enabled, or open a clearly titled issue when discussion is directly related to a concrete project task.
