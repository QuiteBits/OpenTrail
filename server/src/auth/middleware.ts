import type { NextFunction, Request, Response } from "express";
import type { User } from "@prisma/client";
import { AppError } from "../errors.js";
import { getSessionToken } from "./cookies.js";
import type { SessionService } from "./sessions.js";

declare global {
  namespace Express {
    interface Request {
      user?: User;
      sessionId?: string;
    }
  }
}

export function requireAuth(sessions: SessionService | undefined) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!sessions) {
        next(
          new AppError(
            503,
            "auth_not_configured",
            "Authentication is not configured",
          ),
        );
        return;
      }
      const token = getSessionToken(req.headers.cookie);
      const session = token
        ? await sessions.findSessionByToken(token)
        : null;
      if (!session) {
        next(
          new AppError(401, "unauthenticated", "Authentication required"),
        );
        return;
      }
      req.user = session.user;
      req.sessionId = session.sessionId;
      next();
    } catch (error) {
      next(error);
    }
  };
}
