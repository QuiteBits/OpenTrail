import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import {
  createPrismaClient,
  disconnectPrismaClient,
  getPrismaClient,
} from "../src/db/client.js";

describe("prisma client lifecycle", () => {
  it("fails with an actionable error when DATABASE_URL is not set", () => {
    expect(() => getPrismaClient(loadConfig({}))).toThrow(/DATABASE_URL/);
  });

  it("creates and disconnects a client without querying", async () => {
    const client = createPrismaClient(
      "postgresql://user:pass@127.0.0.1:5432/opentrail",
    );
    expect(client).toBeDefined();
    await client.$disconnect();
  });

  it("disconnect is a no-op when no shared client was created", async () => {
    await expect(disconnectPrismaClient()).resolves.toBeUndefined();
  });
});
