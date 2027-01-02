import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import {
  createPrismaClient,
  type DatabaseClient,
} from "../../src/db/client.js";
import { createLogger } from "../../src/logger.js";

describe("projects catalogue not configured", () => {
  it("returns 503 when no database is configured", async () => {
    const app = createApp({ logger: createLogger("silent") });
    const res = await request(app).get("/api/v1/projects").expect(503);
    expect(res.body.error.code).toBe("database_not_configured");
  });
});

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

let prisma: DatabaseClient | undefined;

async function seed() {
  if (!prisma) {
    throw new Error("TEST_DATABASE_URL is not set");
  }
  const alpha = await prisma.repository.create({
    data: {
      githubId: 1001n,
      fullName: "owner/alpha",
      htmlUrl: "https://github.com/owner/alpha",
      description: "A friendly CLI for beginners",
      language: "TypeScript",
      stars: 500,
      hasGoodFirstIssueLabel: true,
      labelSignalsObservedAt: new Date(),
      lastSyncedAt: new Date(),
      topics: { create: [{ topic: "cli" }, { topic: "beginner-friendly" }] },
      languages: { create: [{ language: "TypeScript", bytes: 900 }] },
    },
  });
  const beta = await prisma.repository.create({
    data: {
      githubId: 1002n,
      fullName: "owner/beta",
      htmlUrl: "https://github.com/owner/beta",
      description: "Backend toolkit",
      language: "Go",
      stars: 500,
      lastSyncedAt: new Date(),
      topics: { create: [{ topic: "backend" }] },
    },
  });
  await prisma.repository.create({
    data: {
      githubId: 1003n,
      fullName: "owner/gamma",
      htmlUrl: "https://github.com/owner/gamma",
      description: "Archived experiment",
      language: "TypeScript",
      stars: 9000,
      archived: true,
    },
  });
  return { alpha, beta };
}

