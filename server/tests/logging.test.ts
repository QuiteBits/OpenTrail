import { Writable } from "node:stream";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/logger.js";

describe("request logging", () => {
  it("does not log authorization headers, cookies, or query strings", async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const app = createApp({ logger: createLogger("info", stream) });

    await request(app)
      .get("/health?access_token=query-secret")
      .set("Authorization", "Bearer header-secret")
      .set("Cookie", "session=cookie-secret")
      .expect(200);

    const logged = lines.join("");
    expect(logged).toContain("/health");
    expect(logged).not.toContain("header-secret");
    expect(logged).not.toContain("cookie-secret");
    expect(logged).not.toContain("query-secret");
    expect(logged).not.toContain("authorization");
  });
});
