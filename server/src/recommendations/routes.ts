import { Router } from "express";
import { requireAuth } from "../auth/middleware.js";
import type { SessionService } from "../auth/sessions.js";
import type { DatabaseClient } from "../db/client.js";
import { AppError } from "../errors.js";
import type { Logger } from "../logger.js";
import { RefreshTracker } from "./refresh-tracker.js";
import {
  createPendingRecommendationRun,
  getLatestRecommendations,
  processRecommendationRun,
} from "./service.js";

export type RecommendationRefreshProcessor = (
  userId: string,
  runId: string,
) => Promise<void>;

export type EnqueueRecommendationRefresh = (
  userId: string,
) => Promise<{ runId: string; status: string; jobId: string | null }>;

export interface RecommendationsRouterDeps {
  prisma?: DatabaseClient;
  sessions?: SessionService;
  logger: Logger;
  processRefresh?: RecommendationRefreshProcessor;
  refreshTracker?: RefreshTracker;
  enqueueRefresh?: EnqueueRecommendationRefresh;
}

function databaseNotConfigured(): AppError {
  return new AppError(
    503,
    "database_not_configured",
    "Recommendations are not available",
  );
}

export function createRecommendationsRouter(deps: RecommendationsRouterDeps) {
  const router = Router();
  const tracker = deps.refreshTracker ?? new RefreshTracker();
  router.use(requireAuth(deps.sessions));

  const processRefresh: RecommendationRefreshProcessor =
    deps.processRefresh ??
    (async (userId, runId) => {
      if (!deps.prisma) {
        return;
      }
      await processRecommendationRun(deps.prisma, userId, runId);
    });

  router.get("/", async (req, res, next) => {
    try {
      if (!deps.prisma) {
        throw databaseNotConfigured();
      }
      const result = await getLatestRecommendations(deps.prisma, req.user!.id);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/refresh", async (req, res, next) => {
    try {
      if (!deps.prisma) {
        throw databaseNotConfigured();
      }
      const userId = req.user!.id;
      if (deps.enqueueRefresh) {
        const enqueued = await deps.enqueueRefresh(userId);
        res
          .status(202)
          .json({ runId: enqueued.runId, status: enqueued.status });
        return;
      }
      const run = await createPendingRecommendationRun(deps.prisma, userId);
      setImmediate(() => {
        const processing = processRefresh(userId, run.id);
        tracker.track(processing);
        processing.catch((error: unknown) => {
          deps.logger.error(
            { err: error, runId: run.id, userId },
            "recommendation refresh failed",
          );
        });
      });
      res.status(202).json({ runId: run.id, status: run.status });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
