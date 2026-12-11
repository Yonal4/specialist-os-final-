import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  signSessionCookieValue,
  verifySignedSessionCookieValue,
} from '../lib/crypto.ts';
import { UnauthorizedError } from '../lib/errors.ts';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';
import { logger } from '../lib/logger.ts';
import {
  parseCookieHeader,
  requireAuth,
  SESSION_COOKIE_NAME,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { analyticsStore } from '../services/analyticsStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';
import { teamStore } from '../services/teamStore.ts';

export const authRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'auth',
});

export const authRouter = Router();

const createSessionSchema = z.object({
  deviceLabel: z.string().trim().min(1).max(120).optional(),
  ttlMs: z.number().int().min(1000).max(7 * 24 * 60 * 60 * 1000).optional(),
});

function setSessionCookie(res: Response, signedValue: string, maxAgeSeconds: number) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      signedValue
    )}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookie(res: Response) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

authRouter.post(
  '/v1/auth/session',
  authRateLimiter,
  validateBody(createSessionSchema),
  async (req, res, next) => {
    try {
      const authHeader = req.header('authorization');
      if (!authHeader?.startsWith('Bearer ')) {
        throw new UnauthorizedError('Missing Firebase ID token');
      }

      const idToken = authHeader.slice('Bearer '.length).trim();
      if (!idToken) {
        throw new UnauthorizedError('Missing Firebase ID token');
      }

      const decoded = await verifyFirebaseIdToken(idToken);
      const deviceLabel =
        req.body.deviceLabel ||
        req.header('user-agent')?.slice(0, 80) ||
        'Web Browser';

      const ttlMs = req.body.ttlMs ?? 24 * 60 * 60 * 1000;
      const { rawToken, session } = sessionStore.createSession({
        userId: decoded.uid,
        email: decoded.email || '',
        emailVerified: Boolean(decoded.email_verified),
        displayName: (decoded.name as string | undefined) || decoded.email || 'User',
        authProvider: decoded.firebase?.sign_in_provider || 'password',
        deviceLabel,
        ttlMs,
      });

      teamStore.recordUserIdentity({
        userId: session.userId,
        email: session.email,
        displayName: session.displayName,
      });

      const signedCookie = signSessionCookieValue(rawToken);
      setSessionCookie(res, signedCookie, Math.max(1, Math.floor(ttlMs / 1000)));

      const orgList = organizationStore.listOrganizationsForUser(session.userId);
      for (const bundle of orgList.organizations) {
        analyticsStore.recordSecurityAudit({
          organizationId: bundle.organization.id,
          dedupeKey: `sess_created:${session.id}`,
          category: 'auth',
          eventType: 'session_created',
          severity: 'low',
          actorUserId: session.userId,
          actorEmail: session.email,
          actorRole: bundle.membership.role,
          targetId: session.id,
          summary: `Authenticated session started (${session.authProvider}) on ${session.deviceLabel}.`,
          createdAt: new Date(session.createdAt).toISOString(),
        });
      }

      logger.info('Authenticated server session created', {
        userId: decoded.uid,
        sessionId: session.id,
        emailVerified: session.emailVerified,
      });

      res.status(201).json({
        user: {
          uid: session.userId,
          email: session.email,
          emailVerified: session.emailVerified,
          displayName: session.displayName,
          authProvider: session.authProvider,
        },
        session: {
          id: session.id,
          deviceLabel: session.deviceLabel,
          createdAt: new Date(session.createdAt).toISOString(),
          expiresAt: new Date(session.expiresAt).toISOString(),
        },
      });
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        next(error);
        return;
      }
      next(new UnauthorizedError('Invalid or expired Firebase ID token'));
    }
  }
);

authRouter.get('/v1/auth/me', requireAuth, (req: AuthRequest, res) => {
  if (req.authUser) {
    teamStore.recordUserIdentity({
      userId: req.authUser.uid,
      email: req.authUser.email,
      displayName: req.authUser.displayName,
    });
  }
  res.status(200).json({
    user: req.authUser,
    sessionId: req.authSessionId ?? null,
  });
});

authRouter.post(
  '/v1/auth/refresh-verification',
  authRateLimiter,
  requireAuth,
  async (req: AuthRequest, res, next) => {
    try {
      const authHeader = req.header('authorization');
      if (!authHeader?.startsWith('Bearer ')) {
        throw new UnauthorizedError('Missing Firebase ID token');
      }

      const idToken = authHeader.slice('Bearer '.length).trim();
      const decoded = await verifyFirebaseIdToken(idToken);
      if (decoded.uid !== req.authUser?.uid) {
        throw new UnauthorizedError('Token user mismatch');
      }

      const verified = Boolean(decoded.email_verified);
      if (req.authSessionId) {
        sessionStore.updateVerificationStatus(req.authSessionId, verified);
      }
      teamStore.recordUserIdentity({
        userId: decoded.uid,
        email: decoded.email || req.authUser?.email || '',
        displayName: (decoded.name as string | undefined) || req.authUser?.displayName || '',
      });

      res.status(200).json({
        uid: decoded.uid,
        emailVerified: verified,
      });
    } catch (error) {
      next(error);
    }
  }
);

authRouter.get('/v1/auth/sessions', requireAuth, (req: AuthRequest, res) => {
  const sessions = sessionStore.listUserSessions(
    req.authUser!.uid,
    req.authSessionId
  );
  res.status(200).json({ sessions });
});

authRouter.post(
  '/v1/auth/sessions/:sessionId/revoke',
  authRateLimiter,
  requireAuth,
  (req: AuthRequest, res) => {
    const { sessionId } = req.params;
    const revoked = sessionStore.revokeSessionById(sessionId, req.authUser!.uid);

    if (req.authSessionId === revoked.id) {
      clearSessionCookie(res);
    }

    const orgList = organizationStore.listOrganizationsForUser(req.authUser!.uid);
    for (const bundle of orgList.organizations) {
      analyticsStore.recordSecurityAudit({
        organizationId: bundle.organization.id,
        dedupeKey: `sess_revoked:${revoked.id}`,
        category: 'auth',
        eventType: 'session_revoked',
        severity: 'medium',
        actorUserId: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: bundle.membership.role,
        targetId: revoked.id,
        summary: `Revoked authenticated session ${revoked.id} (${revoked.deviceLabel}).`,
      });
    }

    logger.info('Session revoked', {
      userId: req.authUser!.uid,
      sessionId: revoked.id,
    });

    res.status(200).json({
      revoked: true,
      sessionId: revoked.id,
    });
  }
);

authRouter.post('/v1/auth/logout', authRateLimiter, (req, res) => {
  const cookies = parseCookieHeader(req.header('cookie'));
  const signedCookie = cookies[SESSION_COOKIE_NAME];
  if (signedCookie) {
    const rawToken = verifySignedSessionCookieValue(signedCookie);
    if (rawToken) {
      sessionStore.revokeByRawToken(rawToken);
    }
  }

  clearSessionCookie(res);
  res.status(200).json({ loggedOut: true });
});
