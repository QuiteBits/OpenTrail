import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  createPrismaClient,
  type DatabaseClient,
} from "../../src/db/client.js";
import {
  GithubApiError,
  type GithubClient,
  type GithubLabelSignals,
  type GithubRepositoryData,
  type GithubSearchPage,
} from "../../src/github/client.js";
import { GithubIngestionService } from "../../src/ingestion/service.js";
import { createBoss, prismaTransactionDb } from "../../src/jobs/boss.js";
import { JobService } from "../../src/jobs/service.js";
import { createLogger } from "../../src/logger.js";

function repoData(
  overrides: Partial<GithubRepositoryData> = {},
): GithubRepositoryData {
  return {
    githubId: 424200n,
    isPrivate: false,
    fullName: "owner/syncme",
    htmlUrl: "https://github.com/owner/syncme",
    description: "Sync me",
    language: "TypeScript",
    stars: 10,
    forks: 1,
    openIssues: 2,
    hasIssues: true,
    isFork: false,
    archived: false,
    topics: ["cli"],
    ...overrides,
  };
}

class FakeGithubClient implements GithubClient {
  byId = repoData();
  failByIdTimes = 0;
  byIdError: Error | undefined;
  byIdCalls = 0;
  searchCalls = 0;

  async searchRepositories(): Promise<GithubSearchPage> {
    this.searchCalls++;
    return { items: [this.byId], totalCount: 1 };
  }

  async getRepositoryById(): Promise<GithubRepositoryData> {
    this.byIdCalls++;
    if (this.byIdError) {
      throw this.byIdError;
    }
    if (this.failByIdTimes > 0) {
      this.failByIdTimes--;
      throw new GithubApiError("http_error", "transient boom", 503);
    }
    return this.byId;
  }

  async getRepositoryLanguages(): Promise<Map<string, number>> {
    return new Map([["TypeScript", 100]]);
  }

