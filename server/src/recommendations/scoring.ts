import type { ExperienceLevel } from "@prisma/client";

export const RECOMMENDATION_SCORING_VERSION = "1";

export const RECOMMENDATION_WEIGHTS = {
  languageMatch: 30,
  topicMatchEach: 10,
  topicMatchCap: 30,
  beginnerGoodFirstIssue: 20,
  beginnerHelpWanted: 10,
  beginnerHasIssues: 5,
  intermediateGoodFirstIssue: 10,
  intermediateHelpWanted: 5,
  hasOpenIssues: 5,
  starsTierLarge: 15,
  starsTierMedium: 10,
  starsAnchorTier: 5,
} as const;

export interface ScorableRepository {
  id: string;
  githubId: bigint;
  language: string | null;
  stars: number;
  openIssues: number;
  hasIssues: boolean;
  isFork: boolean;
  archived: boolean;
  hasGoodFirstIssueLabel: boolean;
  hasHelpWantedLabel: boolean;
  updatedAt: Date;
  topics: string[];
}

export interface RecommendationPreferences {
  languages: string[];
  topics: string[];
  experienceLevel: ExperienceLevel | null;
}

export interface ScoredRecommendation {
  repositoryId: string;
  githubId: bigint;
  score: number;
  reasons: string[];
}

export interface ScoringOptions {
  now: Date;
  limit: number;
}

export function isEligible(repository: ScorableRepository): boolean {
  return !repository.archived && !repository.isFork;
}

export function scoreRepositories(
  repositories: ScorableRepository[],
  preferences: RecommendationPreferences,
  _options: ScoringOptions,
): ScoredRecommendation[] {
  const preferredLanguages = new Set(
    preferences.languages.map((language) => language.toLowerCase()),
  );
  const preferredTopics = new Set(
    preferences.topics.map((topic) => topic.toLowerCase()),
  );

  const scored: ScoredRecommendation[] = [];

  for (const repository of repositories) {
    if (!isEligible(repository)) {
      continue;
    }
    let score = 0;
    const reasons: string[] = [];

    if (
      repository.language &&
      preferredLanguages.has(repository.language.toLowerCase())
    ) {
      score += RECOMMENDATION_WEIGHTS.languageMatch;
      reasons.push(
        `Matches your preferred language (${repository.language})`,
      );
    }

    const matchedTopics = repository.topics
      .map((topic) => topic.toLowerCase())
      .filter((topic) => preferredTopics.has(topic))
      .sort();
    if (matchedTopics.length > 0) {
      score += Math.min(
        matchedTopics.length * RECOMMENDATION_WEIGHTS.topicMatchEach,
        RECOMMENDATION_WEIGHTS.topicMatchCap,
      );
      reasons.push(`Matches your interests: ${matchedTopics.join(", ")}`);
    }

    if (preferences.experienceLevel === "BEGINNER") {
      if (repository.hasGoodFirstIssueLabel) {
        score += RECOMMENDATION_WEIGHTS.beginnerGoodFirstIssue;
        reasons.push("Labels issues as good for first-time contributors");
      }
      if (repository.hasHelpWantedLabel) {
        score += RECOMMENDATION_WEIGHTS.beginnerHelpWanted;
        reasons.push("Defines a help-wanted label");
      }
      if (repository.hasIssues) {
        score += RECOMMENDATION_WEIGHTS.beginnerHasIssues;
        reasons.push("Accepts issue contributions");
      }
    } else if (preferences.experienceLevel === "INTERMEDIATE") {
      if (repository.hasGoodFirstIssueLabel) {
        score += RECOMMENDATION_WEIGHTS.intermediateGoodFirstIssue;
        reasons.push("Labels issues as good for first-time contributors");
      }
      if (repository.hasHelpWantedLabel) {
        score += RECOMMENDATION_WEIGHTS.intermediateHelpWanted;
        reasons.push("Defines a help-wanted label");
      }
    }

    if (repository.openIssues > 0) {
      score += RECOMMENDATION_WEIGHTS.hasOpenIssues;
      reasons.push("Has open issues");
    }

    if (repository.stars >= 1000) {
      score += RECOMMENDATION_WEIGHTS.starsTierLarge;
      reasons.push(`Well-established project (${repository.stars} stars)`);
    } else if (repository.stars >= 100) {
      score += RECOMMENDATION_WEIGHTS.starsTierMedium;
      reasons.push(`Popular project (${repository.stars} stars)`);
    } else if (repository.stars >= 10) {
      score += RECOMMENDATION_WEIGHTS.starsAnchorTier;
      reasons.push(`Growing project (${repository.stars} stars)`);
    }

    scored.push({
      repositoryId: repository.id,
      githubId: repository.githubId,
      score,
      reasons,
    });
  }

  const byId = new Map(repositories.map((repo) => [repo.id, repo]));
  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    const repoA = byId.get(a.repositoryId)!;
    const repoB = byId.get(b.repositoryId)!;
    if (repoB.stars !== repoA.stars) {
      return repoB.stars - repoA.stars;
    }
    const updatedDelta =
      repoB.updatedAt.getTime() - repoA.updatedAt.getTime();
    if (updatedDelta !== 0) {
      return updatedDelta;
    }
    if (a.githubId < b.githubId) {
      return -1;
    }
    if (a.githubId > b.githubId) {
      return 1;
    }
    return 0;
  });

  return scored.slice(0, _options.limit);
}
