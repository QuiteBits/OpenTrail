import { Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";
import { startServer, type RunningServer } from "../src/server.js";

describe("startServer", () => {
  let running: RunningServer | undefined;

  afterEach(async () => {
    await running?.close();
    running = undefined;
  });

  it("serves health on an ephemeral port and closes gracefully", async () => {
    const config = loadConfig({
      HOST: "127.0.0.1",
      PORT: "0",
      NODE_ENV: "test",
    });
    running = startServer(config, createLogger("silent"));

    await new Promise<void>((resolve) => {
      if (running?.server.listening) {
        resolve();
        return;
      }
      running?.server.once("listening", resolve);
    });

    const address = running.server.address();
    expect(address).not.toBeNull();
    const port = typeof address === "object" && address ? address.port : 0;
    expect(port).toBeGreaterThan(0);
    expect(running.port).toBe(port);

    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });

    await running.close();
    expect(running.server.listening).toBe(false);
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
    await running.close();
  });

  it("logs a listen failure instead of a false success message", async () => {
    const config = loadConfig({
      HOST: "127.0.0.1",
      PORT: "0",
      NODE_ENV: "test",
    });
    running = startServer(config, createLogger("silent"));
    await new Promise<void>((resolve) => {
      if (running?.server.listening) {
        resolve();
        return;
      }
      running?.server.once("listening", resolve);
    });
    const occupiedPort = running.port;

    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const conflicting = startServer(
      loadConfig({
        HOST: "127.0.0.1",
        PORT: String(occupiedPort),
        NODE_ENV: "test",
      }),
      createLogger("info", stream),
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const logged = lines.join("");
      expect(logged).toContain("server failed to listen");
      expect(logged).not.toContain("server listening");
    } finally {
      await conflicting.close().catch(() => undefined);
    }
  });
});