describeDb("project discovery api (integration)", () => {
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

  function app() {
    if (!prisma) {
      throw new Error("TEST_DATABASE_URL is not set");
    }
    return createApp({
      logger: createLogger("silent"),
      prisma,
      config: loadConfig({ NODE_ENV: "test" }),
    });
  }

  it("lists non-archived projects in deterministic star order with a stable envelope", async () => {
    const { alpha, beta } = await seed();
    const application = app();

    await prisma!.repository.update({
      where: { id: beta.id },
      data: { stars: 900 },
    });
    const byStars = await request(application)
      .get("/api/v1/projects")
      .expect(200);
    expect(byStars.body.total).toBe(2);
    expect(byStars.body.page).toBe(1);
    expect(byStars.body.pageSize).toBe(20);
    expect(
      byStars.body.items.map((item: { id: string }) => item.id),
    ).toEqual([beta.id, alpha.id]);
    expect(byStars.body.items[0].syncError).toBeUndefined();

    const sameInstant = new Date("2027-01-01T00:00:00Z");
    await prisma!.repository.updateMany({
      where: { id: { in: [alpha.id, beta.id] } },
      data: { stars: 500, updatedAt: sameInstant },
    });
    const tied = await request(application)
      .get("/api/v1/projects")
      .expect(200);
    expect(tied.body.items.map((item: { id: string }) => item.id)).toEqual(
      [alpha.id, beta.id].sort(),
    );
  });

  it("filters by language, topic, search, minStars and good-first-issue", async () => {
    await seed();
    const application = app();

    const byLanguage = await request(application)
      .get("/api/v1/projects?language=typescript")
      .expect(200);
    expect(byLanguage.body.items.map((i: { fullName: string }) => i.fullName)).toEqual([
      "owner/alpha",
    ]);

    const byTopic = await request(application)
      .get("/api/v1/projects?topic=BEGINNER-FRIENDLY")
      .expect(200);
    expect(byTopic.body.total).toBe(1);

    const bySearch = await request(application)
      .get("/api/v1/projects?search=toolkit")
      .expect(200);
    expect(bySearch.body.items[0].fullName).toBe("owner/beta");

    const byNameSearch = await request(application)
      .get("/api/v1/projects?search=ALPHA")
      .expect(200);
    expect(byNameSearch.body.total).toBe(1);

    const byStars = await request(application)
      .get("/api/v1/projects?minStars=501")
      .expect(200);
    expect(byStars.body.total).toBe(0);
    expect(byStars.body.items).toEqual([]);

    const byLabel = await request(application)
      .get("/api/v1/projects?goodFirstIssue=true")
      .expect(200);
    expect(byLabel.body.items.map((i: { fullName: string }) => i.fullName)).toEqual([
      "owner/alpha",
    ]);
  });

  it("paginates with bounded page sizes", async () => {
    await seed();
    const application = app();
    const page1 = await request(application)
      .get("/api/v1/projects?page=1&pageSize=1")
      .expect(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.total).toBe(2);
    expect(page1.body.totalPages).toBe(2);
    const page3 = await request(application)
      .get("/api/v1/projects?page=3&pageSize=1")
      .expect(200);
    expect(page3.body.items).toEqual([]);
    expect(page3.body.total).toBe(2);
  });

  it("rejects invalid filters with 400 validation_failed", async () => {
    const application = app();
    for (const url of [
      "/api/v1/projects?pageSize=51",
      "/api/v1/projects?page=0",
      "/api/v1/projects?sort=bogus",
      "/api/v1/projects?minStars=-1",
      "/api/v1/projects?unknownParam=1",
      "/api/v1/projects?goodFirstIssue=yes",
    ]) {
      const res = await request(application).get(url).expect(400);
      expect(res.body.error.code).toBe("validation_failed");
    }
  });

  it("returns project detail with DTO fields, 404 for unknown ids and 400 for malformed ids", async () => {
    const { alpha } = await seed();
    const application = app();

    const detail = await request(application)
      .get(`/api/v1/projects/${alpha.id}`)
      .expect(200);
    expect(detail.body.project.fullName).toBe("owner/alpha");
    expect(detail.body.project.topics).toEqual(["beginner-friendly", "cli"]);
    expect(detail.body.project.languages).toEqual([
      { language: "TypeScript", bytes: 900 },
    ]);
    expect(detail.body.project.syncError).toBeUndefined();
    expect(detail.body.project.githubId).toBeUndefined();

    const missing = await request(application)
      .get(`/api/v1/projects/${randomUUID()}`)
      .expect(404);
    expect(missing.body.error.code).toBe("project_not_found");

    const malformed = await request(application)
      .get("/api/v1/projects/not-a-uuid")
      .expect(400);
    expect(malformed.body.error.code).toBe("validation_failed");

    const badEncoding = await request(application)
      .get("/api/v1/projects/%E0%A4%A")
      .expect(400);
    expect(badEncoding.body.error.code).toBe("validation_failed");

    const neverSynced = await prisma!.repository.create({
      data: {
        githubId: 1009n,
        fullName: "owner/never-synced",
        htmlUrl: "https://github.com/owner/never-synced",
        syncError: "previous failure",
      },
    });
    await request(application)
      .get(`/api/v1/projects/${neverSynced.id}`)
      .expect(404);
    const list = await request(application)
      .get("/api/v1/projects")
      .expect(200);
    expect(list.body.total).toBe(2);
  });

  it("treats percent signs literally in search and rejects NUL characters", async () => {
    await seed();
    const application = app();
    const percent = await request(application)
      .get("/api/v1/projects?search=%25")
      .expect(200);
    expect(percent.body.total).toBe(0);

    const nul = await request(application)
      .get("/api/v1/projects?search=%00")
      .expect(400);
    expect(nul.body.error.code).toBe("validation_failed");

    await prisma!.repository.create({
      data: {
        githubId: 1004n,
        fullName: "owner/ml",
        htmlUrl: "https://github.com/owner/ml",
        language: "Python",
        lastSyncedAt: new Date(),
        topics: { create: [{ topic: "machine_learning" }] },
      },
    });
    const byUnderscoreTopic = await request(application)
      .get("/api/v1/projects?topic=machine_learning")
      .expect(200);
    expect(byUnderscoreTopic.body.total).toBe(1);
  });
});
