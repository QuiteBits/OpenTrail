import { z } from "zod";

export const recommendationRefreshPayloadSchema = z.object({
  userId: z.string().uuid(),
  runId: z.string().uuid(),
});

export const repositorySyncPayloadSchema = z.object({
  repositoryId: z.string().uuid(),
});

export const githubIngestionPayloadSchema = z.object({}).strict();

export type RecommendationRefreshPayload = z.infer<
  typeof recommendationRefreshPayloadSchema
>;
export type RepositorySyncPayload = z.infer<
  typeof repositorySyncPayloadSchema
>;
