import { randomUUID } from "node:crypto";
import express from "express";
import pino from "pino";
import { pinoHttp } from "pino-http";
import { createErrorHandler, createNotFoundHandler } from "./errors.js";
import type { Logger } from "./logger.js";

const requestIdPattern = /^[A-Za-z0-9._-]{1,128}$/;

export interface AppDeps {
  logger: Logger;
}

export function createApp(deps: AppDeps) {
  const app = express();

  app.disable("x-powered-by");

  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id =
          typeof incoming === "string" && requestIdPattern.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
      serializers: {
        req: (req) => ({
          id: req.id,
          method: req.method,
          url: (req.originalUrl ?? req.url ?? "").split("?")[0],
        }),
        res: (res) => ({
          statusCode: res.statusCode,
        }),
        err: pino.stdSerializers.err,
      },
    }),
  );

  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.use(createNotFoundHandler());
  app.use(createErrorHandler(deps.logger));

  return app;
}
