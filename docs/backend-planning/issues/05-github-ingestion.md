# Build the GitHub repository ingestion and synchronization pipeline

**Suggested label:** `enhancement`

## Goal
Maintain a useful catalogue of public GitHub repositories and contribution opportunities without calling GitHub for every discovery request.

## Scope
- Build a GitHub API client with timeouts, bounded retries, pagination and rate-limit handling.
- Define the initial discovery queries/criteria.
- Normalize and upsert repository metadata by GitHub stable ID.
- Capture useful metadata: owner/name, description, URL, language, topics, stars, forks, archived status and sync timestamps where available.
- Capture contribution signals such as `good first issue` and `help wanted`, with observation time.
- Persist issue-level opportunity records only if required by the MVP experience.
- Track sync success/failure and identify stale records.

## Constraints
GitHub calls belong in ingestion/sync workflows, not the project-listing request path. Respect rate limits. Popularity alone must not be treated as beginner-friendliness. No Kafka or separate ingestion service.

## Acceptance criteria
- [ ] Bounded ingestion discovers and upserts repositories.
- [ ] Repeated runs do not create duplicates.
- [ ] Pagination and rate limits are handled.
- [ ] Transient failures retry with bounded backoff; permanent failures are recorded.
- [ ] Stale records can be identified for resync.
- [ ] Contribution signals include source and observation time.
- [ ] Tests cover pagination, rate limits, malformed responses and idempotency.
- [ ] Public ingestion can work without a privileged token; secrets are never logged.
