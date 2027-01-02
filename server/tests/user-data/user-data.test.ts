import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { SessionService } from "../../src/auth/sessions.js";
import { sessionCookieName } from "../../src/auth/cookies.js";
import { loadConfig } from "../../src/config.js";
import {
  createPrismaClient,
  type DatabaseClient,
} from "../../src/db/client.js";
import { createLogger } from "../../src/logger.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

let prisma: DatabaseClient | undefined;

describeDb("preferences and bookmarks (integration)", () => {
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

  async function createAuthedUser(githubId: bigint, login: string) {
    const sessions = new SessionService(prisma!, 30);
    const user = await prisma!.user.create({
      data: { githubId, login },
    });
    const { token } = await sessions.createSession(user.id);
    return { user, cookie: `${sessionCookieName}=${token}` };
  }

  async function seedRepository() {
    return prisma!.repository.create({
      data: {
        githubId: 555000n,
        fullName: "owner/bookmarkable",
        htmlUrl: "https://github.com/owner/bookmarkable",
        description: "Bookmark me",
        language: "TypeScript",
        stars: 10,
      },
    });
  }

  it("requires authentication on every user-data route", async () => {
    const application = app();
    const repositoryId = randomUUID();
    for (const attempt of [
      () => request(application).get("/api/v1/preferences"),
      () => request(application).patch("/api/v1/preferences").send({}),
      () => request(application).get("/api/v1/bookmarks"),
      () =>
        request(application).post("/api/v1/bookmarks").send({ repositoryId }),
      () => request(application).delete(`/api/v1/bookmarks/${repositoryId}`),
    ]) {
      const res = await attempt().expect(401);
      expect(res.body.error.code).toBe("unauthenticated");
    }
  });

  it("returns default preferences and persists normalized updates", async () => {
    const { user, cookie } = await createAuthedUser(1n, "first-user");
    const application = app();

    const initial = await request(application)
      .get("/api/v1/preferences")
      .set("Cookie", cookie)
      .expect(200);
    expect(initial.body.preferences).toEqual({
      userId: user.id,
      languages: [],
      topics: [],
      experienceLevel: null,
    });

    const patched = await request(application)
      .patch("/api/v1/preferences")
      .set("Cookie", cookie)
      .send({
        languages: [" TypeScript ", "typescript", "Go", ""],
        topics: ["CLI", "cli", " Beginner-Friendly "],
        experienceLevel: "BEGINNER",
      })
      .expect(200);
    expect(patched.body.preferences.languages).toEqual(["TypeScript", "Go"]);
    expect(patched.body.preferences.topics).toEqual([
      "cli",
      "beginner-friendly",
    ]);
    expect(patched.body.preferences.experienceLevel).toBe("BEGINNER");

    const partial = await request(application)
      .patch("/api/v1/preferences")
      .set("Cookie", cookie)
      .send({ experienceLevel: null })
      .expect(200);
    expect(partial.body.preferences.experienceLevel).toBeNull();
    expect(partial.body.preferences.languages).toEqual(["TypeScript", "Go"]);

    const stored = await prisma!.userPreferences.findUnique({
      where: { userId: user.id },
    });
    expect(stored?.languages).toEqual(["TypeScript", "Go"]);
  });

  it("validates preference input", async () => {
    const { cookie } = await createAuthedUser(2n, "second-user");
    const application = app();
    for (const body of [
      { experienceLevel: "EXPERT" },
      { languages: ["x".repeat(51)] },
      { unknownField: true },
      { topics: Array.from({ length: 21 }, (_, i) => `t${i}`) },
    ]) {
      const res = await request(application)
        .patch("/api/v1/preferences")
        .set("Cookie", cookie)
        .send(body)
        .expect(400);
      expect(res.body.error.code).toBe("validation_failed");
    }
  });

  it("creates, lists and deletes bookmarks with duplicate handling", async () => {
    const { cookie } = await createAuthedUser(3n, "third-user");
    const repository = await seedRepository();
    const application = app();

    const created = await request(application)
      .post("/api/v1/bookmarks")
      .set("Cookie", cookie)
      .send({ repositoryId: repository.id })
      .expect(201);
    expect(created.body.bookmark.repositoryId).toBe(repository.id);

    const duplicate = await request(application)
      .post("/api/v1/bookmarks")
      .set("Cookie", cookie)
      .send({ repositoryId: repository.id })
      .expect(409);
    expect(duplicate.body.error.code).toBe("bookmark_exists");

    const list = await request(application)
      .get("/api/v1/bookmarks")
      .set("Cookie", cookie)
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].project.fullName).toBe("owner/bookmarkable");

    await request(application)
      .delete(`/api/v1/bookmarks/${repository.id}`)
      .set("Cookie", cookie)
      .expect(204);

    const empty = await request(application)
      .get("/api/v1/bookmarks")
      .set("Cookie", cookie)
      .expect(200);
    expect(empty.body.total).toBe(0);

    const again = await request(application)
      .delete(`/api/v1/bookmarks/${repository.id}`)
      .set("Cookie", cookie)
      .expect(404);
    expect(again.body.error.code).toBe("bookmark_not_found");
  });

  it("rejects bookmarks for unknown or malformed repositories", async () => {
    const { cookie } = await createAuthedUser(4n, "fourth-user");
    const application = app();
    const missing = await request(application)
      .post("/api/v1/bookmarks")
      .set("Cookie", cookie)
      .send({ repositoryId: randomUUID() })
      .expect(404);
    expect(missing.body.error.code).toBe("project_not_found");

    const malformed = await request(application)
      .post("/api/v1/bookmarks")
      .set("Cookie", cookie)
      .send({ repositoryId: "nope" })
      .expect(400);
    expect(malformed.body.error.code).toBe("validation_failed");
  });

  it("rejects cross-site and non-JSON logout attempts without clearing the session", async () => {
    const { cookie } = await createAuthedUser(7n, "csrf-user");
    const application = createApp({
      logger: createLogger("silent"),
      prisma: prisma!,
      config: loadConfig({
        NODE_ENV: "test",
        CORS_ALLOWED_ORIGINS: "https://app.example.com",
      }),
    });

    const crossSite = await request(application)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie)
      .set("Origin", "https://evil.example.com")
      .send({})
      .expect(403);
    expect(crossSite.body.error.code).toBe("csrf_rejected");
    expect(crossSite.headers["set-cookie"]).toBeUndefined();

    const formPost = await request(application)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie)
      .set("Origin", "https://app.example.com")
      .type("form")
      .send({ ping: "1" })
      .expect(400);
    expect(formPost.body.error.code).toBe("validation_failed");

    await request(application)
      .get("/api/v1/preferences")
      .set("Cookie", cookie)
      .expect(200);

    await request(application)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie)
      .set("Origin", "https://app.example.com")
      .send({})
      .expect(204);
  });

  it("isolates preferences and bookmarks between users", async () => {
    const first = await createAuthedUser(5n, "owner-one");
    const second = await createAuthedUser(6n, "owner-two");
    const repository = await seedRepository();
    const application = app();

    await request(application)
      .patch("/api/v1/preferences")
      .set("Cookie", first.cookie)
      .send({ languages: ["Rust"] })
      .expect(200);
    await request(application)
      .post("/api/v1/bookmarks")
      .set("Cookie", first.cookie)
      .send({ repositoryId: repository.id })
      .expect(201);

    const secondPrefs = await request(application)
      .get("/api/v1/preferences")
      .set("Cookie", second.cookie)
      .expect(200);
    expect(secondPrefs.body.preferences.languages).toEqual([]);

    const secondList = await request(application)
      .get("/api/v1/bookmarks")
      .set("Cookie", second.cookie)
      .expect(200);
    expect(secondList.body.total).toBe(0);
    expect(secondList.body.items).toEqual([]);

    await request(application)
      .delete(`/api/v1/bookmarks/${repository.id}`)
      .set("Cookie", second.cookie)
      .expect(404);

    const firstList = await request(application)
      .get("/api/v1/bookmarks")
      .set("Cookie", first.cookie)
      .expect(200);
    expect(firstList.body.total).toBe(1);
  });
});
