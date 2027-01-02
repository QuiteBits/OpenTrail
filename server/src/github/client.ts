import { z } from "zod";

export interface GithubRepositoryData {
  githubId: bigint;
  isPrivate: boolean;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  hasIssues: boolean;
  isFork: boolean;
  archived: boolean;
  topics: string[];
}

export interface GithubLabelSignals {
  hasGoodFirstIssue: boolean;
  hasHelpWanted: boolean;
}

export interface GithubSearchPage {
  items: GithubRepositoryData[];
  totalCount: number;
}

export interface GithubClient {
  searchRepositories(
    query: string,
    options: { perPage: number; page: number },
  ): Promise<GithubSearchPage>;
  getRepositoryById(githubId: bigint): Promise<GithubRepositoryData>;
  getRepositoryLanguages(fullName: string): Promise<Map<string, number>>;
  getLabelSignals(fullName: string): Promise<GithubLabelSignals>;
}

export type GithubApiErrorCode =
  | "rate_limited"
  | "http_error"
  | "invalid_response"
  | "network_error";

export class GithubApiError extends Error {
  readonly code: GithubApiErrorCode;
  readonly status?: number;

  constructor(
    code: GithubApiErrorCode,
    message: string,
    status?: number,
  ) {
    super(message);
    this.name = "GithubApiError";
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

const repositorySchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().min(1),
  html_url: z.string().min(1),
  description: z.string().nullish(),
  language: z.string().nullish(),
  stargazers_count: z.number().int().nonnegative(),
  forks_count: z.number().int().nonnegative(),
  open_issues_count: z.number().int().nonnegative(),
  has_issues: z.boolean(),
  fork: z.boolean(),
  archived: z.boolean(),
  private: z.boolean().optional(),
  topics: z.array(z.string()).optional(),
});

type RepositoryPayload = z.infer<typeof repositorySchema>;

function toRepositoryData(payload: RepositoryPayload): GithubRepositoryData {
  return {
    githubId: BigInt(payload.id),
    isPrivate: payload.private ?? false,
    fullName: payload.full_name,
    htmlUrl: payload.html_url,
    description: payload.description ?? null,
    language: payload.language ?? null,
    stars: payload.stargazers_count,
    forks: payload.forks_count,
    openIssues: payload.open_issues_count,
    hasIssues: payload.has_issues,
    isFork: payload.fork,
    archived: payload.archived,
    topics: payload.topics ?? [],
  };
}

const searchResponseSchema = z.object({
  total_count: z.number().int().nonnegative(),
  items: z.array(repositorySchema),
});

const languagesResponseSchema = z.record(
  z.string(),
  z.number().int().nonnegative(),
);

const labelResponseSchema = z.object({ name: z.string() });

export interface HttpGithubClientOptions {
  token?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}

const retryableStatuses = new Set([429, 500, 502, 503, 504]);
const maxRetryDelayMs = 30_000;

