import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import {
  GithubOAuthError,
  type GithubOAuthClient,
  type GithubProfile,
} from "../../src/auth/github.js";
import { loadConfig } from "../../src/config.js";
import {
  createPrismaClient,
  type DatabaseClient,
} from "../../src/db/client.js";
import { createLogger } from "../../src/logger.js";

const fakeGithubClient: GithubOAuthClient = {
  buildAuthorizeUrl(state) {
    return `https://github.test/login/oauth/authorize?state=${state}`;
  },
  async exchangeCode(code) {
    if (code !== "good-code") {
      throw new GithubOAuthError("GitHub token exchange rejected");
    }
    return "access-token-value";
  },
  async fetchProfile(): Promise<GithubProfile> {
    return {
      id: 424242n,
      login: "octocat",
      displayName: "The Octocat",
      avatarUrl: "https://avatars.example/u/424242",
    };
  },
};

describe("auth not configured", () => {
  it("returns a consistent 503 when no database or OAuth client is configured", async () => {
    const app = createApp({ logger: createLogger("silent") });
    const me = await request(app).get("/api/v1/users/me").expect(503);
    expect(me.body.error.code).toBe("auth_not_configured");
    const start = await request(app).get("/api/v1/auth/github").expect(503);
    expect(start.body.error.code).toBe("auth_not_configured");
  });
});

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

let prisma: DatabaseClient | undefined;

describeDb("github oauth and sessions (integration)", () => {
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
      githubClient: fakeGithubClient,
    });
  }

  async function startOAuthState(
    application: ReturnType<typeof createApp>,
  ) {
    const res = await request(application)
      .get("/api/v1/auth/github")
      .expect(302);
    const location = res.headers.location as string;
    const state = new URL(location).searchParams.get("state") ?? "";
    const cookie =
      (res.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
    return { state, cookie };
  }

  it("completes login, serves /users/me, and revokes on logout", async () => {
    const application = app();
    const { state, cookie: stateCookie } =
      await startOAuthState(application);
    expect(state).toHaveLength(43);

    const callback = await request(application)
      .get(`/api/v1/auth/github/callback?code=good-code&state=${state}`)
      .set("Cookie", stateCookie)
      .expect(200);
    expect(callback.body.user).toMatchObject({
      login: "octocat",
      displayName: "The Octocat",
    });
    expect(callback.body.user.githubId).toBeUndefined();
    const setCookie =
      (callback.headers["set-cookie"] as string[] | undefined)?.find(
        (header) => header.startsWith("opentrail_session="),
      ) ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).not.toContain("Secure");
    const cookie = setCookie.split(";")[0] ?? "";

    const me = await request(application)
      .get("/api/v1/users/me")
      .set("Cookie", cookie)
      .expect(200);
    expect(me.body.user.login).toBe("octocat");

    await request(application)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie)
      .send({})
      .expect(204);

    await request(application)
      .get("/api/v1/users/me")
      .set("Cookie", cookie)
      .expect(401);
  });

  it("rejects an unknown state and a replayed state", async () => {
    const application = app();
    await request(application)
      .get("/api/v1/auth/github/callback?code=good-code&state=nope")
      .expect(400)
      .then((res) => {
        expect(res.body.error.code).toBe("oauth_state_invalid");
      });

    const { state, cookie: stateCookie } =
      await startOAuthState(application);
    await request(application)
      .get(`/api/v1/auth/github/callback?code=good-code&state=${state}`)
      .set("Cookie", stateCookie)
      .expect(200);
    await request(application)
      .get(`/api/v1/auth/github/callback?code=good-code&state=${state}`)
      .set("Cookie", stateCookie)
      .expect(400);
  });

  it("rejects an expired state", async () => {
    const application = app();
    const { state, cookie: stateCookie } =
      await startOAuthState(application);
    const { createHash } = await import("node:crypto");
    const stateHash = createHash("sha256").update(state).digest("hex");
    await prisma!.oAuthLoginState.updateMany({
      where: { stateHash },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await request(application)
      .get(`/api/v1/auth/github/callback?code=good-code&state=${state}`)
      .set("Cookie", stateCookie)
      .expect(400);
  });

  it("keeps the OAuth state cookie SameSite=Lax even under a strict session policy", async () => {
    const strictApp = createApp({
      logger: createLogger("silent"),
      prisma: prisma!,
      config: loadConfig({
        NODE_ENV: "test",
        SESSION_COOKIE_SAMESITE: "strict",
      }),
      githubClient: fakeGithubClient,
    });
    const res = await request(strictApp)
      .get("/api/v1/auth/github")
      .expect(302);
    const cookies = res.headers["set-cookie"] as unknown as string[];
    const stateCookie = cookies.find((header) =>
      header.startsWith("opentrail_oauth_state="),
    );
    expect(stateCookie).toContain("SameSite=Lax");
    expect(stateCookie).not.toContain("SameSite=Strict");
  });

  it("rejects a callback whose state is not bound to this browser", async () => {
    const application = app();
    const { state } = await startOAuthState(application);
    const res = await request(application)
      .get(`/api/v1/auth/github/callback?code=good-code&state=${state}`)
      .expect(400);
    expect(res.body.error.code).toBe("oauth_state_invalid");
  });

  it("maps a denied provider callback with no code to oauth_denied", async () => {
    const res = await request(app())
      .get("/api/v1/auth/github/callback?error=access_denied&state=whatever")
      .expect(400);
    expect(res.body.error.code).toBe("oauth_denied");
  });

  it("maps a failed code exchange to a safe 502 without leaking details", async () => {
    const application = app();
    const { state, cookie: stateCookie } =
      await startOAuthState(application);
    const res = await request(application)
      .get(`/api/v1/auth/github/callback?code=bad-code&state=${state}`)
      .set("Cookie", stateCookie)
      .expect(502);
    expect(res.body.error.code).toBe("github_oauth_failed");
    expect(res.body.error.message).toBe("GitHub sign-in failed");
    expect(JSON.stringify(res.body)).not.toContain(
      "GitHub token exchange rejected",
    );
  });

  it("returns a consistent 401 for unauthenticated /users/me", async () => {
    const res = await request(app()).get("/api/v1/users/me").expect(401);
    expect(res.body).toEqual({
      error: {
        code: "unauthenticated",
        message: "Authentication required",
        requestId: expect.any(String),
      },
    });
  });

  it("upserts the same GitHub user on repeat login and keeps one user row", async () => {
    const application = app();
    for (let i = 0; i < 2; i++) {
      const { state, cookie: stateCookie } =
      await startOAuthState(application);
      await request(application)
        .get(`/api/v1/auth/github/callback?code=good-code&state=${state}`)
      .set("Cookie", stateCookie)
        .expect(200);
    }
    expect(await prisma!.user.count({ where: { githubId: 424242n } })).toBe(1);
  });
});
