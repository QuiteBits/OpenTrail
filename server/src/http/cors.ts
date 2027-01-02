import type { NextFunction, Request, Response } from "express";
import { getRequestId } from "../errors.js";

const mutatingMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createCorsMiddleware(allowedOrigins: string[]) {
  const allowed = new Set(allowedOrigins);
  return (req: Request, res: Response, next: NextFunction) => {
    res.vary("Origin");
    const origin = req.headers.origin;
    if (!origin || !allowed.has(origin)) {
      if (origin && mutatingMethods.has(req.method)) {
        res.status(403).json({
          error: {
            code: "csrf_rejected",
            message: "Origin not allowed",
            requestId: getRequestId(req),
          },
        });
        return;
      }
      next();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Expose-Headers", "x-request-id");
    if (req.method === "OPTIONS") {
      res.setHeader(
        "Access-Control-Allow-Methods",
        "GET, POST, PATCH, DELETE, OPTIONS",
      );
      res.setHeader(
        "Access-Control-Allow-Headers",
        req.headers["access-control-request-headers"] ??
          "Content-Type, X-Request-Id",
      );
      res.setHeader("Access-Control-Max-Age", "86400");
      res.status(204).end();
      return;
    }
    next();
  };
}
