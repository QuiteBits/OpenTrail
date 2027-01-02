import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import { createLogger } from "../../src/logger.js";

function repoData(
  overrides: Partial<GithubRepositoryData> = {},
): GithubRepositoryData {
  return {
    githubId: 777001n,
    isPrivate: false,
    fullName: "owner/project-one",
    htmlUrl: "https://github.com/owner/project-one",
    description: "First project",
    language: "TypeScript",
    stars: 100,
    forks: 5,
    openIssues: 3,
    hasIssues: true,
    isFork: false,
    archived: false,
    topics: ["Beginner-Friendly", " OSS ", "beginner-friendly"],
    ...overrides,
  };
}

class FakeGithubClient implements GithubClient {
  repos: GithubRepositoryData[] = [repoData()];
  languages = new Map<string, number>([["TypeScript", 1200]]);
  signals: GithubLabelSignals = {
    hasGoodFirstIssue: true,
    hasHelpWanted: false,
  };
  queriesSeen: string[] = [];
  failLanguagesFor = new Set<string>();
  rateLimitLanguagesFor = new Set<string>();

  async searchRepositories(
    query: string,
    options: { page: number },
  ): Promise<GithubSearchPage> {
    this.queriesSeen.push(query);
    if (options.page > 1) {
      return { items: [], totalCount: this.repos.length };
    }
    return { items: this.repos, totalCount: this.repos.length };
  }

  async getRepositoryById(githubId: bigint): Promise<GithubRepositoryData> {
    const found = this.repos.find((repo) => repo.githubId === githubId);
    if (!found) {
      throw new GithubApiError("http_error", "not found", 404);
    }
    return found;
  }

  async getRepositoryLanguages(fullName: string): Promise<Map<string, number>> {
    if (this.rateLimitLanguagesFor.has(fullName)) {
      throw new GithubApiError("rate_limited", "limited", 403);
    }
    if (this.failLanguagesFor.has(fullName)) {
      throw new GithubApiError("http_error", "boom", 500);
    }
    return new Map(this.languages);
  }

