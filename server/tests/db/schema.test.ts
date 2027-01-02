import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  type DatabaseClient,
} from "../../src/db/client.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

let prisma: DatabaseClient | undefined;

function db(): DatabaseClient {
  if (!prisma) {
    throw new Error("TEST_DATABASE_URL is not set");
  }
  return prisma;
}

async function createUser(githubId: bigint, login = "octocat") {
  return db().user.create({
    data: { githubId, login, githubSyncedAt: new Date() },
  });
}

async function createRepository(
  githubId: bigint,
  fullName = "QuiteBits/OpenTrail",
) {
  return db().repository.create({
    data: {
      githubId,
      fullName,
      htmlUrl: `https://github.com/${fullName}`,
      language: "TypeScript",
      stars: 42,
      lastSyncedAt: new Date(),
    },
  });
}

describeDb("prisma schema against PostgreSQL", () => {
  beforeAll(() => {
    if (testDatabaseUrl) {
      prisma = createPrismaClient(testDatabaseUrl);
    }
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await db().$executeRawUnsafe(
      `TRUNCATE "RecommendationResult", "RecommendationRun", "Bookmark", "RepositoryTopic", "RepositoryLanguage", "UserPreferences", "Repository", "User" CASCADE`,
    );
  });

  it("round-trips users, preferences, repositories, languages, topics and bookmarks with timestamps", async () => {
    const user = await createUser(1234567890123n);
    expect(user.githubId).toBe(1234567890123n);
    expect(user.createdAt).toBeInstanceOf(Date);
    expect(user.updatedAt.getTime()).toBeGreaterThanOrEqual(
      user.createdAt.getTime(),
    );

    const preferences = await db().userPreferences.create({
      data: {
        userId: user.id,
        languages: ["TypeScript"],
        topics: ["beginner-friendly"],
        experienceLevel: "BEGINNER",
      },
    });
    expect(preferences.userId).toBe(user.id);

    const repository = await createRepository(987654321n);
    await db().repositoryLanguage.create({
      data: {
        repositoryId: repository.id,
        language: "TypeScript",
        bytes: 1000,
      },
    });
    await db().repositoryTopic.create({
      data: { repositoryId: repository.id, topic: "beginner-friendly" },
    });

    const bookmark = await db().bookmark.create({
      data: { userId: user.id, repositoryId: repository.id },
    });
    expect(bookmark.createdAt).toBeInstanceOf(Date);

    const fetched = await db().repository.findUnique({
      where: { id: repository.id },
      include: { languages: true, topics: true, bookmarks: true },
    });
    expect(fetched?.languages).toHaveLength(1);
    expect(fetched?.topics[0]?.topic).toBe("beginner-friendly");
    expect(fetched?.bookmarks).toHaveLength(1);
  });

  it("rejects a duplicate GitHub user id", async () => {
    await createUser(111n);
    await expect(createUser(111n, "other-login")).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("rejects a duplicate GitHub repository id", async () => {
    await createRepository(222n);
    await expect(createRepository(222n, "owner/other")).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("rejects a duplicate (user, repository) bookmark", async () => {
    const user = await createUser(333n);
    const repository = await createRepository(444n);
    await db().bookmark.create({
      data: { userId: user.id, repositoryId: repository.id },
    });
    await expect(
      db().bookmark.create({
        data: { userId: user.id, repositoryId: repository.id },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("rejects a duplicate repository language", async () => {
    const repository = await createRepository(555n);
    await db().repositoryLanguage.create({
      data: { repositoryId: repository.id, language: "Go", bytes: 10 },
    });
    await expect(
      db().repositoryLanguage.create({
        data: { repositoryId: repository.id, language: "Go", bytes: 20 },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("rejects a bookmark for a nonexistent repository", async () => {
    const user = await createUser(666n);
    await expect(
      db().bookmark.create({
        data: { userId: user.id, repositoryId: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("rejects a duplicate recommendation result within one run", async () => {
    const user = await createUser(777n);
    const repository = await createRepository(888n);
    const run = await db().recommendationRun.create({
      data: { userId: user.id, status: "COMPLETED", completedAt: new Date() },
    });
    await db().recommendationResult.create({
      data: {
        runId: run.id,
        repositoryId: repository.id,
        rank: 1,
        score: 0.9,
        reasons: ["matches TypeScript"],
      },
    });
    await expect(
      db().recommendationResult.create({
        data: {
          runId: run.id,
          repositoryId: repository.id,
          rank: 2,
          score: 0.8,
          reasons: [],
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("cascades user deletion to preferences, bookmarks and recommendation runs", async () => {
    const user = await createUser(999n);
    const repository = await createRepository(1010n);
    await db().userPreferences.create({ data: { userId: user.id } });
    await db().bookmark.create({
      data: { userId: user.id, repositoryId: repository.id },
    });
    const run = await db().recommendationRun.create({
      data: { userId: user.id },
    });
    await db().recommendationResult.create({
      data: { runId: run.id, repositoryId: repository.id, rank: 1, score: 1 },
    });

    await db().user.delete({ where: { id: user.id } });

    expect(await db().userPreferences.count()).toBe(0);
    expect(await db().bookmark.count()).toBe(0);
    expect(await db().recommendationRun.count()).toBe(0);
    expect(await db().recommendationResult.count()).toBe(0);
    expect(await db().repository.count()).toBe(1);
  });

  it("cascades repository deletion to bookmarks, results, languages and topics", async () => {
    const user = await createUser(1212n);
    const repository = await createRepository(1313n);
    await db().repositoryLanguage.create({
      data: { repositoryId: repository.id, language: "Rust", bytes: 5 },
    });
    await db().repositoryTopic.create({
      data: { repositoryId: repository.id, topic: "cli" },
    });
    await db().bookmark.create({
      data: { userId: user.id, repositoryId: repository.id },
    });
    const run = await db().recommendationRun.create({
      data: { userId: user.id },
    });
    await db().recommendationResult.create({
      data: { runId: run.id, repositoryId: repository.id, rank: 1, score: 1 },
    });

    await db().repository.delete({ where: { id: repository.id } });

    expect(await db().bookmark.count()).toBe(0);
    expect(await db().recommendationResult.count()).toBe(0);
    expect(await db().repositoryLanguage.count()).toBe(0);
    expect(await db().repositoryTopic.count()).toBe(0);
    expect(await db().user.count()).toBe(1);
    expect(await db().recommendationRun.count()).toBe(1);
  });
});
