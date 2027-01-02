import { describe, expect, it } from "vitest";
import { RefreshTracker } from "../../src/recommendations/refresh-tracker.js";

describe("RefreshTracker", () => {
  it("drain waits for tracked work and then resolves", async () => {
    const tracker = new RefreshTracker();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    tracker.track(gate);
    expect(tracker.size).toBe(1);

    let drained = false;
    const draining = tracker.drain().then(() => {
      drained = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(drained).toBe(false);

    release!();
    await draining;
    expect(drained).toBe(true);
    expect(tracker.size).toBe(0);
  });

  it("drain resolves even when tracked work rejects", async () => {
    const tracker = new RefreshTracker();
    tracker.track(Promise.reject(new Error("boom")));
    await expect(tracker.drain()).resolves.toBeUndefined();
    expect(tracker.size).toBe(0);
  });
});
