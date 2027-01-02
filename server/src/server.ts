import type { Server } from "node:http";
import { pathToFileURL } from "node:url";
import { createApp } from "./app.js";
import {
  disconnectPrismaClient,
  getPrismaClient,
  type DatabaseClient,
} from "./db/client.js";
import { loadConfig, type Config } from "./config.js";
import { HttpGithubClient } from "./github/client.js";
import { GithubIngestionService } from "./ingestion/service.js";
import { createBoss } from "./jobs/boss.js";
import { JobService } from "./jobs/service.js";
import { RefreshTracker } from "./recommendations/refresh-tracker.js";
import { createLogger, type Logger } from "./logger.js";
import type { EnqueueRecommendationRefresh } from "./recommendations/routes.js";

export interface RunningServer {
  server: Server;
  config: Config;
  port: number;
  close: () => Promise<void>;
}

export function startServer(
  config: Config,
  logger: Logger,
  prisma?: DatabaseClient,
  enqueueRecommendationRefresh?: EnqueueRecommendationRefresh,
): RunningServer {
  const refreshTracker = new RefreshTracker();
  const app = createApp({
    logger,
    config,
    refreshTracker,
    ...(prisma ? { prisma } : {}),
    ...(enqueueRecommendationRefresh
      ? { enqueueRecommendationRefresh }
      : {}),
  });
  const server = app.listen(config.PORT, config.HOST, (error?: Error) => {
    if (error) {
      logger.error({ err: error }, "server failed to listen");
      return;
    }
    const address = server.address();
    const actualPort =
      address !== null && typeof address === "object"
        ? address.port
        : config.PORT;
    logger.info(
      { host: config.HOST, port: actualPort, env: config.NODE_ENV },
      "server listening",
    );
  });

  let closePromise: Promise<void> | undefined;
  const close = () => {
    closePromise ??= (async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
      await refreshTracker.drain();
    })();
    return closePromise;
  };

  return {
    server,
    config,
    get port() {
      const address = server.address();
      return address !== null && typeof address === "object"
        ? address.port
        : config.PORT;
    },
    close,
  };
}

function loadEnvFileIfPresent(): void {
  try {
    process.loadEnvFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

async function main(): Promise<void> {
  loadEnvFileIfPresent();

  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Failed to start server: ${message}\n`);
    process.exit(1);
  }

  const logger = createLogger(config.LOG_LEVEL);
  const prisma = config.DATABASE_URL
    ? getPrismaClient(config)
    : undefined;

  let jobs: JobService | undefined;
  if (prisma) {
    const boss = createBoss(config.DIRECT_URL ?? config.DATABASE_URL!);
    const ingestion = new GithubIngestionService(
      prisma,
      new HttpGithubClient({
        ...(config.GITHUB_TOKEN ? { token: config.GITHUB_TOKEN } : {}),
      }),
      logger,
    );
    jobs = new JobService({ boss, prisma, ingestion, logger });
    try {
      await jobs.start();
    } catch (error) {
      logger.error({ err: error }, "job workers failed to start");
      process.exit(1);
    }
  }

  const running = startServer(
    config,
    logger,
    prisma,
    jobs
      ? (userId) => {
          return jobs!.enqueueRecommendationRefresh(userId);
        }
      : undefined,
  );

  running.server.once("error", (error) => {
    logger.error({ err: error }, "server failed");
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, "shutting down");
    const force = setTimeout(() => {
      logger.error("graceful shutdown timed out, exiting");
      process.exit(1);
    }, 10_000);
    force.unref();
    running
      .close()
      .then(() => jobs?.stop())
      .then(() => disconnectPrismaClient())
      .then(() => {
        clearTimeout(force);
        process.exit(0);
      })
      .catch((error: unknown) => {
        clearTimeout(force);
        logger.error({ err: error }, "error during shutdown");
        process.exit(1);
      });
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

const entryPoint = process.argv[1];
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Failed to start server: ${message}\n`);
    process.exit(1);
  });
}
