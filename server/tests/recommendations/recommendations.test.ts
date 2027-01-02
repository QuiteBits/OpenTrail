import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createApp } from "../../src/app.js";
import { sessionCookieName } from "../../src/auth/cookies.js";
import { SessionService } from "../../src/auth/sessions.js";
import { loadConfig } from "../../src/config.js";
import {
  createPrismaClient,
  type DatabaseClient,
} from "../../src/db/client.js";
import { createLogger } from "../../src/logger.js";
import {
  generateRecommendations,
  getLatestRecommendations,
} from "../../src/recommendations/service.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

let prisma: DatabaseClient | undefined;

async function seedUser() {
  const user = await prisma!.user.create({
    data: { githubId: 9001n, login: "reco-user" },
  });
  await prisma!.userPreferences.create({
    data: {
      userId: user.id,
      languages: ["TypeScript"],
      topics: ["cli"],
      experienceLevel: "BEGINNER",
    },
  });
  const sessions = new SessionService(prisma!, 30);
  const { token } = await sessions.createSession(user.id);
  return { user, cookie: `${sessionCookieName}=${token}` };
}

async function seedRepository(githubId: bigint, overrides = {}) {
  return prisma!.repository.create({
    data: {
      githubId,
      fullName: `owner/repo-${githubId.toString()}`,
      htmlUrl: `https://github.com/owner/repo-${githubId.toString()}`,
      language: "TypeScript",
      stars: 100,
      hasGoodFirstIssueLabel: true,
      lastSyncedAt: new Date(),
      topics: { create: [{ topic: "cli" }] },
      ...overrides,
    },
  });
}

describeDb("recommendations (integration)", () => {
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
  });

  it("generates, persists and returns ranked recommendations with reasons", async () => {
    const { user } = await seedUser();
    const matching = await seedRepository(1n);
    await seedRepository(2n, {
      language: "Go",
      hasGoodFirstIssueLabel: false,
      topics: { create: [{ topic: "web" }] },
    });
    await seedRepository(3n, { archived: true });

    const run = await generateRecommendations(prisma!, user.id);
    expect(run.status).toBe("COMPLETED");

    const latest = await getLatestRecommendations(prisma!, user.id);
    expect(latest.run?.id).toBe(run.id);
    expect(latest.stale).toBe(false);
    expect(latest.recommendations).toHaveLength(2);
    expect(latest.recommendations[0]?.repositoryId).toBe(matching.id);
    expect(latest.recommendations[0]?.rank).toBe(1);
    expect(latest.recommendations[0]?.reasons.join(" ")).toContain(
      "preferred language",
    );
    expect(latest.recommendations[0]?.project.fullName).toBe("owner/repo-1");
  });

  it("handles users without preferences and an empty catalogue", async () => {
    const user = await prisma!.user.create({
      data: { githubId: 9002n, login: "no-prefs" },
    });
    const run = await generateRecommendations(prisma!, user.id);
    expect(run.status).toBe("COMPLETED");
    const latest = await getLatestRecommendations(prisma!, user.id);
    expect(latest.recommendations).toEqual([]);
  });

  it("POST /refresh returns 202 with a pending run and schedules processing", async () => {
    const { user, cookie } = await seedUser();
    await seedRepository(9n);
    const processRefresh = vi.fn(async () => undefined);
    const application = createApp({
      logger: createLogger("silent"),
      prisma: prisma!,
      config: loadConfig({ NODE_ENV: "test" }),
      processRecommendationRefresh: processRefresh,
    });

    const res = await request(application)
      .post("/api/v1/recommendations/refresh")
      .set("Cookie", cookie)
      .expect(202);
    expect(res.body.status).toBe("PENDING");
    expect(res.body.runId).toBeTypeOf("string");

    await new Promise((resolve) => setImmediate(resolve));
    expect(processRefresh).toHaveBeenCalledWith(user.id, res.body.runId);
    const stored = await prisma!.recommendationRun.findUnique({
      where: { id: res.body.runId },
    });
    expect(stored?.status).toBe("PENDING");
  });

  it("drains an accepted refresh during server close", async () => {
    const { startServer } = await import("../../src/server.js");
    const { cookie } = await seedUser();
    await seedRepository(21n);
    const running = startServer(
      loadConfig({ HOST: "127.0.0.1", PORT: "0", NODE_ENV: "test" }),
      createLogger("silent"),
      prisma!,
    );
    try {
      await new Promise<void>((resolve) => {
        if (running.server.listening) {
          resolve();
          return;
        }
        running.server.once("listening", resolve);
      });
      const res = await fetch(
        `http://127.0.0.1:${running.port}/api/v1/recommendations/refresh`,
        { method: "POST", headers: { Cookie: cookie } },
      );
      expect(res.status).toBe(202);
      const body = (await res.json()) as { runId: string };
      await running.close();
      const run = await prisma!.recommendationRun.findUnique({
        where: { id: body.runId },
      });
      expect(run?.status).toBe("COMPLETED");
    } finally {
      await running.close().catch(() => undefined);
    }
  });

  it("requires authentication and reports an empty state before any run", async () => {
    const { cookie } = await seedUser();
    const application = createApp({
      logger: createLogger("silent"),
      prisma: prisma!,
      config: loadConfig({ NODE_ENV: "test" }),
    });
    await request(application).get("/api/v1/recommendations").expect(401);
    const res = await request(application)
      .get("/api/v1/recommendations")
      .set("Cookie", cookie)
      .expect(200);
    expect(res.body).toEqual({
      run: null,
      stale: true,
      recommendations: [],
    });
  });
});
