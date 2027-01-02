import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { loadConfig, parseCorsAllowedOrigins } from "../../src/config.js";
import { createLogger } from "../../src/logger.js";

function corsApp() {
  return createApp({
    logger: createLogger("silent"),
    config: loadConfig({
      NODE_ENV: "test",
      CORS_ALLOWED_ORIGINS: "https://app.example.com, https://admin.example.com",
    }),
  });
}

describe("CORS middleware", () => {
  it("echoes allowed origins with credentials and request-id exposure", async () => {
    const res = await request(corsApp())
      .get("/health")
      .set("Origin", "https://app.example.com")
      .expect(200);
    expect(res.headers["access-control-allow-origin"]).toBe(
      "https://app.example.com",
    );
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["access-control-expose-headers"]).toContain(
      "x-request-id",
    );
    expect(res.headers.vary).toContain("Origin");
  });

  it("does not grant CORS headers to disallowed or absent origins", async () => {
    const app = corsApp();
    const disallowed = await request(app)
      .get("/health")
      .set("Origin", "https://evil.example.com")
      .expect(200);
    expect(disallowed.headers["access-control-allow-origin"]).toBeUndefined();

    const absent = await request(app).get("/health").expect(200);
    expect(absent.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("answers preflight for allowed origins only", async () => {
    const app = corsApp();
    const preflight = await request(app)
      .options("/api/v1/projects")
      .set("Origin", "https://admin.example.com")
      .set("Access-Control-Request-Method", "PATCH")
      .set("Access-Control-Request-Headers", "content-type, x-request-id")
      .expect(204);
    expect(preflight.headers["access-control-allow-methods"]).toContain(
      "PATCH",
    );
    expect(preflight.headers["access-control-allow-headers"]).toContain(
      "content-type",
    );
  });

  it("parses configured origins by trimming and dropping empties", () => {
    expect(parseCorsAllowedOrigins(" https://a.example ,, https://b.example ")).toEqual([
      "https://a.example",
      "https://b.example",
    ]);
    expect(parseCorsAllowedOrigins(undefined)).toEqual([]);
  });
});