function repoPath(fullName: string): string {
  return fullName
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HttpGithubClient implements GithubClient {
  private readonly token: string | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(options: HttpGithubClientOptions = {}) {
    this.token = options.token;
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? 250;
    this.sleepFn = options.sleepFn ?? defaultSleep;
  }

  private retryAfterMs(response: Response): number | null {
    const retryAfter = response.headers.get("retry-after");
    if (!retryAfter) {
      return null;
    }
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return seconds * 1000;
    }
    const dateMs = Date.parse(retryAfter);
    if (Number.isFinite(dateMs)) {
      return Math.max(0, dateMs - Date.now());
    }
    return null;
  }

  private retryDelayMs(response: Response, attempt: number): number {
    return Math.min(
      this.baseRetryDelayMs * 2 ** attempt,
      maxRetryDelayMs,
    );
  }

  private async isRateLimited(response: Response): Promise<boolean> {
    if (response.status === 429) {
      return true;
    }
    if (response.status !== 403) {
      return false;
    }
    if (
      response.headers.get("x-ratelimit-remaining") === "0" ||
      response.headers.get("retry-after") !== null
    ) {
      return true;
    }
    const body = await response
      .clone()
      .text()
      .catch(() => "");
    return body.toLowerCase().includes("secondary rate limit");
  }

  private async requestJson(url: string): Promise<unknown> {
    let lastError: GithubApiError | undefined;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      let response: Response;
      try {
        response = await this.fetchFn(url, {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "opentrail-server",
            "X-GitHub-Api-Version": "2022-11-28",
            ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        lastError = new GithubApiError(
          "network_error",
          "GitHub request failed before a response was received",
        );
        if (attempt < this.maxRetries) {
          await this.sleepFn(this.baseRetryDelayMs * 2 ** attempt);
          continue;
        }
        throw lastError;
      }

      if (response.ok) {
        try {
          return await response.json();
        } catch (error) {
          if (error instanceof SyntaxError) {
            throw new GithubApiError(
              "invalid_response",
              "GitHub returned a non-JSON response",
            );
          }
          lastError = new GithubApiError(
            "network_error",
            "GitHub response body could not be read",
          );
          if (attempt < this.maxRetries) {
            await this.sleepFn(this.baseRetryDelayMs * 2 ** attempt);
            continue;
          }
          throw lastError;
        }
      }

      if (await this.isRateLimited(response)) {
        lastError = new GithubApiError(
          "rate_limited",
          `GitHub rate limit reached (status ${response.status})`,
          response.status,
        );
        const requiredDelayMs = this.retryAfterMs(response) ?? 60_000;
        if (
          attempt < this.maxRetries &&
          requiredDelayMs <= maxRetryDelayMs
        ) {
          await this.sleepFn(requiredDelayMs);
          continue;
        }
        throw lastError;
      }

      lastError = new GithubApiError(
        "http_error",
        `GitHub request failed with status ${response.status}`,
        response.status,
      );
      if (retryableStatuses.has(response.status) && attempt < this.maxRetries) {
        await this.sleepFn(this.retryDelayMs(response, attempt));
        continue;
      }
      throw lastError;
    }
    throw lastError ?? new GithubApiError("http_error", "GitHub request failed");
  }

  async searchRepositories(
    query: string,
    options: { perPage: number; page: number },
  ): Promise<GithubSearchPage> {
    const url = new URL("https://api.github.com/search/repositories");
    url.searchParams.set("q", query);
    url.searchParams.set("sort", "stars");
    url.searchParams.set("order", "desc");
    url.searchParams.set("per_page", String(options.perPage));
    url.searchParams.set("page", String(options.page));
    const parsed = searchResponseSchema.safeParse(
      await this.requestJson(url.toString()),
    );
    if (!parsed.success) {
      throw new GithubApiError(
        "invalid_response",
        "GitHub search response was invalid",
      );
    }
    return {
      items: parsed.data.items.map(toRepositoryData),
      totalCount: parsed.data.total_count,
    };
  }

  async getRepositoryById(
    githubId: bigint,
  ): Promise<GithubRepositoryData> {
    const parsed = repositorySchema.safeParse(
      await this.requestJson(
        `https://api.github.com/repositories/${githubId.toString()}`,
      ),
    );
    if (!parsed.success) {
      throw new GithubApiError(
        "invalid_response",
        "GitHub repository response was invalid",
      );
    }
    return toRepositoryData(parsed.data);
  }

  async getRepositoryLanguages(
    fullName: string,
  ): Promise<Map<string, number>> {
    const parsed = languagesResponseSchema.safeParse(
      await this.requestJson(
        `https://api.github.com/repos/${repoPath(fullName)}/languages`,
      ),
    );
    if (!parsed.success) {
      throw new GithubApiError(
        "invalid_response",
        "GitHub languages response was invalid",
      );
    }
    return new Map(Object.entries(parsed.data));
  }

  async getLabelSignals(fullName: string): Promise<GithubLabelSignals> {
    const hasLabel = async (label: string): Promise<boolean> => {
      const url = `https://api.github.com/repos/${repoPath(fullName)}/labels/${encodeURIComponent(label)}`;
      try {
        const parsed = labelResponseSchema.safeParse(
          await this.requestJson(url),
        );
        if (!parsed.success) {
          throw new GithubApiError(
            "invalid_response",
            "GitHub label response was invalid",
          );
        }
        return parsed.data.name.toLowerCase() === label.toLowerCase();
      } catch (error) {
        if (error instanceof GithubApiError && error.status === 404) {
          return false;
        }
        throw error;
      }
    };
    const [hasGoodFirstIssue, hasHelpWanted] = await Promise.all([
      hasLabel("good first issue"),
      hasLabel("help wanted"),
    ]);
    return { hasGoodFirstIssue, hasHelpWanted };
  }
}
