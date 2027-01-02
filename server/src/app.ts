import { randomUUID } from "node:crypto";
import express from "express";
import pino from "pino";
import { pinoHttp } from "pino-http";
import { createAuthRouter } from "./auth/routes.js";
import { createBookmarksRouter } from "./bookmarks/routes.js";
import { createPreferencesRouter } from "./preferences/routes.js";
import {
  createRecommendationsRouter,
  type EnqueueRecommendationRefresh,
  type RecommendationRefreshProcessor,
} from "./recommendations/routes.js";
import { RefreshTracker } from "./recommendations/refresh-tracker.js";
import { SessionService } from "./auth/sessions.js";
import type { GithubOAuthClient } from "./auth/github.js";
import { parseCorsAllowedOrigins, type Config } from "./config.js";
import { createCorsMiddleware } from "./http/cors.js";
import type { DatabaseClient } from "./db/client.js";
import { createErrorHandler, createNotFoundHandler } from "./errors.js";
import type { Logger } from "./logger.js";
import { createProjectsRouter } from "./projects/routes.js";
import { createUsersRouter } from "./users/routes.js";

const requestIdPattern = /^[A-Za-z0-9._-]{1,128}$/;

export interface AppDeps {
  logger: Logger;
  prisma?: DatabaseClient;
  config?: Config;
  githubClient?: GithubOAuthClient;
  processRecommendationRefresh?: RecommendationRefreshProcessor;
  refreshTracker?: RefreshTracker;
  enqueueRecommendationRefresh?: EnqueueRecommendationRefresh;
}

export function createRefreshTracker(): RefreshTracker {
  return new RefreshTracker();
}

export function createApp(deps: AppDeps) {
  const app = express();

  app.disable("x-powered-by");

  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id =
          typeof incoming === "string" && requestIdPattern.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
      serializers: {
        req: (req) => ({
          id: req.id,
          method: req.method,
          url: (req.originalUrl ?? req.url ?? "").split("?")[0],
        }),
        res: (res) => ({
          statusCode: res.statusCode,
        }),
        err: pino.stdSerializers.err,
      },
    }),
  );

  app.use(
    createCorsMiddleware(parseCorsAllowedOrigins(deps.config?.CORS_ALLOWED_ORIGINS)),
  );

  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  const sessions = deps.prisma
    ? new SessionService(
        deps.prisma,
        deps.config?.SESSION_TTL_DAYS ?? 30,
      )
    : undefined;

  app.use(
    "/api/v1/auth",
    createAuthRouter({
      logger: deps.logger,
      ...(deps.prisma ? { prisma: deps.prisma } : {}),
      ...(sessions ? { sessions } : {}),
      ...(deps.config ? { config: deps.config } : {}),
      ...(deps.githubClient ? { githubClient: deps.githubClient } : {}),
    }),
  );
  app.use("/api/v1/users", createUsersRouter(sessions));
  app.use("/api/v1/projects", createProjectsRouter(deps.prisma));
  app.use(
    "/api/v1/preferences",
    createPreferencesRouter(deps.prisma, sessions),
  );
  app.use(
    "/api/v1/bookmarks",
    createBookmarksRouter(deps.prisma, sessions),
  );
  app.use(
    "/api/v1/recommendations",
    createRecommendationsRouter({
      logger: deps.logger,
      ...(deps.prisma ? { prisma: deps.prisma } : {}),
      ...(sessions ? { sessions } : {}),
      ...(deps.processRecommendationRefresh
        ? { processRefresh: deps.processRecommendationRefresh }
        : {}),
      refreshTracker: deps.refreshTracker ?? new RefreshTracker(),
      ...(deps.enqueueRecommendationRefresh
        ? { enqueueRefresh: deps.enqueueRecommendationRefresh }
        : {}),
    }),
  );

  app.use(createNotFoundHandler());
  app.use(createErrorHandler(deps.logger));

  return app;
}