  async getLabelSignals(): Promise<GithubLabelSignals> {
    return { hasGoodFirstIssue: true, hasHelpWanted: false };
  }
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

let prisma: DatabaseClient | undefined;
let fake: FakeGithubClient;
let jobs: JobService | undefined;

async function truncateAll() {
  await prisma!.$executeRawUnsafe(
    `TRUNCATE "Session", "OAuthLoginState", "RecommendationResult", "RecommendationRun", "Bookmark", "RepositoryTopic", "RepositoryLanguage", "UserPreferences", "Repository", "User" CASCADE`,
  );
  await prisma!.$executeRawUnsafe(
    `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'pgboss' AND table_name = 'job') THEN DELETE FROM pgboss.job; END IF; END $$`,
  );
}

describeDb("pg-boss jobs (integration)", () => {
  beforeAll(() => {
    if (testDatabaseUrl) {
      prisma = createPrismaClient(testDatabaseUrl);
    }
  });

  afterAll(async () => {
    await jobs?.stop().catch(() => undefined);
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    if (!prisma || !testDatabaseUrl) {
      throw new Error("TEST_DATABASE_URL is not set");
    }
    await jobs?.stop().catch(() => undefined);
    jobs = undefined;
    await truncateAll();
    fake = new FakeGithubClient();
  });

  async function startJobs() {
    const boss = createBoss(testDatabaseUrl!);
    const ingestion = new GithubIngestionService(
      prisma!,
      fake,
      createLogger("silent"),
    );
    jobs = new JobService({
      boss,
      prisma: prisma!,
      ingestion,
      logger: createLogger("silent"),
      pollingIntervalSeconds: 1,
      queuePolicy: {
        retryLimit: 3,
        retryDelay: 1,
        retryBackoff: true,
        retryDelayMax: 5,
        expireInSeconds: 120,
        retentionSeconds: 3600,
        deleteAfterSeconds: 3600,
      },
    });
    await jobs.start();
    return jobs;
  }

  it("processes a recommendation refresh enqueued transactionally with its run", async () => {
    const service = await startJobs();
    const user = await prisma!.user.create({
      data: { githubId: 31337n, login: "job-user" },
    });
    await prisma!.repository.create({
      data: {
        githubId: 1n,
        fullName: "owner/job-repo",
        htmlUrl: "https://github.com/owner/job-repo",
        language: "TypeScript",
        lastSyncedAt: new Date(),
      },
    });

    const enqueued = await service.enqueueRecommendationRefresh(user.id);
    expect(enqueued.jobId).not.toBeNull();

    await vi.waitFor(
      async () => {
        const run = await prisma!.recommendationRun.findUnique({
          where: { id: enqueued.runId },
        });
        expect(run?.status).toBe("COMPLETED");
      },
      { timeout: 15000, interval: 250 },
    );
  });

  it("rolls back the job when the enqueue transaction rolls back", async () => {
    const user = await prisma!.user.create({
      data: { githubId: 31338n, login: "rollback-user" },
    });
    const bossClient = createBoss(testDatabaseUrl!);
    await bossClient.start();
    let sentJobId: string | null = null;
    try {
      await bossClient.createQueue("recommendation-refresh");
      await expect(
        prisma!.$transaction(async (tx) => {
          const run = await tx.recommendationRun.create({
            data: { userId: user.id, status: "PENDING" },
          });
          sentJobId = await bossClient.send(
            "recommendation-refresh",
            { userId: user.id, runId: run.id },
            { singletonKey: user.id, db: prismaTransactionDb(tx) },
          );
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
    } finally {
      await bossClient.stop({ graceful: true }).catch(() => undefined);
    }

    expect(sentJobId).not.toBeNull();
    expect(await prisma!.recommendationRun.count()).toBe(0);
    const rows = await prisma!.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM pgboss.job WHERE id = CAST(${sentJobId} AS uuid)`;
    expect(rows[0]?.count).toBe(0);
  });

  it("recovers an abandoned RUNNING run when its job is retried", async () => {
    const service = await startJobs();
    void service;
    const user = await prisma!.user.create({
      data: { githubId: 31340n, login: "abandoned-user" },
    });
    const run = await prisma!.recommendationRun.create({
      data: {
        userId: user.id,
        status: "RUNNING",
        startedAt: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    const bossClient = createBoss(testDatabaseUrl!);
    await bossClient.start();
    try {
      await bossClient.send("recommendation-refresh", {
        userId: user.id,
        runId: run.id,
      });
    } finally {
      await bossClient.stop({ graceful: true }).catch(() => undefined);
    }
    await vi.waitFor(
      async () => {
        const stored = await prisma!.recommendationRun.findUnique({
          where: { id: run.id },
        });
        expect(stored?.status).toBe("COMPLETED");
      },
      { timeout: 15000, interval: 250 },
    );
  });

  it("syncs a repository through the repository-sync queue with retries", async () => {
    const service = await startJobs();
    const stored = await prisma!.repository.create({
      data: {
        githubId: 424200n,
        fullName: "owner/syncme",
        htmlUrl: "https://github.com/owner/syncme",
        stars: 1,
      },
    });
    fake.failByIdTimes = 1;
    fake.byId = repoData({ stars: 999 });

    await service.enqueueRepositorySync(stored.id);

    await vi.waitFor(
      async () => {
        const row = await prisma!.repository.findUnique({
          where: { id: stored.id },
        });
        expect(row?.stars).toBe(999);
        expect(row?.lastSyncedAt).not.toBeNull();
      },
      { timeout: 20000, interval: 250 },
    );
    expect(fake.byIdCalls).toBeGreaterThanOrEqual(2);
  });

  it("hides a repository that became private during sync", async () => {
    const service = await startJobs();
    const stored = await prisma!.repository.create({
      data: {
        githubId: 424200n,
        fullName: "owner/syncme",
        htmlUrl: "https://github.com/owner/syncme",
        stars: 42,
        lastSyncedAt: new Date(),
      },
    });
    fake.byId = repoData({ isPrivate: true, stars: 999 });
    await service.enqueueRepositorySync(stored.id);
    await vi.waitFor(
      async () => {
        const row = await prisma!.repository.findUnique({
          where: { id: stored.id },
        });
        expect(row?.archived).toBe(true);
        expect(row?.stars).toBe(42);
      },
      { timeout: 15000, interval: 250 },
    );
  });

  it("records and hides a repository that returns 404 during sync", async () => {
    const service = await startJobs();
    const stored = await prisma!.repository.create({
      data: {
        githubId: 424200n,
        fullName: "owner/syncme",
        htmlUrl: "https://github.com/owner/syncme",
        stars: 42,
        lastSyncedAt: new Date(),
      },
    });
    fake.byIdError = new GithubApiError("http_error", "Not Found", 404);
    await service.enqueueRepositorySync(stored.id);
    await vi.waitFor(
      async () => {
        const row = await prisma!.repository.findUnique({
          where: { id: stored.id },
        });
        expect(row?.archived).toBe(true);
        expect(row?.syncError).toContain("Not Found");
      },
      { timeout: 20000, interval: 250 },
    );
  });

  it("runs ingestion through the github-ingestion queue", async () => {
    const service = await startJobs();
    await service.enqueueGithubIngestion();
    await vi.waitFor(
      async () => {
        expect(await prisma!.repository.count()).toBe(1);
      },
      { timeout: 15000, interval: 250 },
    );
  });

  it("duplicate recommendation processing does not duplicate results", async () => {
    const { processRecommendationRun } =
      await import("../../src/recommendations/service.js");
    const user = await prisma!.user.create({
      data: { githubId: 31339n, login: "dup-user" },
    });
    await prisma!.repository.create({
      data: {
        githubId: 2n,
        fullName: "owner/dup-repo",
        htmlUrl: "https://github.com/owner/dup-repo",
        lastSyncedAt: new Date(),
      },
    });
    const run = await prisma!.recommendationRun.create({
      data: { userId: user.id, status: "PENDING" },
    });
    await processRecommendationRun(prisma!, user.id, run.id);
    const second = await processRecommendationRun(prisma!, user.id, run.id);
    expect(second.status).toBe("COMPLETED");
    expect(
      await prisma!.recommendationResult.count({ where: { runId: run.id } }),
    ).toBe(1);
  });

  it("stops gracefully and tolerates a second stop", async () => {
    const service = await startJobs();
    await service.stop();
    await service.stop();
    jobs = undefined;
  });
});
