import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.ts';
import { verifySignedSessionCookieValue } from '../lib/crypto.ts';
import { AppError, ForbiddenError, UnauthorizedError } from '../lib/errors.ts';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';
import { sessionStore } from '../services/sessionStore.ts';

export const SESSION_COOKIE_NAME = 'sos_session';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  authProvider: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
  authSessionId?: string;
}

export class SessionExpiredError extends AppError {
  constructor(message = 'Your session has expired. Please sign in again.') {
    super(message, 401, 'SESSION_EXPIRED');
  }
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (key) {
      cookies[key] = decodeURIComponent(rawValue);
    }
  }
  return cookies;
}

function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawList = [env.APP_URL, ...(env.CORS_ORIGIN ? env.CORS_ORIGIN.split(',') : [])];
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      origins.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin config
    }
  }
  return origins;
}

function assertCsrfHeaderForCookieMutation(req: Request): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return;
  }

  const origin = req.header('origin');
  const host = req.header('x-forwarded-host') || req.header('host');
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const allowedOrigins = getAllowedOrigins();
      const sameHost = Boolean(host && parsedOrigin.host === host);
      if (sameHost || allowedOrigins.has(parsedOrigin.origin)) {
        return;
      }
    } catch {
      // Fall through to ForbiddenError
    }
    throw new ForbiddenError('CSRF origin validation failed for cookie-authenticated request');
  }

  const requestedWith = req.header('x-requested-with');
  if (requestedWith === 'XMLHttpRequest') {
    return;
  }

  throw new ForbiddenError('CSRF validation failed for cookie-authenticated request');
}

function clearStaleSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cookies = parseCookieHeader(req.header('cookie'));
    const signedCookie = cookies[SESSION_COOKIE_NAME];
    let cookieFailure: AppError | null = null;

    if (signedCookie) {
      const rawToken = verifySignedSessionCookieValue(signedCookie);
      if (!rawToken) {
        cookieFailure = new UnauthorizedError('Invalid session cookie');
      } else {
        assertCsrfHeaderForCookieMutation(req);

        const verification = sessionStore.verifySessionToken(rawToken);
        if (verification.status === 'expired') {
          cookieFailure = new SessionExpiredError();
        } else if (verification.status !== 'valid') {
          cookieFailure = new UnauthorizedError('Session is invalid or revoked');
        } else {
          req.authUser = {
            uid: verification.session.userId,
            email: verification.session.email,
            emailVerified: verification.session.emailVerified,
            displayName: verification.session.displayName,
            authProvider: verification.session.authProvider,
          };
          req.authSessionId = verification.session.id;
          next();
          return;
        }
      }
    }

    const authHeader = req.header('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const idToken = authHeader.slice('Bearer '.length).trim();
      if (!idToken) {
        throw new UnauthorizedError('Missing bearer token');
      }

      const decoded = await verifyFirebaseIdToken(idToken);
      if (cookieFailure) {
        clearStaleSessionCookie(res);
      }
      req.authUser = {
        uid: decoded.uid,
        email: decoded.email || '',
        emailVerified: Boolean(decoded.email_verified),
        displayName: (decoded.name as string | undefined) || decoded.email || 'User',
        authProvider: decoded.firebase?.sign_in_provider || 'password',
      };
      next();
      return;
    }

    if (cookieFailure) {
      clearStaleSessionCookie(res);
      throw cookieFailure;
    }

    throw new UnauthorizedError('Authentication required');
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new UnauthorizedError('Invalid or expired authentication credentials'));
  }
}

export function requireVerifiedEmail(
  req: AuthRequest,
  _res: Response,
  next: NextFunction
): void {
  if (!req.authUser?.emailVerified) {
    next(new ForbiddenError('Email verification is required before accessing this resource'));
    return;
  }
  next();
}

export function getWorkspaceAccessToken(req: Request): string | undefined {
  const raw =
    req.header('x-workspace-access-token')?.trim() ||
    req.header('x-google-access-token')?.trim() ||
    '';
  if (!raw || raw.length > 4096 || /[\r\n\0]/.test(raw)) {
    return undefined;
  }
  return raw;
}
