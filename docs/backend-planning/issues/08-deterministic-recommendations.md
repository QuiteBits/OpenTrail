# Implement deterministic project recommendations

**Suggested label:** `enhancement`

## Goal
Generate explainable recommendations using user preferences and the stored repository catalogue.

## Scope
- Define deterministic scoring using signals that ingestion actually collects.
- Consider language/topic match, experience fit, contribution labels, maintenance/activity and basic project health.
- Separate hard eligibility filters from ranking weights.
- Return short explanations for each recommendation.
- Persist run metadata/results where useful.
- Define staleness and refresh behaviour.
- Handle incomplete preferences and sparse catalogue data.

## Constraints
No LLM, embeddings or paid recommendation service. Do not score on unreliable/uncollected fields. Keep weights configurable and tested. Recommendation results may be eventually consistent.

## API expectations
- `GET /api/v1/recommendations`
- `POST /api/v1/recommendations/refresh` returns `202 Accepted` and a job identifier or equivalent.

## Acceptance criteria
- [ ] Same input and scoring version produce same ranking.
- [ ] Each result includes match reasons.
- [ ] Missing preferences are handled.
- [ ] Archived/ineligible repositories are excluded by documented rules.
- [ ] Tie-breaking is stable.
- [ ] Tests cover factors, edge cases and ranking.
- [ ] Refresh is asynchronous.
- [ ] Scoring inputs and weights are documented.
