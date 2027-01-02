import type { PgBoss } from "pg-boss";
import type { DatabaseClient } from "../db/client.js";
import { GithubIngestionService } from "../ingestion/service.js";
import type { Logger } from "../logger.js";
import {
  processRecommendationRun,
} from "../recommendations/service.js";
import {
  jobQueueNames,
  prismaTransactionDb,
  type QueuePolicyOptions,
  defaultQueuePolicy,
} from "./boss.js";
import {
  githubIngestionPayloadSchema,
  recommendationRefreshPayloadSchema,
  repositorySyncPayloadSchema,
} from "./payloads.js";

export interface JobServiceDeps {
  boss: PgBoss;
  prisma: DatabaseClient;
  ingestion: GithubIngestionService;
  logger: Logger;
  queuePolicy?: QueuePolicyOptions;
  pollingIntervalSeconds?: number;
  staleRunningMs?: number;
}

export const staleRunningMs = 15 * 60 * 1000;

export class JobService {
  private readonly boss: PgBoss;
  private readonly prisma: DatabaseClient;
  private readonly ingestion: GithubIngestionService;
  private readonly logger: Logger;
  private readonly queuePolicy: QueuePolicyOptions;
  private readonly pollingIntervalSeconds: number;
  private readonly staleRunningMs: number;
  private stopped = false;

  constructor(deps: JobServiceDeps) {
    this.boss = deps.boss;
    this.prisma = deps.prisma;
    this.ingestion = deps.ingestion;
    this.logger = deps.logger;
    this.queuePolicy = deps.queuePolicy ?? defaultQueuePolicy;
    this.pollingIntervalSeconds = deps.pollingIntervalSeconds ?? 5;
    this.staleRunningMs = deps.staleRunningMs ?? staleRunningMs;
  }

  private workOptions(concurrency: number) {
    return {
      localConcurrency: concurrency,
      pollingIntervalSeconds: this.pollingIntervalSeconds,
    };
  }

  async start(): Promise<void> {
    this.boss.on("error", (error) => {
      this.logger.error({ err: error }, "pg-boss error");
    });
    await this.boss.start();

    for (const name of Object.values(jobQueueNames)) {
      await this.boss.createQueue(name, this.queuePolicy);
    }

    await this.boss
      .schedule(jobQueueNames.githubIngestion, "0 6 * * *", {}, { tz: "UTC" })
      .catch((error: unknown) => {
        this.logger.warn(
          { err: error },
          "failed to register the daily ingestion schedule",
        );
      });

    await this.boss.work(
      jobQueueNames.githubIngestion,
      this.workOptions(1),
      async (jobs) => {
        for (const job of jobs) {
          githubIngestionPayloadSchema.parse(job.data ?? {});
        }
        const summary = await this.ingestion.sync();
        this.logger.info({ summary }, "scheduled ingestion finished");
      },
    );

    await this.boss.work(
      jobQueueNames.repositorySync,
      this.workOptions(2),
      async (jobs) => {
        for (const job of jobs) {
          const payload = repositorySyncPayloadSchema.parse(job.data);
          const repository = await this.prisma.repository.findUnique({
            where: { id: payload.repositoryId },
            select: { githubId: true },
          });
          if (!repository) {
            this.logger.warn(
              { repositoryId: payload.repositoryId },
              "repository sync job referenced a missing repository",
            );
            continue;
          }
          await this.ingestion.syncSingleRepository(repository.githubId);
        }
      },
    );

    await this.boss.work(
      jobQueueNames.recommendationRefresh,
      this.workOptions(2),
      async (jobs) => {
        for (const job of jobs) {
          const payload = recommendationRefreshPayloadSchema.parse(job.data);
          await this.processRunWithDrain(payload.userId, payload.runId);
        }
      },
    );

    this.logger.info("job workers started");
  }

  private async processRunWithDrain(
    userId: string,
    runId: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const run = await this.prisma.recommendationRun.findFirst({
        where: { id: runId, userId },
      });
      if (!run) {
        this.logger.warn(
          { userId, runId },
          "recommendation job referenced a missing run",
        );
        return;
      }
      if (run.status === "FAILED") {
        await this.prisma.recommendationRun.update({
          where: { id: runId },
          data: { status: "PENDING", errorMessage: null },
        });
      }
      if (run.status === "RUNNING") {
        const abandoned =
          run.startedAt !== null &&
          Date.now() - run.startedAt.getTime() > this.staleRunningMs;
        if (!abandoned) {
          return;
        }
        const recovered = await this.prisma.recommendationRun.updateMany({
          where: { id: runId, status: "RUNNING" },
          data: { status: "PENDING", errorMessage: null },
        });
        if (recovered.count !== 1) {
          return;
        }
      }
      await processRecommendationRun(this.prisma, userId, runId);

      const next = await this.prisma.recommendationRun.findFirst({
        where: { userId, status: "PENDING" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      if (!next) {
        return;
      }
      runId = next.id;
    }
  }

  async enqueueGithubIngestion(): Promise<string | null> {
    return this.boss.send(
      jobQueueNames.githubIngestion,
      {},
      { singletonKey: "github-ingestion", singletonSeconds: 300 },
    );
  }

  async enqueueRepositorySync(repositoryId: string): Promise<string | null> {
    return this.boss.send(
      jobQueueNames.repositorySync,
      { repositoryId },
      { singletonKey: repositoryId, singletonSeconds: 120 },
    );
  }

  async enqueueRecommendationRefresh(userId: string): Promise<{
    runId: string;
    status: string;
    jobId: string | null;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const run = await tx.recommendationRun.create({
        data: { userId, status: "PENDING" },
      });
      let jobId = await this.boss.send(
        jobQueueNames.recommendationRefresh,
        { userId, runId: run.id },
        {
          singletonKey: userId,
          singletonSeconds: 60,
          db: prismaTransactionDb(tx),
        },
      );
      if (jobId === null) {
        const existing = await tx.recommendationRun.findFirst({
          where: {
            userId,
            id: { not: run.id },
            status: { in: ["PENDING", "RUNNING"] },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        if (existing) {
          await tx.recommendationRun.delete({ where: { id: run.id } });
          return { runId: existing.id, status: existing.status, jobId };
        }
        jobId = await this.boss.send(
          jobQueueNames.recommendationRefresh,
          { userId, runId: run.id },
          { db: prismaTransactionDb(tx) },
        );
      }
      return { runId: run.id, status: run.status, jobId };
    });
  }

  async stop(timeoutMs = 7000): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    await this.boss.stop({ graceful: true, timeout: timeoutMs });
  }
}
