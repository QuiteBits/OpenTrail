import { PrismaClient } from "@prisma/client";
import { ConfigError, type Config } from "../config.js";

export type DatabaseClient = PrismaClient;

export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });
}

let sharedClient: PrismaClient | undefined;
let sharedUrl: string | undefined;

export function getPrismaClient(config: Config): PrismaClient {
  const databaseUrl = config.DATABASE_URL;
  if (!databaseUrl) {
    throw new ConfigError(
      "DATABASE_URL is not configured. Set DATABASE_URL to the Neon pooled connection string (see server/.env.example) before using the database.",
    );
  }
  if (sharedClient && sharedUrl === databaseUrl) {
    return sharedClient;
  }
  if (sharedClient) {
    throw new ConfigError(
      "A Prisma client with a different DATABASE_URL already exists in this process. Disconnect it before creating another.",
    );
  }
  sharedClient = createPrismaClient(databaseUrl);
  sharedUrl = databaseUrl;
  return sharedClient;
}

export async function disconnectPrismaClient(): Promise<void> {
  if (!sharedClient) {
    return;
  }
  const client = sharedClient;
  sharedClient = undefined;
  sharedUrl = undefined;
  await client.$disconnect();
}
