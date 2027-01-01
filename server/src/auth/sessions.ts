import { createHash, randomBytes } from "node:crypto";
import type { User } from "@prisma/client";
import type { DatabaseClient } from "../db/client.js";

export interface AuthenticatedSession {
  sessionId: string;
  user: User;
  expiresAt: DateTimeLike;
}

type DateTimeLike = Date;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

const oauthStateTtlMs = 10 * 60 * 1000;

export class SessionService {
  private readonly prisma: DatabaseClient;
  private readonly ttlMs: number;

  constructor(prisma: DatabaseClient, ttlDays: number) {
    this.prisma = prisma;
    this.ttlMs = ttlDays * 24 * 60 * 60 * 1000;
  }

  async createSession(
    userId: string,
  ): Promise<{ token: string; expiresAt: Date }> {
    await this.prisma.session.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    const token = generateToken();
    const expiresAt = new Date(Date.now() + this.ttlMs);
    await this.prisma.session.create({
      data: { userId, tokenHash: hashToken(token), expiresAt },
    });
    return { token, expiresAt };
  }

  async findSessionByToken(
    token: string,
  ): Promise<AuthenticatedSession | null> {
    if (!token) {
      return null;
    }
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!session) {
      return null;
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.prisma.session.deleteMany({ where: { id: session.id } });
      return null;
    }
    const updated = await this.prisma.session.updateMany({
      where: { id: session.id },
      data: { lastUsedAt: new Date() },
    });
    if (updated.count !== 1) {
      return null;
    }
    return {
      sessionId: session.id,
      user: session.user,
      expiresAt: session.expiresAt,
    };
  }

  async revokeToken(token: string): Promise<void> {
    if (!token) {
      return;
    }
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashToken(token) },
    });
  }

  async createOAuthState(): Promise<string> {
    await this.prisma.oAuthLoginState.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    const state = generateToken();
    await this.prisma.oAuthLoginState.create({
      data: {
        stateHash: hashToken(state),
        expiresAt: new Date(Date.now() + oauthStateTtlMs),
      },
    });
    return state;
  }

  async consumeOAuthState(state: string): Promise<boolean> {
    if (!state) {
      return false;
    }
    const record = await this.prisma.oAuthLoginState.findUnique({
      where: { stateHash: hashToken(state) },
    });
    if (!record) {
      return false;
    }
    const { count } = await this.prisma.oAuthLoginState.deleteMany({
      where: { id: record.id },
    });
    if (count !== 1) {
      return false;
    }
    return record.expiresAt.getTime() > Date.now();
  }
}
