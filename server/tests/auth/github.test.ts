import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import {
  createGithubOAuthClient,
  GithubOAuthError,
  HttpGithubOAuthClient,
} from "../../src/auth/github.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("HttpGithubOAuthClient", () => {
  it("builds an authorize URL with minimum scope and the state", () => {
    const client = new HttpGithubOAuthClient({
      clientId: "client-123",
      clientSecret: "secret-xyz",
      redirectUri: "https://app.example/api/v1/auth/github/callback",
    });
    const url = new URL(client.buildAuthorizeUrl("state-abc"));
    expect(url.origin + url.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("state")).toBe("state-abc");
    expect(url.searchParams.get("scope")).toBe("read:user");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://app.example/api/v1/auth/github/callback",
    );
  });

  it("exchanges a code for an access token server-side", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ access_token: "gho_token_value" }),
    );
    const client = new HttpGithubOAuthClient({
      clientId: "client-123",
      clientSecret: "secret-xyz",
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    await expect(client.exchangeCode("good-code")).resolves.toBe(
      "gho_token_value",
    );
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toContain("good-code");
  });

  it("maps provider token errors to a safe GithubOAuthError", async () => {
    const client = new HttpGithubOAuthClient({
      clientId: "client-123",
      clientSecret: "secret-xyz",
      fetchFn: async () =>
        jsonResponse({ error: "bad_verification_code" }),
    });
    await expect(client.exchangeCode("stale-code")).rejects.toBeInstanceOf(
      GithubOAuthError,
    );
  });

  it("maps transport failures in exchange and profile fetch to GithubOAuthError", async () => {
    const failing = new HttpGithubOAuthClient({
      clientId: "client-123",
      clientSecret: "secret-xyz",
      fetchFn: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(failing.exchangeCode("good-code")).rejects.toBeInstanceOf(
      GithubOAuthError,
    );
    await expect(failing.fetchProfile("token")).rejects.toBeInstanceOf(
      GithubOAuthError,
    );
  });

  it("fetches and parses the minimum profile with a BigInt id", async () => {
    const client = new HttpGithubOAuthClient({
      clientId: "client-123",
      clientSecret: "secret-xyz",
      fetchFn: async () =>
        jsonResponse({
          id: 424242,
          login: "octocat",
          name: "The Octocat",
          avatar_url: "https://avatars.example/u/424242",
        }),
    });
    const profile = await client.fetchProfile("gho_token_value");
    expect(profile).toEqual({
      id: 424242n,
      login: "octocat",
      displayName: "The Octocat",
      avatarUrl: "https://avatars.example/u/424242",
    });
  });

  it("fails fast naming missing OAuth env variables", () => {
    expect(() =>
      createGithubOAuthClient(loadConfig({ GITHUB_CLIENT_ID: "only-id" })),
    ).toThrow(/GITHUB_CLIENT_SECRET/);
    expect(() => createGithubOAuthClient(loadConfig({}))).toThrow(
      /GITHUB_CLIENT_ID.*GITHUB_CLIENT_SECRET/,
    );
  });
});
