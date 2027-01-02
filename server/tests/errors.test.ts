import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { AppError, createErrorHandler } from "../src/errors.js";
import { createLogger } from "../src/logger.js";

const app = createApp({ logger: createLogger("silent") });

describe("unknown routes", () => {
  it("responds 404 with a safe JSON error and no stack trace", async () => {
    const res = await request(app).get("/does-not-exist").expect(404);
    expect(res.body).toEqual({
      error: {
        code: "not_found",
        message: "Route not found",
        requestId: expect.any(String),
      },
    });
    expect(JSON.stringify(res.body)).not.toContain("at ");
    expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
  });

  it("responds 413 for an oversized JSON body instead of 500", async () => {
    const oversized = `"${"a".repeat(1_100_000)}"`;
    const res = await request(app)
      .post("/health")
      .set("Content-Type", "application/json")
      .send(oversized)
      .expect(413);
    expect(res.body.error.code).toBe("payload_too_large");
    expect(res.body.error.message).toBe("Request body is too large");
  });

  it("responds 400 for malformed JSON without leaking the payload", async () => {
    const res = await request(app)
      .post("/health")
      .set("Content-Type", "application/json")
      .send("{not json secret-payload")
      .expect(400);
    expect(res.body.error.code).toBe("invalid_json");
    expect(JSON.stringify(res.body)).not.toContain("secret-payload");
  });
});

describe("error handler", () => {
  function mockRes() {
    const res = {
      headersSent: false,
      statusCode: 0,
      body: undefined as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.body = body;
        return this;
      },
    };
    return res;
  }

  it("exposes AppError code and message", () => {
    const logger = createLogger("silent");
    const handler = createErrorHandler(logger);
    const req = { id: "req-1" } as never;
    const res = mockRes();
    handler(
      new AppError(422, "validation_failed", "email is required"),
      req,
      res as never,
      vi.fn(),
    );
    expect(res.statusCode).toBe(422);
    expect(res.body).toEqual({
      error: {
        code: "validation_failed",
        message: "email is required",
        requestId: "req-1",
      },
    });
  });

  it("hides unknown error details behind a generic 500", () => {
    const logger = createLogger("silent");
    const handler = createErrorHandler(logger);
    const req = { id: "req-2" } as never;
    const res = mockRes();
    handler(
      new Error("database password=hunter2 exploded"),
      req,
      res as never,
      vi.fn(),
    );
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({
      error: {
        code: "internal_error",
        message: "Internal server error",
        requestId: "req-2",
      },
    });
    expect(JSON.stringify(res.body)).not.toContain("hunter2");
  });
});
