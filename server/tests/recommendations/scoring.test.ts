import { describe, expect, it } from "vitest";
import {
  scoreRepositories,
  type RecommendationPreferences,
  type ScorableRepository,
} from "../../src/recommendations/scoring.js";

let nextId = 0;
function repo(overrides: Partial<ScorableRepository> = {}): ScorableRepository {
  nextId++;
  return {
    id: `repo-${nextId}`,
    githubId: BigInt(nextId),
    language: "TypeScript",
    stars: 0,
    openIssues: 0,
    hasIssues: true,
    isFork: false,
    archived: false,
    hasGoodFirstIssueLabel: false,
    hasHelpWantedLabel: false,
    updatedAt: new Date("2027-01-01T00:00:00Z"),
    topics: [],
    ...overrides,
  };
}

const now = new Date("2027-01-02T00:00:00Z");

describe("scoreRepositories", () => {
  it("ranks language and topic matches first with explanations", () => {
    const matching = repo({ topics: ["cli", "oss"], stars: 500 });
    const plain = repo({ stars: 5000 });
    const scored = scoreRepositories(
      [plain, matching],
      { languages: ["TypeScript"], topics: ["cli"], experienceLevel: null },
      { now, limit: 20 },
    );
    expect(scored[0]?.repositoryId).toBe(matching.id);
    expect(scored[0]?.reasons.join(" ")).toContain("preferred language");
    expect(scored[0]?.reasons.join(" ")).toContain(
      "Matches your interests: cli",
    );
  });

  it("applies beginner experience factors and reasons", () => {
    const friendly = repo({
      hasGoodFirstIssueLabel: true,
      hasHelpWantedLabel: true,
    });
    const plain = repo();
    const scored = scoreRepositories(
      [plain, friendly],
      { languages: [], topics: [], experienceLevel: "BEGINNER" },
      { now, limit: 20 },
    );
    expect(scored[0]?.repositoryId).toBe(friendly.id);
    expect(scored[0]?.score).toBeGreaterThan(scored[1]?.score ?? 0);
    expect(scored[0]?.reasons.join(" ")).toContain("good for first-time");
    expect(scored[0]?.reasons.join(" ")).toContain(
      "Defines a help-wanted label",
    );
  });

  it("explains the lowest star tier", () => {
    const scored = scoreRepositories(
      [repo({ stars: 50 })],
      { languages: [], topics: [], experienceLevel: null },
      { now, limit: 20 },
    );
    expect(scored[0]?.score).toBe(5);
    expect(scored[0]?.reasons).toEqual(["Growing project (50 stars)"]);
  });

  it("excludes archived and fork repositories", () => {
    const scored = scoreRepositories(
      [repo({ archived: true }), repo({ isFork: true }), repo()],
      { languages: [], topics: [], experienceLevel: null },
      { now, limit: 20 },
    );
    expect(scored).toHaveLength(1);
  });

  it("handles missing preferences deterministically using only collected signals", () => {
    const popular = repo({ stars: 2000 });
    const scored = scoreRepositories(
      [repo(), popular],
      { languages: [], topics: [], experienceLevel: null },
      { now, limit: 20 },
    );
    expect(scored[0]?.repositoryId).toBe(popular.id);
  });

  it("is deterministic regardless of input order and respects the limit", () => {
    const a = repo({ githubId: 30n, stars: 100 });
    const b = repo({ githubId: 10n, stars: 100 });
    const c = repo({ githubId: 20n, stars: 100 });
    const prefs: RecommendationPreferences = {
      languages: [],
      topics: [],
      experienceLevel: null,
    };
    const first = scoreRepositories([a, b, c], prefs, { now, limit: 2 });
    const second = scoreRepositories([c, a, b], prefs, { now, limit: 2 });
    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
    expect(first.map((entry) => entry.repositoryId)).toEqual([b.id, c.id]);
  });

  it("caps topic contributions at the configured cap", () => {
    const scored = scoreRepositories(
      [repo({ topics: ["a", "b", "c", "d", "e"] })],
      {
        languages: [],
        topics: ["a", "b", "c", "d", "e"],
        experienceLevel: null,
      },
      { now, limit: 20 },
    );
    expect(scored[0]?.score).toBe(30);
  });
});
