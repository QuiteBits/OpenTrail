import { PgBoss, type Db as PgBossDb } from "pg-boss";
import type { DatabaseClient } from "../db/client.js";

export const jobQueueNames = {
  githubIngestion: "github-ingestion",
  repositorySync: "repository-sync",
  recommendationRefresh: "recommendation-refresh",
} as const;

export type JobQueueName =
  (typeof jobQueueNames)[keyof typeof jobQueueNames];

export interface QueuePolicyOptions {
  retryLimit: number;
  retryDelay: number;
  retryBackoff: boolean;
  retryDelayMax: number;
  expireInSeconds: number;
  retentionSeconds: number;
  deleteAfterSeconds: number;
}

export const defaultQueuePolicy: QueuePolicyOptions = {
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
  retryDelayMax: 600,
  expireInSeconds: 900,
  retentionSeconds: 14 * 24 * 60 * 60,
  deleteAfterSeconds: 7 * 24 * 60 * 60,
};

export function createBoss(connectionString: string): PgBoss {
  return new PgBoss({
    connectionString,
    max: 3,
    useListenNotify: false,
  });
}

type TransactionClient = Pick<DatabaseClient, "$queryRawUnsafe">;

export function prismaTransactionDb(
  tx: TransactionClient,
): PgBossDb {
  return {
    executeSql: async (text: string, values: unknown[] = []) => ({
      rows: await tx.$queryRawUnsafe(text, ...(values as never[])),
    }),
  } as PgBossDb;
}
