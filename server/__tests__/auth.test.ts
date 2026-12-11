import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { attachFinalErrorHandlers, createApiApp } from '../../server/app.ts';
import {
  hashSecret,
  signSessionCookieValue,
  verifySecret,
  verifySignedSessionCookieValue,
} from '../../server/lib/crypto.ts';
import { setIdTokenVerifierForTesting } from '../../server/lib/firebase-admin.ts';
import { authRateLimiter } from '../../server/routes/auth.ts';
import { sessionStore } from '../../server/services/sessionStore.ts';

function extractCookiePair(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const firstSegment = setCookieHeader.split(';')[0];
  assert.ok(firstSegment, 'Expected cookie key=value pair');
  return firstSegment;
}

describe('Specialist OS Authentication & Session Management', () => {
  let server: http.Server;
  let baseUrl: string;
  let mockTokenVerified = false;
  let mockUid = 'uid_user_1';

  before(async () => {
    setIdTokenVerifierForTesting(async (token: string) => {
      if (token === 'invalid-token') {
        throw new Error('Invalid token');
      }
      return {
        uid: mockUid,
        email: `${mockUid}@example.com`,
        email_verified: mockTokenVerified,
        name: 'Test User',
        firebase: { sign_in_provider: 'password' },
      } as unknown as DecodedIdToken;
    });

    const app = createApiApp();
    attachFinalErrorHandlers(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address && typeof address === 'object') {
          baseUrl = `http://127.0.0.1:${address.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    setIdTokenVerifierForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    sessionStore.clearAllForTesting();
    authRateLimiter.resetForTesting();
    mockTokenVerified = false;
    mockUid = 'uid_user_1';
  });

  it('hashes and verifies secrets using scrypt with random salts', async () => {
    const hash1 = await hashSecret('StrongPass123!');
    const hash2 = await hashSecret('StrongPass123!');

    assert.notEqual(hash1, hash2);
    assert.equal(await verifySecret('StrongPass123!', hash1), true);
    assert.equal(await verifySecret('WrongPass123!', hash1), false);
  });

  it('signs and detects tampering on session cookie values', () => {
    const signed = signSessionCookieValue('raw_token_abc');
    assert.equal(verifySignedSessionCookieValue(signed), 'raw_token_abc');

    const tampered = `${signed.slice(0, -4)}dead`;
    assert.equal(verifySignedSessionCookieValue(tampered), null);
  });

  it('creates an HttpOnly Secure SameSite=None Partitioned session and authenticates /me', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-firebase-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ deviceLabel: 'Desktop Browser' }),
    });

    assert.equal(createRes.status, 201);
    const setCookie = createRes.headers.get('set-cookie');
    assert.ok(setCookie?.includes('HttpOnly'));
    assert.ok(setCookie?.includes('Secure'));
    assert.ok(setCookie?.includes('SameSite=None'));
    assert.ok(setCookie?.includes('Partitioned'));

    const cookiePair = extractCookiePair(setCookie);
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user.uid, 'uid_user_1');
    assert.equal(meBody.user.emailVerified, false);
  });

  it('rejects unauthenticated requests to /me and invalidates session on logout', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/auth/me`);
    assert.equal(unauthRes.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-firebase-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    const cookiePair = extractCookiePair(loginRes.headers.get('set-cookie'));

    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(afterLogoutRes.status, 401);
  });

  it('updates email verification status via /refresh-verification', async () => {
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-firebase-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    const cookiePair = extractCookiePair(loginRes.headers.get('set-cookie'));

    mockTokenVerified = true;
    const refreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh-verification`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        Authorization: 'Bearer valid-firebase-token',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    assert.equal(refreshRes.status, 200);
    const refreshBody = await refreshRes.json();
    assert.equal(refreshBody.emailVerified, true);

    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    const meBody = await meRes.json();
    assert.equal(meBody.user.emailVerified, true);
  });

  it('returns 401 SESSION_EXPIRED when a session expires', async () => {
    const { rawToken } = sessionStore.createSession({
      userId: 'uid_user_1',
      email: 'uid_user_1@example.com',
      emailVerified: true,
      displayName: 'Test User',
      authProvider: 'password',
      deviceLabel: 'Expired Test Device',
      ttlMs: -1000,
    });

    const signed = signSessionCookieValue(rawToken);
    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: `sos_session=${encodeURIComponent(signed)}` },
    });

    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, 'SESSION_EXPIRED');
  });

  it('enforces session ownership on listing and revocation and blocks missing CSRF header', async () => {
    const res1 = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-firebase-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ deviceLabel: 'Device A' }),
    });
    const body1 = await res1.json();
    const cookieUser1 = extractCookiePair(res1.headers.get('set-cookie'));

    mockUid = 'uid_user_2';
    const res2 = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-firebase-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ deviceLabel: 'Device B' }),
    });
    const cookieUser2 = extractCookiePair(res2.headers.get('set-cookie'));

    // CSRF block without X-Requested-With or Origin
    const csrfFail = await fetch(
      `${baseUrl}/api/v1/auth/sessions/${body1.session.id}/revoke`,
      {
        method: 'POST',
        headers: { Cookie: cookieUser2 },
      }
    );
    assert.equal(csrfFail.status, 403);

    // Cross-user revocation block
    const crossUserFail = await fetch(
      `${baseUrl}/api/v1/auth/sessions/${body1.session.id}/revoke`,
      {
        method: 'POST',
        headers: {
          Cookie: cookieUser2,
          'X-Requested-With': 'XMLHttpRequest',
        },
      }
    );
    assert.equal(crossUserFail.status, 403);

    // Same-user revocation succeeds
    const listRes = await fetch(`${baseUrl}/api/v1/auth/sessions`, {
      headers: { Cookie: cookieUser1 },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.sessions.length, 1);

    const revokeRes = await fetch(
      `${baseUrl}/api/v1/auth/sessions/${body1.session.id}/revoke`,
      {
        method: 'POST',
        headers: {
          Cookie: cookieUser1,
          'X-Requested-With': 'XMLHttpRequest',
        },
      }
    );
    assert.equal(revokeRes.status, 200);
  });

  it('clears an invalid session cookie and returns 401 when no Bearer token is provided', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: {
        Cookie: 'sos_session=tampered-or-stale-cookie.invalid-signature',
      },
    });

    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, 'UNAUTHORIZED');
    assert.equal(body.error.message, 'Invalid session cookie');

    const clearedCookie = res.headers.get('set-cookie');
    assert.ok(clearedCookie?.includes('sos_session=;'));
    assert.ok(clearedCookie?.includes('Max-Age=0'));
  });

  it('falls back to valid Authorization Bearer token and clears a stale session cookie', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: {
        Cookie: 'sos_session=tampered-or-stale-cookie.invalid-signature',
        Authorization: 'Bearer valid-firebase-token',
      },
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.user.uid, 'uid_user_1');

    const clearedCookie = res.headers.get('set-cookie');
    assert.ok(clearedCookie?.includes('sos_session=;'));
    assert.ok(clearedCookie?.includes('Max-Age=0'));
  });

  it('rate limits sensitive authentication endpoints with 429 RATE_LIMIT_EXCEEDED', async () => {
    let lastStatus = 0;
    for (let i = 0; i < 21; i++) {
      const res = await fetch(`${baseUrl}/api/v1/auth/session`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer invalid-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      lastStatus = res.status;
    }

    assert.equal(lastStatus, 429);
  });
});
