import { describe, expect, it, vi } from "vitest";
import {
  GithubApiError,
  HttpGithubClient,
} from "../../src/github/client.js";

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

  it("throws rate_limited after bounded retries are exhausted", async () => {
    const { fetchFn, calls } = sequenceFetch([
      jsonResponse(
        { message: "limited" },
        { status: 403, headers: { "x-ratelimit-remaining": "0" } },
      ),
    ]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 2,
      sleepFn: async () => undefined,
    });
    await expect(
      client.searchRepositories("x", { perPage: 1, page: 1 }),
    ).rejects.toMatchObject({ code: "rate_limited" });
    expect(calls).toHaveLength(3);
  });

  it("rejects malformed success payloads as invalid_response without retrying", async () => {
    const { fetchFn, calls } = sequenceFetch([jsonResponse({ nope: true })]);
    const client = new HttpGithubClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    await expect(
      client.searchRepositories("x", { perPage: 1, page: 1 }),
    ).rejects.toBeInstanceOf(GithubApiError);
    await expect(
      client.searchRepositories("x", { perPage: 1, page: 1 }),
    ).rejects.toMatchObject({ code: "invalid_response" });
    expect(calls).toHaveLength(2);
  });

  it("detects good-first-issue and help-wanted labels case-insensitively", async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const parsed = new URL(String(url));
      if (parsed.searchParams.get("name") === "good first issue") {
        return jsonResponse([{ name: "Good First Issue" }]);
      }
      return jsonResponse([]);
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
