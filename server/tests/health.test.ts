import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/logger.js";

const app = createApp({ logger: createLogger("silent") });

describe("GET /health", () => {
  it("responds 200 with the documented stable body", async () => {
    const res = await request(app).get("/health").expect(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("returns a generated request id header", async () => {
    const res = await request(app).get("/health").expect(200);
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("echoes a valid incoming request id", async () => {
    const res = await request(app)
      .get("/health")
      .set("x-request-id", "test-correlation-123")
      .expect(200);
    expect(res.headers["x-request-id"]).toBe("test-correlation-123");
  });

  it("replaces an invalid incoming request id", async () => {
    const res = await request(app)
      .get("/health")
      .set("x-request-id", "bad id with spaces")
      .expect(200);
    expect(res.headers["x-request-id"]).not.toBe("bad id with spaces");
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});
