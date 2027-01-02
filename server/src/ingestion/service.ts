import type { DatabaseClient } from "../db/client.js";
import {
  GithubApiError,
  type GithubClient,
  type GithubRepositoryData,
} from "../github/client.js";
import type { Logger } from "../logger.js";

export const defaultDiscoveryQueries = [
  "stars:>=100 archived:false is:public",
  "topic:beginner-friendly stars:>=20 is:public",
  "topic:good-first-issue stars:>=20 is:public",
] as const;

export interface IngestionOptions {
  queries?: readonly string[];
  perPage?: number;
  maxPagesPerQuery?: number;
  maxRepositories?: number;
}

export interface IngestionSummary {
  scanned: number;
  created: number;
  updated: number;
  failed: number;
  stoppedReason?: string;
}

export const syncFreshnessMs = 24 * 60 * 60 * 1000;

const defaultPerPage = 50;
const defaultMaxPagesPerQuery = 2;
const defaultMaxRepositories = 100;

function normalizeTopics(topics: string[]): string[] {
  const normalized = new Set<string>();
  for (const topic of topics) {
    const value = topic.trim().toLowerCase();
    if (value) {
      normalized.add(value);
    }
  }
  return [...normalized].sort();
}

export class GithubIngestionService {
  private readonly prisma: DatabaseClient;
  private readonly client: GithubClient;
  private readonly logger: Logger;

  constructor(prisma: DatabaseClient, client: GithubClient, logger: Logger) {
    this.prisma = prisma;
    this.client = client;
    this.logger = logger;
  }

  private async upsertRepository(
    data: GithubRepositoryData,
  ): Promise<"created" | "updated"> {
    const [languages, signals] = await Promise.all([
      this.client.getRepositoryLanguages(data.fullName),
      this.client.getLabelSignals(data.fullName),
    ]);
    const now = new Date();
    const topics = normalizeTopics(data.topics);

    let outcome: "created" | "updated" = "updated";
    await this.prisma.$transaction(async (tx) => {
      const fields = {
        fullName: data.fullName,
        htmlUrl: data.htmlUrl,
        description: data.description,
        language: data.language,
        stars: data.stars,
        forks: data.forks,
        openIssues: data.openIssues,
        hasIssues: data.hasIssues,
        isFork: data.isFork,
        archived: data.archived,
        hasGoodFirstIssueLabel: signals.hasGoodFirstIssue,
        hasHelpWantedLabel: signals.hasHelpWanted,
        labelSignalsObservedAt: now,
        lastSyncedAt: now,
        syncError: null,
      };
      const existing = await tx.repository.findUnique({
        where: { githubId: data.githubId },
        select: { id: true },
      });
      outcome = existing ? "updated" : "created";
      const repository = existing
        ? await tx.repository.update({
            where: { id: existing.id },
            data: fields,
          })
        : await tx.repository.create({
            data: { githubId: data.githubId, ...fields },
          });

      await tx.repositoryLanguage.deleteMany({
        where: { repositoryId: repository.id },
      });
      if (languages.size > 0) {
        await tx.repositoryLanguage.createMany({
          data: [...languages.entries()].map(([language, bytes]) => ({
            repositoryId: repository.id,
            language,
            bytes: BigInt(bytes),
          })),
          skipDuplicates: true,
        });
      }

      await tx.repositoryTopic.deleteMany({
        where: { repositoryId: repository.id },
      });
      if (topics.length > 0) {
        await tx.repositoryTopic.createMany({
          data: topics.map((topic) => ({
            repositoryId: repository.id,
            topic,
          })),
          skipDuplicates: true,
        });
      }
    });
    return outcome;
  }

  private async recordFailure(
    item: GithubRepositoryData,
    error: unknown,
  ): Promise<void> {
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Unknown ingestion error";
    this.logger.warn(
      { githubId: item.githubId.toString(), err: message },
      "repository ingestion failed",
    );
    const updated = await this.prisma.repository.updateMany({
      where: { githubId: item.githubId },
      data: { syncError: message, archived: item.archived },
    });
    if (updated.count === 0) {
      await this.prisma.repository.create({
        data: {
          githubId: item.githubId,
          fullName: item.fullName,
          htmlUrl: item.htmlUrl,
          description: item.description,
          language: item.language,
          stars: item.stars,
          forks: item.forks,
          openIssues: item.openIssues,
          hasIssues: item.hasIssues,
          isFork: item.isFork,
          archived: item.archived,
          syncError: message,
        },
      });
    }
  }

