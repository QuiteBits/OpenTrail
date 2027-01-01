import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";
import type { SessionService } from "../auth/sessions.js";
import type { DatabaseClient } from "../db/client.js";
import { AppError } from "../errors.js";
import { projectSelect, toProjectDto } from "../projects/service.js";

function databaseNotConfigured(): AppError {
  return new AppError(
    503,
    "database_not_configured",
    "User data is not available",
  );
}

const createBookmarkSchema = z
  .object({
    repositoryId: z.string().uuid(),
  })
  .strict();

const listQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

const repositoryIdSchema = z.string().uuid();

function validationError(error: z.ZodError): AppError {
  const details = error.issues
    .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
    .join("; ");
  return new AppError(
    400,
    "validation_failed",
    `Invalid request parameters: ${details}`,
  );
}

export function createBookmarksRouter(
  prisma: DatabaseClient | undefined,
  sessions: SessionService | undefined,
) {
  const router = Router();
  router.use(requireAuth(sessions));

  router.post("/", async (req, res, next) => {
    try {
      if (!prisma) {
        throw databaseNotConfigured();
      }
      const parsed = createBookmarkSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw validationError(parsed.error);
      }
      const userId = req.user!.id;
      const repositoryId = parsed.data.repositoryId;
      const repository = await prisma.repository.findUnique({
        where: { id: repositoryId },
        select: { id: true },
      });
      if (!repository) {
        throw new AppError(404, "project_not_found", "Project not found");
      }
      try {
        const bookmark = await prisma.bookmark.create({
          data: { userId, repositoryId },
        });
        res.status(201).json({
          bookmark: {
            id: bookmark.id,
            repositoryId: bookmark.repositoryId,
            createdAt: bookmark.createdAt.toISOString(),
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          throw new AppError(
            409,
            "bookmark_exists",
            "Project is already bookmarked",
          );
        }
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.get("/", async (req, res, next) => {
    try {
      if (!prisma) {
        throw databaseNotConfigured();
      }
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw validationError(parsed.error);
      }
      const userId = req.user!.id;
      const { page, pageSize } = parsed.data;
      const [total, rows] = await Promise.all([
        prisma.bookmark.count({ where: { userId } }),
        prisma.bookmark.findMany({
          where: { userId },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            repositoryId: true,
            createdAt: true,
            repository: { select: projectSelect },
          },
        }),
      ]);
      res.status(200).json({
        items: rows.map((row) => ({
          id: row.id,
          repositoryId: row.repositoryId,
          createdAt: row.createdAt.toISOString(),
          project: toProjectDto(row.repository),
        })),
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:repositoryId", async (req, res, next) => {
    try {
      if (!prisma) {
        throw databaseNotConfigured();
      }
      const parsed = repositoryIdSchema.safeParse(req.params.repositoryId);
      if (!parsed.success) {
        throw validationError(parsed.error);
      }
      const userId = req.user!.id;
      const { count } = await prisma.bookmark.deleteMany({
        where: { userId, repositoryId: parsed.data },
      });
      if (count === 0) {
        throw new AppError(
          404,
          "bookmark_not_found",
          "Bookmark not found",
        );
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}
