import { pathToFileURL } from "node:url";
import { loadConfig } from "../config.js";
import {
  disconnectPrismaClient,
  getPrismaClient,
} from "../db/client.js";
import { HttpGithubClient } from "../github/client.js";
import { createLogger } from "../logger.js";
import { GithubIngestionService } from "./service.js";

async function main(): Promise<void> {
  try {
    process.loadEnvFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  if (!config.DATABASE_URL) {
    process.stderr.write(
      "Failed to run ingestion: DATABASE_URL is not configured. Set DATABASE_URL to the Neon pooled connection string (see server/.env.example).\n",
    );
    process.exit(1);
  }

  const prisma = getPrismaClient(config);
  const client = new HttpGithubClient({
    ...(config.GITHUB_TOKEN ? { token: config.GITHUB_TOKEN } : {}),
  });
  const service = new GithubIngestionService(prisma, client, logger);

  try {
    const summary = await service.sync();
    logger.info({ summary }, "ingestion finished");
    process.exitCode =
      summary.failed > 0 || summary.stoppedReason !== undefined ? 1 : 0;
  } finally {
    await disconnectPrismaClient();
  }
}

const entryPoint = process.argv[1];
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Failed to run ingestion: ${message}\n`);
    process.exit(1);
  });
}