  private async isFreshlySynced(githubId: bigint): Promise<boolean> {
    const existing = await this.prisma.repository.findUnique({
      where: { githubId },
      select: { lastSyncedAt: true },
    });
    if (!existing?.lastSyncedAt) {
      return false;
    }
    return Date.now() - existing.lastSyncedAt.getTime() < syncFreshnessMs;
  }

  async sync(options: IngestionOptions = {}): Promise<IngestionSummary> {
    const queries = options.queries ?? defaultDiscoveryQueries;
    const perPage = Math.min(
      Math.max(options.perPage ?? defaultPerPage, 1),
      100,
    );
    const maxPagesPerQuery = Math.max(
      options.maxPagesPerQuery ?? defaultMaxPagesPerQuery,
      1,
    );
    const maxRepositories = Math.max(
      options.maxRepositories ?? defaultMaxRepositories,
      1,
    );

    const summary: IngestionSummary = {
      scanned: 0,
      created: 0,
      updated: 0,
      failed: 0,
    };

    const perQueryCap = Math.max(
      Math.ceil(maxRepositories / Math.max(queries.length, 1)),
      1,
    );

    for (const query of queries) {
      let scannedForQuery = 0;
      for (let page = 1; page <= maxPagesPerQuery; page++) {
        if (
          summary.scanned >= maxRepositories ||
          scannedForQuery >= perQueryCap
        ) {
          break;
        }
        let pageItems;
        try {
          pageItems = await this.client.searchRepositories(query, {
            perPage,
            page,
          });
        } catch (error) {
          if (
            error instanceof GithubApiError &&
            error.code === "rate_limited"
          ) {
            summary.stoppedReason = "rate_limited";
            this.logger.warn("ingestion stopped: GitHub rate limit reached");
            return summary;
          }
          throw error;
        }
        if (pageItems.items.length === 0) {
          break;
        }
        for (const item of pageItems.items) {
          if (item.isPrivate) {
            this.logger.warn(
              { githubId: item.githubId.toString() },
              "skipping private repository returned by GitHub search",
            );
            await this.prisma.repository.updateMany({
              where: { githubId: item.githubId },
              data: {
                archived: true,
                syncError: "Repository is private or unavailable",
              },
            });
            continue;
          }
          if (
            summary.scanned >= maxRepositories ||
            scannedForQuery >= perQueryCap
          ) {
            break;
          }
          summary.scanned++;
          scannedForQuery++;
          if (await this.isFreshlySynced(item.githubId)) {
            continue;
          }
          try {
            const outcome = await this.upsertRepository(item);
            if (outcome === "created") {
              summary.created++;
            } else {
              summary.updated++;
            }
          } catch (error) {
            if (
              error instanceof GithubApiError &&
              error.code === "rate_limited"
            ) {
              summary.failed++;
              await this.recordFailure(item, error);
              summary.stoppedReason = "rate_limited";
              this.logger.warn("ingestion stopped: GitHub rate limit reached");
              return summary;
            }
            summary.failed++;
            await this.recordFailure(item, error);
          }
        }
        if (pageItems.items.length < perPage) {
          break;
        }
      }
    }
    return summary;
  }

  async syncSingleRepository(
    githubId: bigint,
  ): Promise<"created" | "updated" | "skipped_private"> {
    let data;
    try {
      data = await this.client.getRepositoryById(githubId);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message.slice(0, 500)
          : "Unknown ingestion error";
      const unavailable =
        error instanceof GithubApiError && error.status === 404;
      this.logger.warn(
        { githubId: githubId.toString(), err: message },
        "repository lookup failed during sync",
      );
      await this.prisma.repository.updateMany({
        where: { githubId },
        data: {
          syncError: message,
          ...(unavailable ? { archived: true } : {}),
        },
      });
      throw error;
    }
    if (data.isPrivate) {
      this.logger.warn(
        { githubId: githubId.toString() },
        "skipping private repository during sync",
      );
      await this.prisma.repository.updateMany({
        where: { githubId },
        data: {
          archived: true,
          syncError: "Repository is private or unavailable",
        },
      });
      return "skipped_private";
    }
    try {
      return await this.upsertRepository(data);
    } catch (error) {
      await this.recordFailure(data, error);
      throw error;
    }
  }

  async listStaleRepositoryIds(
    olderThan: Date,
    limit: number,
  ): Promise<string[]> {
    const rows = await this.prisma.repository.findMany({
      where: {
        OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: olderThan } }],
      },
      select: { id: true },
      orderBy: [{ lastSyncedAt: "asc" }, { id: "asc" }],
      take: Math.min(Math.max(limit, 1), 500),
    });
    return rows.map((row) => row.id);
  }
}
