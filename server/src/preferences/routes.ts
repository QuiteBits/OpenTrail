import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";
import type { SessionService } from "../auth/sessions.js";
import type { DatabaseClient } from "../db/client.js";
import { AppError } from "../errors.js";

function databaseNotConfigured(): AppError {
  return new AppError(
    503,
    "database_not_configured",
    "User data is not available",
  );
}

function normalizeValues(
  values: string[],
  options: { lowercase: boolean },
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const value = options.lowercase ? trimmed.toLowerCase() : trimmed;
    const key = value.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(value);
    }
  }
  return result;
}

const stringListSchema = z
  .array(
    z
      .string()
      .trim()
      .max(50)
      .refine(
        (value) => !value.includes("\0"),
        "must not contain NUL characters",
      ),
  )
  .max(20);

const patchPreferencesSchema = z
  .object({
    languages: stringListSchema.optional(),
    topics: stringListSchema.optional(),
    experienceLevel: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).nullish(),
  })
  .strict();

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

export function createPreferencesRouter(
  prisma: DatabaseClient | undefined,
  sessions: SessionService | undefined,
) {
  const router = Router();
  router.use(requireAuth(sessions));

  router.get("/", async (req, res, next) => {
    try {
      if (!prisma) {
        throw databaseNotConfigured();
      }
      const userId = req.user!.id;
      const preferences = await prisma.userPreferences.findUnique({
        where: { userId },
      });
      res.status(200).json({
        preferences: {
          userId,
          languages: preferences?.languages ?? [],
          topics: preferences?.topics ?? [],
          experienceLevel: preferences?.experienceLevel ?? null,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/", async (req, res, next) => {
    try {
      if (!prisma) {
        throw databaseNotConfigured();
      }
      const parsed = patchPreferencesSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw validationError(parsed.error);
      }
      const userId = req.user!.id;
      const data: {
        languages?: string[];
        topics?: string[];
        experienceLevel?: "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | null;
      } = {};
      if (parsed.data.languages !== undefined) {
        data.languages = normalizeValues(parsed.data.languages, {
          lowercase: false,
        });
      }
      if (parsed.data.topics !== undefined) {
        data.topics = normalizeValues(parsed.data.topics, {
          lowercase: true,
        });
      }
      if (parsed.data.experienceLevel !== undefined) {
        data.experienceLevel = parsed.data.experienceLevel ?? null;
      }
      const upsertArgs = {
        where: { userId },
        create: { userId, ...data },
        update: data,
      };
      let preferences;
      try {
        preferences = await prisma.userPreferences.upsert(upsertArgs);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          preferences = await prisma.userPreferences.upsert(upsertArgs);
        } else {
          throw error;
        }
      }
      res.status(200).json({
        preferences: {
          userId: preferences.userId,
          languages: preferences.languages,
          topics: preferences.topics,
          experienceLevel: preferences.experienceLevel,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
