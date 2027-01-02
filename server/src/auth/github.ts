import { z } from "zod";
import { ConfigError, type Config } from "../config.js";

export interface GithubProfile {
  id: bigint;
  login: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface GithubOAuthClient {
  buildAuthorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<string>;
  fetchProfile(accessToken: string): Promise<GithubProfile>;
}

export class GithubOAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GithubOAuthError";
  }
}

type FetchFn = typeof fetch;

const accessTokenResponseSchema = z.object({
  access_token: z.string().min(1).optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
});

const githubProfileSchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
  name: z.string().nullish(),
  avatar_url: z.string().nullish(),
});

export interface HttpGithubOAuthOptions {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

export class HttpGithubOAuthClient implements GithubOAuthClient {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string | undefined;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;

  constructor(options: HttpGithubOAuthOptions) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.redirectUri = options.redirectUri;
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  buildAuthorizeUrl(state: string): string {
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", this.clientId);
    url.searchParams.set("scope", "read:user");
    url.searchParams.set("state", state);
    if (this.redirectUri) {
      url.searchParams.set("redirect_uri", this.redirectUri);
    }
    return url.toString();
  }

  async exchangeCode(code: string): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchFn(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            client_id: this.clientId,
            client_secret: this.clientSecret,
            code,
            ...(this.redirectUri ? { redirect_uri: this.redirectUri } : {}),
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch {
      throw new GithubOAuthError("GitHub token exchange request failed");
    }
    if (!response.ok) {
      throw new GithubOAuthError(
        `GitHub token exchange failed with status ${response.status}`,
      );
    }
    const parsed = accessTokenResponseSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (!parsed.success || !parsed.data.access_token) {
      const providerError = parsed.success ? parsed.data.error : undefined;
      throw new GithubOAuthError(
        providerError
          ? `GitHub token exchange rejected: ${providerError}`
          : "GitHub token exchange returned an invalid response",
      );
    }
    return parsed.data.access_token;
  }

  async fetchProfile(accessToken: string): Promise<GithubProfile> {
    let response: Response;
    try {
      response = await this.fetchFn("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "opentrail-server",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new GithubOAuthError("GitHub profile request failed");
    }
    if (!response.ok) {
      throw new GithubOAuthError(
        `GitHub profile request failed with status ${response.status}`,
      );
    }
    const parsed = githubProfileSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (!parsed.success) {
      throw new GithubOAuthError("GitHub profile response was invalid");
    }
    return {
      id: BigInt(parsed.data.id),
      login: parsed.data.login,
      displayName: parsed.data.name ?? null,
      avatarUrl: parsed.data.avatar_url ?? null,
    };
  }
}

export function createGithubOAuthClient(
  config: Config,
  fetchFn?: FetchFn,
): HttpGithubOAuthClient {
  const missing: string[] = [];
  if (!config.GITHUB_CLIENT_ID) {
    missing.push("GITHUB_CLIENT_ID");
  }
  if (!config.GITHUB_CLIENT_SECRET) {
    missing.push("GITHUB_CLIENT_SECRET");
  }
  if (missing.length > 0) {
    throw new ConfigError(
      `GitHub OAuth is not configured. Set the following environment variables and restart: ${missing.join(", ")}`,
    );
  }
  return new HttpGithubOAuthClient({
    clientId: config.GITHUB_CLIENT_ID!,
    clientSecret: config.GITHUB_CLIENT_SECRET!,
    ...(config.GITHUB_REDIRECT_URI
      ? { redirectUri: config.GITHUB_REDIRECT_URI }
      : {}),
    ...(fetchFn ? { fetchFn } : {}),
  });
}
