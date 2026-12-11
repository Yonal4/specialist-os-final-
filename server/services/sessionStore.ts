import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken, hashToken } from '../lib/crypto.ts';
import { ForbiddenError, NotFoundError } from '../lib/errors.ts';

export interface ServerSessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  authProvider: string;
  deviceLabel: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  revokedAt: number | null;
}

export interface SessionPublicView {
  id: string;
  deviceLabel: string;
  status: 'active' | 'revoked' | 'expired';
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent?: boolean;
}

export type SessionVerificationResult =
  | { status: 'valid'; session: ServerSessionRecord }
  | { status: 'expired'; session: ServerSessionRecord }
  | { status: 'revoked' | 'invalid' };

const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

class InMemorySessionStore {
  private readonly sessionsById = new Map<string, ServerSessionRecord>();
  private readonly sessionIdByTokenHash = new Map<string, string>();
  private readonly persistencePath: string;
  private readonly persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'sessions.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as { sessions?: ServerSessionRecord[] };
      const now = Date.now();
      for (const session of parsed.sessions || []) {
        if (!session?.id || !session?.tokenHash) continue;
        // Drop sessions expired over 7 days ago to keep snapshot bounded
        if (session.expiresAt + 7 * 24 * 60 * 60 * 1000 < now) continue;
        this.sessionsById.set(session.id, session);
        this.sessionIdByTokenHash.set(session.tokenHash, session.id);
      }
    } catch {
      // Ignore corrupt/empty store on boot
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      fs.mkdirSync(path.dirname(this.persistencePath), { recursive: true });
      const now = Date.now();
      const sessions = Array.from(this.sessionsById.values()).filter(
        (s) => s.expiresAt + 7 * 24 * 60 * 60 * 1000 >= now
      );
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify({ sessions }, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal on read-only environments
    }
  }

  createSession(params: {
    userId: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    authProvider: string;
    deviceLabel: string;
    ttlMs?: number;
  }): { rawToken: string; session: ServerSessionRecord } {
    const rawToken = generateSecureToken(32);
    const tokenHash = hashToken(rawToken);
    const id = `sess_${generateSecureToken(12)}`;
    const now = Date.now();
    const ttlMs = params.ttlMs ?? DEFAULT_SESSION_TTL_MS;

    const session: ServerSessionRecord = {
      id,
      tokenHash,
      userId: params.userId,
      email: params.email,
      emailVerified: params.emailVerified,
      displayName: params.displayName,
      authProvider: params.authProvider,
      deviceLabel: params.deviceLabel,
      createdAt: now,
      lastActiveAt: now,
      expiresAt: now + ttlMs,
      revokedAt: null,
    };

    this.sessionsById.set(id, session);
    this.sessionIdByTokenHash.set(tokenHash, id);
    this.saveToDisk();

    return { rawToken, session };
  }

  verifySessionToken(rawToken: string, now = Date.now()): SessionVerificationResult {
    const tokenHash = hashToken(rawToken);
    const sessionId = this.sessionIdByTokenHash.get(tokenHash);
    if (!sessionId) {
      return { status: 'invalid' };
    }

    const session = this.sessionsById.get(sessionId);
    if (!session) {
      return { status: 'invalid' };
    }

    const expectedBuf = Buffer.from(session.tokenHash, 'hex');
    const actualBuf = Buffer.from(tokenHash, 'hex');
    if (
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      return { status: 'invalid' };
    }

    if (session.revokedAt !== null) {
      return { status: 'revoked' };
    }

    if (now >= session.expiresAt) {
      return { status: 'expired', session };
    }

    session.lastActiveAt = now;
    return { status: 'valid', session };
  }

  updateVerificationStatus(sessionId: string, emailVerified: boolean): void {
    const session = this.sessionsById.get(sessionId);
    if (session) {
      session.emailVerified = emailVerified;
      session.lastActiveAt = Date.now();
      this.saveToDisk();
    }
  }

  listUserSessions(userId: string, currentSessionId?: string): SessionPublicView[] {
    const now = Date.now();
    const list: SessionPublicView[] = [];

    for (const session of this.sessionsById.values()) {
      if (session.userId !== userId) continue;
      const status: 'active' | 'revoked' | 'expired' =
        session.revokedAt !== null
          ? 'revoked'
          : now >= session.expiresAt
          ? 'expired'
          : 'active';

      list.push({
        id: session.id,
        deviceLabel: session.deviceLabel,
        status,
        createdAt: new Date(session.createdAt).toISOString(),
        lastActiveAt: new Date(session.lastActiveAt).toISOString(),
        expiresAt: new Date(session.expiresAt).toISOString(),
        isCurrent: session.id === currentSessionId,
      });
    }

    return list.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  revokeSessionById(sessionId: string, requestingUserId: string): ServerSessionRecord {
    const session = this.sessionsById.get(sessionId);
    if (!session) {
      throw new NotFoundError('Session not found');
    }
    if (session.userId !== requestingUserId) {
      throw new ForbiddenError('Cannot revoke another user session');
    }
    if (session.revokedAt === null) {
      session.revokedAt = Date.now();
      this.saveToDisk();
    }
    return session;
  }

  revokeByRawToken(rawToken: string): void {
    const tokenHash = hashToken(rawToken);
    const sessionId = this.sessionIdByTokenHash.get(tokenHash);
    if (!sessionId) return;
    const session = this.sessionsById.get(sessionId);
    if (session && session.revokedAt === null) {
      session.revokedAt = Date.now();
      this.saveToDisk();
    }
  }

  getKnownUserIdentity(
    userId: string
  ): { email: string; displayName: string } | null {
    let latest: ServerSessionRecord | null = null;
    for (const session of this.sessionsById.values()) {
      if (session.userId !== userId) continue;
      if (!latest || session.lastActiveAt > latest.lastActiveAt) {
        latest = session;
      }
    }
    if (!latest) return null;
    return {
      email: latest.email,
      displayName: latest.displayName,
    };
  }

  clearAllForTesting(): void {
    this.sessionsById.clear();
    this.sessionIdByTokenHash.clear();
  }
}

export const sessionStore = new InMemorySessionStore();
