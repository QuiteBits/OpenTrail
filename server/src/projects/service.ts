import type { Prisma } from "@prisma/client";
import type { DatabaseClient } from "../db/client.js";

export type ProjectSort =
  "stars_desc" | "stars_asc" | "updated_desc" | "name_asc";

export interface ProjectListQuery {
  page: number;
  pageSize: number;
  language?: string;
  topic?: string;
  search?: string;
  minStars?: number;
  goodFirstIssue?: boolean;
  sort: ProjectSort;
}

export interface ProjectDto {
  id: string;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  hasIssues: boolean;
  isFork: boolean;
  hasGoodFirstIssueLabel: boolean;
  hasHelpWantedLabel: boolean;
  labelSignalsObservedAt: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  languages: Array<{ language: string; bytes: number }>;
  topics: string[];
}

export const projectSelect = {
  id: true,
  fullName: true,
  htmlUrl: true,
  description: true,
  language: true,
  stars: true,
  forks: true,
  openIssues: true,
  hasIssues: true,
  isFork: true,
  hasGoodFirstIssueLabel: true,
  hasHelpWantedLabel: true,
  labelSignalsObservedAt: true,
  lastSyncedAt: true,
  createdAt: true,
  updatedAt: true,
  languages: { select: { language: true, bytes: true } },
  topics: { select: { topic: true } },
} satisfies Prisma.RepositorySelect;

type ProjectRow = Prisma.RepositoryGetPayload<{
  select: typeof projectSelect;
}>;

export function toProjectDto(row: ProjectRow): ProjectDto {
  return {
    id: row.id,
    fullName: row.fullName,
    htmlUrl: row.htmlUrl,
    description: row.description,
    language: row.language,
    stars: row.stars,
    forks: row.forks,
    openIssues: row.openIssues,
    hasIssues: row.hasIssues,
    isFork: row.isFork,
    hasGoodFirstIssueLabel: row.hasGoodFirstIssueLabel,
    hasHelpWantedLabel: row.hasHelpWantedLabel,
    labelSignalsObservedAt: row.labelSignalsObservedAt?.toISOString() ?? null,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    languages: row.languages
      .map((entry) => ({
        language: entry.language,
        bytes: Number(entry.bytes),
      }))
      .sort(
        (a, b) => b.bytes - a.bytes || a.language.localeCompare(b.language),
      ),
    topics: row.topics.map((entry) => entry.topic).sort(),
  };
}

function orderByFor(
  sort: ProjectSort,
): Prisma.RepositoryOrderByWithRelationInput[] {
  switch (sort) {
    case "stars_asc":
      return [{ stars: "asc" }, { updatedAt: "desc" }, { id: "asc" }];
    case "updated_desc":
      return [{ updatedAt: "desc" }, { id: "asc" }];
    case "name_asc":
      return [{ fullName: "asc" }, { id: "asc" }];
    case "stars_desc":
      return [{ stars: "desc" }, { updatedAt: "desc" }, { id: "asc" }];
  }
}

function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export interface ProjectListResult {
  items: ProjectDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export async function listProjects(
  prisma: DatabaseClient,
  query: ProjectListQuery,
): Promise<ProjectListResult> {
  const where: Prisma.RepositoryWhereInput = {
    archived: false,
    lastSyncedAt: { not: null },
    ...(query.language
      ? {
          language: {
            equals: escapeLikePattern(query.language),
            mode: "insensitive",
          },
        }
      : {}),
    ...(query.topic
      ? {
          topics: {
            some: {
              topic: {
                equals: escapeLikePattern(query.topic.toLowerCase()),
                mode: "insensitive",
              },
            },
          },
        }
      : {}),
    ...(query.search
      ? {
          OR: [
            {
              fullName: {
                contains: escapeLikePattern(query.search),
                mode: "insensitive",
              },
            },
            {
              description: {
                contains: escapeLikePattern(query.search),
                mode: "insensitive",
              },
            },
          ],
        }
      : {}),
    ...(query.minStars !== undefined ? { stars: { gte: query.minStars } } : {}),
    ...(query.goodFirstIssue !== undefined
      ? { hasGoodFirstIssueLabel: query.goodFirstIssue }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.repository.count({ where }),
    prisma.repository.findMany({
      where,
      select: projectSelect,
      orderBy: orderByFor(query.sort),
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return {
    items: rows.map(toProjectDto),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
  };
}

export async function getProject(
  prisma: DatabaseClient,
  id: string,
): Promise<ProjectDto | null> {
  const row = await prisma.repository.findFirst({
    where: { id, lastSyncedAt: { not: null } },
    select: projectSelect,
  });
  return row ? toProjectDto(row) : null;
}
