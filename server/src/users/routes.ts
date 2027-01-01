import { Router } from "express";
import { requireAuth } from "../auth/middleware.js";
import type { SessionService } from "../auth/sessions.js";
import { toUserDto } from "./dto.js";

export function createUsersRouter(sessions: SessionService | undefined) {
  const router = Router();
  router.get("/me", requireAuth(sessions), (req, res) => {
    res.status(200).json({ user: toUserDto(req.user!) });
  });
  return router;
}
