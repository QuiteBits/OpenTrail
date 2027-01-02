import { Router } from "express";
import { z } from "zod";
import type { DatabaseClient } from "../db/client.js";
import { AppError } from "../errors.js";
import { getProject, listProjects } from "./service.js";

const noNul = (value: string) => !value.includes("\0");

const projectListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
    language: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(noNul, "must not contain NUL characters")
      .optional(),
    topic: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(noNul, "must not contain NUL characters")
      .optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine(noNul, "must not contain NUL characters")
      .optional(),
    minStars: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
    goodFirstIssue: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    sort: z
      .enum(["stars_desc", "stars_asc", "updated_desc", "name_asc"])
      .default("stars_desc"),
  })
  .strict();

const projectIdSchema = z.string().uuid();

function databaseNotConfigured(): AppError {
  return new AppError(
    503,
    "database_not_configured",
    "Project catalogue is not available",
  );
}

function validationError(error: z.ZodError): AppError {
  const details = error.issues
    .map((issue) => `${issue.path.join(".") || "query"}: ${issue.message}`)
    .join("; ");
  return new AppError(
    400,
    "validation_failed",
    `Invalid request parameters: ${details}`,
  );
}

export function createProjectsRouter(prisma: DatabaseClient | undefined) {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      if (!prisma) {
        throw databaseNotConfigured();
      }
      const parsed = projectListQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw validationError(parsed.error);
      }
      const query = parsed.data;
      const result = await listProjects(prisma, {
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        ...(query.language ? { language: query.language } : {}),
        ...(query.topic ? { topic: query.topic } : {}),
        ...(query.search ? { search: query.search } : {}),
        ...(query.minStars !== undefined
          ? { minStars: query.minStars }
          : {}),
        ...(query.goodFirstIssue !== undefined
          ? { goodFirstIssue: query.goodFirstIssue }
          : {}),
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      if (!prisma) {
        throw databaseNotConfigured();
      }
      const parsedId = projectIdSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        throw validationError(parsedId.error);
      }
      const project = await getProject(prisma, parsedId.data);
      if (!project) {
        throw new AppError(404, "project_not_found", "Project not found");
      }
      res.status(200).json({ project });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
