import { Router } from "express";
import type { Config } from "../config.js";
import { ConfigError, parseCorsAllowedOrigins } from "../config.js";
import type { DatabaseClient } from "../db/client.js";
import { AppError } from "../errors.js";
import type { Logger } from "../logger.js";
import { toUserDto } from "../users/dto.js";
import {
  getOAuthStateCookieValue,
  getSessionToken,
  serializeClearedOAuthStateCookie,
  serializeClearedSessionCookie,
  serializeOAuthStateCookie,
  serializeSessionCookie,
  type CookieOptions,
  type CookieSameSite,
} from "./cookies.js";
import {
  createGithubOAuthClient,
  GithubOAuthError,
  type GithubOAuthClient,
} from "./github.js";
import type { SessionService } from "./sessions.js";

export interface AuthRouterDeps {
  logger: Logger;
  prisma?: DatabaseClient;
  sessions?: SessionService;
  config?: Config;
  githubClient?: GithubOAuthClient;
}

function oauthStateCookieOptions(
  config: Config | undefined,
): CookieOptions {
  return { ...cookieOptions(config), sameSite: "Lax" };
}

function cookieOptions(config: Config | undefined): CookieOptions {
  const sameSite: CookieSameSite =
    config?.SESSION_COOKIE_SAMESITE === "none"
      ? "None"
      : config?.SESSION_COOKIE_SAMESITE === "strict"
        ? "Strict"
        : "Lax";
  const secure =
    config?.NODE_ENV === "production" ||
    sameSite === "None" ||
    config?.SESSION_COOKIE_SECURE === "true";
  return { secure, sameSite };
}

function notConfigured(
  logger: Logger,
  missing: string,
): AppError {
  logger.error({ missing }, "authentication is not configured");
  return new AppError(
    503,
    "auth_not_configured",
    "GitHub sign-in is not configured",
  );
}

export function createAuthRouter(deps: AuthRouterDeps) {
  const router = Router();

  function resolveGithubClient() {
    if (deps.githubClient) {
      return deps.githubClient;
    }
    if (!deps.config) {
      throw notConfigured(deps.logger, "config");
    }
    try {
      return createGithubOAuthClient(deps.config);
    } catch (error) {
      if (error instanceof ConfigError) {
        throw notConfigured(deps.logger, error.message);
      }
      throw error;
    }
  }

  router.get("/github", async (_req, res, next) => {
    try {
      if (!deps.prisma || !deps.sessions) {
        throw notConfigured(deps.logger, "database");
      }
      const client = resolveGithubClient();
      const state = await deps.sessions.createOAuthState();
      res.setHeader(
        "Set-Cookie",
        serializeOAuthStateCookie(state, oauthStateCookieOptions(deps.config)),
      );
      res.redirect(302, client.buildAuthorizeUrl(state));
    } catch (error) {
      next(error);
    }
  });

  router.get("/github/callback", async (req, res, next) => {
    try {
      if (!deps.prisma || !deps.sessions) {
        throw notConfigured(deps.logger, "database");
      }
      const cookieOpts = cookieOptions(deps.config);
      res.setHeader(
        "Set-Cookie",
        serializeClearedOAuthStateCookie(oauthStateCookieOptions(deps.config)),
      );
      const code = typeof req.query.code === "string" ? req.query.code : "";
      const state = typeof req.query.state === "string" ? req.query.state : "";
      const providerError =
        typeof req.query.error === "string" ? req.query.error : "";
      if (providerError) {
        throw new AppError(
          400,
          "oauth_denied",
          "GitHub sign-in was denied or failed",
        );
      }
      if (!code || !state) {
        throw new AppError(
          400,
          "oauth_callback_invalid",
          "Missing authorization code or state",
        );
      }
      const cookieState = getOAuthStateCookieValue(req.headers.cookie);
      if (!cookieState || cookieState !== state) {
        throw new AppError(
          400,
          "oauth_state_invalid",
          "OAuth state is invalid or expired",
        );
      }
      const stateValid = await deps.sessions.consumeOAuthState(state);
      if (!stateValid) {
        throw new AppError(
          400,
          "oauth_state_invalid",
          "OAuth state is invalid or expired",
        );
      }
      const client = resolveGithubClient();
      let profile;
      try {
        const accessToken = await client.exchangeCode(code);
        profile = await client.fetchProfile(accessToken);
      } catch (error) {
        if (error instanceof GithubOAuthError) {
          deps.logger.warn(
            { err: error },
            "github oauth exchange or profile fetch failed",
          );
          throw new AppError(
            502,
            "github_oauth_failed",
            "GitHub sign-in failed",
          );
        }
        throw error;
      }
      const user = await deps.prisma.user.upsert({
        where: { githubId: profile.id },
        create: {
          githubId: profile.id,
          login: profile.login,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
          githubSyncedAt: new Date(),
        },
        update: {
          login: profile.login,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
          githubSyncedAt: new Date(),
        },
      });
      const session = await deps.sessions.createSession(user.id);
      res.appendHeader(
        "Set-Cookie",
        serializeSessionCookie(session.token, {
          ...cookieOpts,
          maxAgeSeconds: Math.max(
            0,
            Math.floor(
              (session.expiresAt.getTime() - Date.now()) / 1000,
            ),
          ),
        }),
      );
      if (deps.config?.APP_BASE_URL) {
        res.redirect(302, deps.config.APP_BASE_URL);
        return;
      }
      res.status(200).json({ user: toUserDto(user) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/logout", async (req, res, next) => {
    try {
      const allowedOrigins = parseCorsAllowedOrigins(
        deps.config?.CORS_ALLOWED_ORIGINS,
      );
      const origin = req.headers.origin;
      if (
        origin &&
        allowedOrigins.length > 0 &&
        !allowedOrigins.includes(origin)
      ) {
        throw new AppError(
          403,
          "csrf_rejected",
          "Logout rejected for this origin",
        );
      }
      const contentType = req.headers["content-type"] ?? "";
      if (!contentType.includes("application/json")) {
        throw new AppError(
          400,
          "validation_failed",
          "Logout requires a JSON request body",
        );
      }
      const token = getSessionToken(req.headers.cookie);
      if (token && deps.sessions) {
        await deps.sessions.revokeToken(token);
      }
      res.setHeader(
        "Set-Cookie",
        serializeClearedSessionCookie(cookieOptions(deps.config)),
      );
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}