  async getLabelSignals(): Promise<GithubLabelSignals> {
    return this.signals;
  }
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

let prisma: DatabaseClient | undefined;
let fake: FakeGithubClient;
let service: GithubIngestionService;

describeDb("github ingestion service (integration)", () => {
  beforeAll(() => {
    if (testDatabaseUrl) {
      prisma = createPrismaClient(testDatabaseUrl);
    }
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    if (!prisma) {
      throw new Error("TEST_DATABASE_URL is not set");
    }
    await prisma.$executeRawUnsafe(
      `TRUNCATE "Session", "OAuthLoginState", "RecommendationResult", "RecommendationRun", "Bookmark", "RepositoryTopic", "RepositoryLanguage", "UserPreferences", "Repository", "User" CASCADE`,
    );
    fake = new FakeGithubClient();
    service = new GithubIngestionService(prisma, fake, createLogger("silent"));
  });

  it("creates repositories with normalized topics, languages and label signals", async () => {
    const summary = await service.sync({ queries: ["q"] });
    expect(summary).toMatchObject({ scanned: 1, created: 1, failed: 0 });

    const stored = await prisma!.repository.findFirst({
      include: { languages: true, topics: true },
    });
    expect(stored?.githubId).toBe(777001n);
    expect(stored?.hasGoodFirstIssueLabel).toBe(true);
    expect(stored?.hasHelpWantedLabel).toBe(false);
    expect(stored?.labelSignalsObservedAt).toBeInstanceOf(Date);
    expect(stored?.lastSyncedAt).toBeInstanceOf(Date);
    expect(stored?.syncError).toBeNull();
    expect(stored?.topics.map((topic) => topic.topic)).toEqual([
      "beginner-friendly",
      "oss",
    ]);
    expect(stored?.languages).toHaveLength(1);
  });

  it("is idempotent: a second sync updates instead of duplicating", async () => {
    await service.sync({ queries: ["q"] });
    await prisma!.repository.updateMany({
      data: { lastSyncedAt: new Date(Date.now() - 48 * 60 * 60 * 1000) },
    });
    fake.repos = [repoData({ stars: 250 })];
    fake.languages = new Map([["Go", 50]]);
    const summary = await service.sync({ queries: ["q"] });
    expect(summary).toMatchObject({ created: 0, updated: 1 });
    expect(await prisma!.repository.count()).toBe(1);
    const stored = await prisma!.repository.findFirst({
      include: { languages: true },
    });
    expect(stored?.stars).toBe(250);
    expect(stored?.languages.map((row) => row.language)).toEqual(["Go"]);
  });

  it("records per-repository failures and continues with other repositories", async () => {
    await prisma!.repository.create({
      data: {
        githubId: 777001n,
        fullName: "owner/project-one",
        htmlUrl: "https://github.com/owner/project-one",
      },
    });
    fake.repos = [
      repoData(),
      repoData({
        githubId: 777002n,
        fullName: "owner/project-two",
        htmlUrl: "https://github.com/owner/project-two",
      }),
    ];
    fake.failLanguagesFor.add("owner/project-one");

    const summary = await service.sync({ queries: ["q"] });
    expect(summary.failed).toBe(1);
    expect(summary.created).toBe(1);
    const failed = await prisma!.repository.findUnique({
      where: { githubId: 777001n },
    });
    expect(failed?.syncError).toContain("boom");
  });

  it("records an observed archive transition even when enrichment fails", async () => {
    const storedRepo = await prisma!.repository.create({
      data: {
        githubId: 777001n,
        fullName: "owner/project-one",
        htmlUrl: "https://github.com/owner/project-one",
        archived: false,
        lastSyncedAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
      },
    });
    fake.repos = [repoData({ archived: true })];
    fake.failLanguagesFor.add("owner/project-one");

    const summary = await service.sync({ queries: ["q"] });
    expect(summary.failed).toBe(1);
    const stored = await prisma!.repository.findUnique({
      where: { id: storedRepo.id },
    });
    expect(stored?.archived).toBe(true);
    expect(stored?.syncError).toContain("boom");
  });

  it("persists a failure stub for a brand-new repository whose enrichment fails", async () => {
    fake.failLanguagesFor.add("owner/project-one");
    const summary = await service.sync({ queries: ["q"] });
    expect(summary.failed).toBe(1);
    const stored = await prisma!.repository.findUnique({
      where: { githubId: 777001n },
    });
    expect(stored).not.toBeNull();
    expect(stored?.syncError).toContain("boom");
    expect(stored?.lastSyncedAt).toBeNull();
    const staleIds = await service.listStaleRepositoryIds(new Date(), 10);
    expect(staleIds).toContain(stored!.id);
  });

  it("skips enrichment for freshly synced repositories so later queries still run", async () => {
    await service.sync({ queries: ["query-a"] });
    fake.rateLimitLanguagesFor.add("owner/project-one");
    const summary = await service.sync({
      queries: ["query-a", "query-b"],
    });
    expect(summary.failed).toBe(0);
    expect(summary.stoppedReason).toBeUndefined();
    expect(fake.queriesSeen).toContain("query-b");
    expect(await prisma!.repository.count()).toBe(1);
  });

  it("stops the sync when the GitHub rate limit is reached mid-run", async () => {
    fake.rateLimitLanguagesFor.add("owner/project-one");
    const summary = await service.sync({ queries: ["q"] });
    expect(summary.stoppedReason).toBe("rate_limited");
    const stub = await prisma!.repository.findUnique({
      where: { githubId: 777001n },
    });
    expect(stub?.lastSyncedAt).toBeNull();
    expect(stub?.syncError).toContain("limited");
  });

  it("reserves discovery budget for every query instead of starving later ones", async () => {
    const summary = await service.sync({
      queries: ["query-a", "query-b", "query-c"],
      maxRepositories: 3,
    });
    expect(fake.queriesSeen).toEqual(["query-a", "query-b", "query-c"]);
    expect(summary.scanned).toBe(3);
    expect(summary.created).toBe(1);
    expect(summary.updated).toBe(0);
  });

  it("invalidates a previously synced repository that search now returns as private", async () => {
    const storedRepo = await prisma!.repository.create({
      data: {
        githubId: 777001n,
        fullName: "owner/project-one",
        htmlUrl: "https://github.com/owner/project-one",
        archived: false,
        lastSyncedAt: new Date(),
      },
    });
    fake.repos = [repoData({ isPrivate: true })];
    const summary = await service.sync({ queries: ["q"] });
    expect(summary.scanned).toBe(0);
    const stored = await prisma!.repository.findUnique({
      where: { id: storedRepo.id },
    });
    expect(stored?.archived).toBe(true);
  });

  it("never stores private repositories returned by search", async () => {
    fake.repos = [
      repoData({ isPrivate: true }),
      repoData({
        githubId: 777003n,
        fullName: "owner/public-one",
        htmlUrl: "https://github.com/owner/public-one",
      }),
    ];
    const summary = await service.sync({ queries: ["q"] });
    expect(summary.scanned).toBe(1);
    expect(summary.created).toBe(1);
    expect(
      await prisma!.repository.findUnique({
        where: { githubId: 777001n },
      }),
    ).toBeNull();
  });

  it("lists stale repositories (never synced or synced before the cutoff)", async () => {
    const fresh = await prisma!.repository.create({
      data: {
        githubId: 1n,
        fullName: "owner/fresh",
        htmlUrl: "https://github.com/owner/fresh",
        lastSyncedAt: new Date(),
      },
    });
    const stale = await prisma!.repository.create({
      data: {
        githubId: 2n,
        fullName: "owner/stale",
        htmlUrl: "https://github.com/owner/stale",
        lastSyncedAt: new Date(Date.now() - 1000 * 60 * 60 * 24),
      },
    });
    const never = await prisma!.repository.create({
      data: {
        githubId: 3n,
        fullName: "owner/never",
        htmlUrl: "https://github.com/owner/never",
      },
    });
    const ids = await service.listStaleRepositoryIds(
      new Date(Date.now() - 60_000),
      10,
    );
    expect(ids).toContain(stale.id);
    expect(ids).toContain(never.id);
    expect(ids).not.toContain(fresh.id);
  });
});
