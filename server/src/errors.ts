import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { Logger } from "./logger.js";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function getRequestId(req: Request): string {
  const id = (req as Request & { id?: unknown }).id;
  if (typeof id === "string" && id.length > 0) {
    return id;
  }
  if (typeof id === "number") {
    return String(id);
  }
  return randomUUID();
}

function errorBody(code: string, message: string, requestId: string) {
  return {
    error: {
      code,
      message,
      requestId,
    },
  };
}

export function createNotFoundHandler() {
  return (req: Request, res: Response) => {
    res
      .status(404)
      .json(errorBody("not_found", "Route not found", getRequestId(req)));
  };
}

function isBodyParseError(err: unknown): boolean {
  return (
    err instanceof SyntaxError &&
    "body" in err &&
    "status" in err &&
    (err as { status?: unknown }).status === 400
  );
}

export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const requestId = getRequestId(req);
    if (isBodyParseError(err)) {
      res
        .status(400)
        .json(errorBody("invalid_json", "Request body is not valid JSON", requestId));
      return;
    }
    if (err instanceof AppError) {
      logger.warn(
        { err, requestId, statusCode: err.statusCode, code: err.code },
        "request failed",
      );
      res
        .status(err.statusCode)
        .json(errorBody(err.code, err.message, requestId));
      return;
    }
    logger.error({ err, requestId }, "unhandled error");
    res
      .status(500)
      .json(errorBody("internal_error", "Internal server error", requestId));
  };
}
