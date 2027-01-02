import { describe, expect, it, vi } from "vitest";
import { GithubApiError, HttpGithubClient } from "../../src/github/client.js";

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

const sampleRepoPayload = {
  id: 12345,
  full_name: "QuiteBits/OpenTrail",
  html_url: "https://github.com/QuiteBits/OpenTrail",
  description: "Discovery platform",
  language: "TypeScript",
  stargazers_count: 42,
  forks_count: 3,
  open_issues_count: 5,
  has_issues: true,
  fork: false,
  archived: false,
  topics: ["Beginner-Friendly", "oss"],
};

function sequenceFetch(responses: Response[]) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  let index = 0;
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const response = responses[Math.min(index, responses.length - 1)];
    index++;
    return response;
  });
  return { fetchFn, calls };
}

describe("HttpGithubClient", () => {
  it("parses search results and sends auth only when a token is configured", async () => {
    const { fetchFn, calls } = sequenceFetch([
      jsonResponse({ total_count: 1, items: [sampleRepoPayload] }),
    ]);
    const client = new HttpGithubClient({
      token: "test-token",
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    const page = await client.searchRepositories("stars:>=100", {
      perPage: 50,
      page: 1,
    });
    expect(page.totalCount).toBe(1);
    expect(page.items[0]).toMatchObject({
      githubId: 12345n,
      fullName: "QuiteBits/OpenTrail",
      language: "TypeScript",
      stars: 42,
    });
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-token");

    const anonymous = sequenceFetch([
      jsonResponse({ total_count: 0, items: [] }),
    ]);
    const anonymousClient = new HttpGithubClient({
      fetchFn: anonymous.fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    await anonymousClient.searchRepositories("x", { perPage: 1, page: 1 });
    const anonHeaders = anonymous.calls[0]?.init?.headers as Record<
      string,
      string
    >;
    expect(anonHeaders.Authorization).toBeUndefined();
  });

  it("retries transient 5xx responses with bounded backoff", async () => {
    const delays: number[] = [];
    const { fetchFn } = sequenceFetch([
      jsonResponse({ message: "boom" }, { status: 503 }),
      jsonResponse({ total_count: 0, items: [] }),
    ]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      baseRetryDelayMs: 100,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });
    await expect(
      client.searchRepositories("x", { perPage: 1, page: 1 }),
    ).resolves.toMatchObject({ totalCount: 0 });
    expect(delays).toEqual([100]);
  });

  it("honors Retry-After on rate-limited responses", async () => {
    const delays: number[] = [];
    const { fetchFn } = sequenceFetch([
      jsonResponse(
        { message: "slow down" },
        { status: 429, headers: { "retry-after": "2" } },
      ),
      jsonResponse({ total_count: 0, items: [] }),
    ]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });
    await client.searchRepositories("x", { perPage: 1, page: 1 });
    expect(delays).toEqual([2000]);
  });

  it("stops immediately with rate_limited when the required wait exceeds the budget", async () => {
    const delays: number[] = [];
    const { fetchFn, calls } = sequenceFetch([
      jsonResponse(
        { message: "limited" },
        { status: 403, headers: { "x-ratelimit-remaining": "0" } },
      ),
    ]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 2,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });
    await expect(
      client.searchRepositories("x", { perPage: 1, page: 1 }),
    ).rejects.toMatchObject({ code: "rate_limited" });
    // No Retry-After header means GitHub guidance is to wait at least a
    // minute, which exceeds the 30s budget: stop instead of retrying early.
    expect(calls).toHaveLength(1);
    expect(delays).toEqual([]);
  });

  it("classifies header-less secondary rate limits and plain 403s", async () => {
    const secondary = sequenceFetch([
      jsonResponse(
        {
          message:
            "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
        },
        { status: 403 },
      ),
    ]);
    const secondaryClient = new HttpGithubClient({
      fetchFn: secondary.fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    await expect(
      secondaryClient.searchRepositories("x", { perPage: 1, page: 1 }),
    ).rejects.toMatchObject({ code: "rate_limited" });

    const permission = sequenceFetch([
      jsonResponse(
        { message: "Resource not accessible by integration" },
        { status: 403 },
      ),
    ]);
    const permissionClient = new HttpGithubClient({
      fetchFn: permission.fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    await expect(
      permissionClient.searchRepositories("x", { perPage: 1, page: 1 }),
    ).rejects.toMatchObject({ code: "http_error", status: 403 });
  });

  it("does not retry earlier than a long Retry-After requires", async () => {
    const delays: number[] = [];
    const { fetchFn, calls } = sequenceFetch([
      jsonResponse(
        { message: "slow down" },
        { status: 429, headers: { "retry-after": "120" } },
      ),
      jsonResponse({ total_count: 0, items: [] }),
    ]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });
    await expect(
      client.searchRepositories("x", { perPage: 1, page: 1 }),
    ).rejects.toMatchObject({ code: "rate_limited" });
    expect(calls).toHaveLength(1);
    expect(delays).toEqual([]);
  });

  it("rejects malformed success payloads as invalid_response without retrying", async () => {
    const { fetchFn, calls } = sequenceFetch([jsonResponse({ nope: true })]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    const error = await client
      .searchRepositories("x", { perPage: 1, page: 1 })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GithubApiError);
    expect(error).toMatchObject({ code: "invalid_response" });
    expect(calls).toHaveLength(1);
  });

  it("marks private repositories from search payloads", async () => {
    const { fetchFn } = sequenceFetch([
      jsonResponse({
        total_count: 1,
        items: [{ ...sampleRepoPayload, private: true }],
      }),
    ]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    const page = await client.searchRepositories("x", {
      perPage: 1,
      page: 1,
    });
    expect(page.items[0]?.isPrivate).toBe(true);
  });

  it("retries when reading the response body fails transiently", async () => {
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new TypeError("socket hang up"));
            },
          }),
          { headers: { "Content-Type": "application/json" } },
        );
      }
      return jsonResponse({ total_count: 0, items: [] });
    });
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    await expect(
      client.searchRepositories("x", { perPage: 1, page: 1 }),
    ).resolves.toMatchObject({ totalCount: 0 });
    expect(calls).toBe(2);
  });

  it("detects good-first-issue and help-wanted labels via the named-label endpoint", async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith("/labels/good%20first%20issue")) {
        return jsonResponse({ name: "Good First Issue" });
      }
      return jsonResponse({ message: "Not Found" }, { status: 404 });
    });
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    await expect(
      client.getLabelSignals("QuiteBits/OpenTrail"),
    ).resolves.toEqual({ hasGoodFirstIssue: true, hasHelpWanted: false });
  });
});
