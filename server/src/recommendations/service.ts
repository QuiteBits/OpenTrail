import type { RecommendationRun } from "@prisma/client";
import type { DatabaseClient } from "../db/client.js";
import {
  projectSelect,
  toProjectDto,
  type ProjectDto,
} from "../projects/service.js";
import {
  scoreRepositories,
  RECOMMENDATION_SCORING_VERSION,
  type ScorableRepository,
} from "./scoring.js";

export const recommendationStaleMs = 7 * 24 * 60 * 60 * 1000;
export const defaultRecommendationLimit = 20;

export interface RecommendationResultEntry {
  repositoryId: string;
  rank: number;
  score: number;
  reasons: string[];
  project: ProjectDto;
}

export interface LatestRecommendations {
  run: {
    id: string;
    status: RecommendationRun["status"];
    createdAt: string;
    completedAt: string | null;
  } | null;
  stale: boolean;
  recommendations: RecommendationResultEntry[];
}

async function loadScorableRepositories(
  prisma: DatabaseClient,
): Promise<ScorableRepository[]> {
  const rows = await prisma.repository.findMany({
    where: { lastSyncedAt: { not: null } },
    select: {
      id: true,
      githubId: true,
      language: true,
      stars: true,
      openIssues: true,
      hasIssues: true,
      isFork: true,
      archived: true,
      hasGoodFirstIssueLabel: true,
      hasHelpWantedLabel: true,
      updatedAt: true,
      topics: { select: { topic: true } },
    },
  });
  return rows.map((row) => ({
    ...row,
    topics: row.topics.map((entry) => entry.topic),
  }));
}

export async function createPendingRecommendationRun(
  prisma: DatabaseClient,
  userId: string,
): Promise<RecommendationRun> {
  return prisma.recommendationRun.create({
    data: { userId, status: "PENDING" },
  });
}

export async function processRecommendationRun(
  prisma: DatabaseClient,
  userId: string,
  runId: string,
  options: { now?: Date; limit?: number } = {},
): Promise<RecommendationRun> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? defaultRecommendationLimit;
  const claimed = await prisma.recommendationRun.updateMany({
    where: { id: runId, userId, status: "PENDING" },
    data: { status: "RUNNING", startedAt: now },
  });
  if (claimed.count !== 1) {
    const run = await prisma.recommendationRun.findFirst({
      where: { id: runId, userId },
    });
    if (!run) {
      throw new Error("Recommendation run not found for user");
    }
    return run;
  }

  try {
    const preferences = await prisma.userPreferences.findUnique({
      where: { userId },
    });
    const repositories = await loadScorableRepositories(prisma);
    const scored = scoreRepositories(
      repositories,
      {
        languages: preferences?.languages ?? [],
        topics: preferences?.topics ?? [],
        experienceLevel: preferences?.experienceLevel ?? null,
      },
      { now, limit },
    );

    return await prisma.$transaction(async (tx) => {
      await tx.recommendationResult.deleteMany({ where: { runId } });
      if (scored.length > 0) {
        await tx.recommendationResult.createMany({
          data: scored.map((entry, index) => ({
            runId,
            repositoryId: entry.repositoryId,
            rank: index + 1,
            score: entry.score,
            reasons: entry.reasons,
          })),
        });
      }
      const completedAt = options.now ?? new Date();
      await tx.recommendationRun.updateMany({
        where: { id: runId, status: "RUNNING" },
        data: { status: "COMPLETED", completedAt, errorMessage: null },
      });
      return tx.recommendationRun.findUniqueOrThrow({ where: { id: runId } });
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message.slice(0, 500) : "Unknown error";
    await prisma.recommendationRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: {
        status: "FAILED",
        errorMessage: message,
        completedAt: options.now ?? new Date(),
      },
    });
    throw error;
  }
}

export async function generateRecommendations(
  prisma: DatabaseClient,
  userId: string,
  options: { now?: Date; limit?: number } = {},
): Promise<RecommendationRun> {
  const run = await createPendingRecommendationRun(prisma, userId);
  return processRecommendationRun(prisma, userId, run.id, options);
}

export async function getLatestRecommendations(
  prisma: DatabaseClient,
  userId: string,
  options: { now?: Date } = {},
): Promise<LatestRecommendations> {
  const now = options.now ?? new Date();
  const run = await prisma.recommendationRun.findFirst({
    where: { userId, status: "COMPLETED" },
    orderBy: [{ completedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });
  if (!run) {
    return { run: null, stale: true, recommendations: [] };
  }
  const rows = await prisma.recommendationResult.findMany({
    where: { runId: run.id },
    orderBy: [{ rank: "asc" }, { id: "asc" }],
    select: {
      repositoryId: true,
      rank: true,
      score: true,
      reasons: true,
      repository: { select: projectSelect },
    },
  });
  const completedAt = run.completedAt;
  return {
    run: {
      id: run.id,
      status: run.status,
      createdAt: run.createdAt.toISOString(),
      completedAt: completedAt?.toISOString() ?? null,
    },
    stale:
      completedAt === null ||
      now.getTime() - completedAt.getTime() > recommendationStaleMs,
    recommendations: rows.map((row) => ({
      repositoryId: row.repositoryId,
      rank: row.rank,
      score: row.score,
      reasons: row.reasons,
      project: toProjectDto(row.repository),
    })),
  };
}

export const recommendationWeightsVersion = RECOMMENDATION_SCORING_VERSION;
