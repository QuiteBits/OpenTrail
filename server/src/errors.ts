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

const bodyParserErrorResponses: Record<
  number,
  { code: string; message: string }
> = {
  400: { code: "invalid_json", message: "Request body is not valid JSON" },
  413: { code: "payload_too_large", message: "Request body is too large" },
  415: {
    code: "unsupported_media_type",
    message: "Unsupported media type, charset, or content encoding",
  },
};

function getBodyParserError(
  err: unknown,
): { status: number; code: string; message: string } | undefined {
  if (err instanceof SyntaxError && "body" in err) {
    return { status: 400, ...bodyParserErrorResponses[400]! };
  }
  if (err === null || typeof err !== "object") {
    return undefined;
  }
  const candidate = err as {
    status?: unknown;
    statusCode?: unknown;
    type?: unknown;
  };
  const status =
    typeof candidate.status === "number"
      ? candidate.status
      : typeof candidate.statusCode === "number"
        ? candidate.statusCode
        : undefined;
  if (
    status === undefined ||
    status < 400 ||
    status > 499 ||
    typeof candidate.type !== "string" ||
    !(
      candidate.type.startsWith("entity.") ||
      candidate.type.startsWith("encoding.") ||
      candidate.type.startsWith("charset.")
    )
  ) {
    return undefined;
  }
  const mapped = bodyParserErrorResponses[status] ?? {
    code: "request_error",
    message: "Request could not be processed",
  };
  return { status, ...mapped };
}

export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const requestId = getRequestId(req);
    if (err instanceof URIError) {
      logger.warn({ requestId }, "malformed percent-encoded request target");
      res
        .status(400)
        .json(
          errorBody(
            "validation_failed",
            "Invalid request parameters",
            requestId,
          ),
        );
      return;
    }
    const bodyParserError = getBodyParserError(err);
    if (bodyParserError) {
      logger.warn(
        {
          requestId,
          statusCode: bodyParserError.status,
          code: bodyParserError.code,
        },
        "request body rejected",
      );
      res
        .status(bodyParserError.status)
        .json(
          errorBody(bodyParserError.code, bodyParserError.message, requestId),
        );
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
