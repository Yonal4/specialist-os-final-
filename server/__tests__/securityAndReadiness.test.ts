process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import { validateProductionConfig } from '../config/env.ts';
import { createLocalDataBackup, verifyLocalDataBackup } from '../db/backup.ts';
import {
  decryptCredentialPayload,
  encryptCredentialPayload,
  signSessionCookieValue,
} from '../lib/crypto.ts';
import { sanitizeLogUrl, redactSensitive } from '../lib/logger.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { renderOAuthPopupHtml } from '../routes/integrations.ts';
import { monitoringService } from '../services/monitoringService.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';
import { teamStore } from '../services/teamStore.ts';

function cookieHeaders(cookie: string, extra?: Record<string, string>): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Cookie: cookie,
    'X-Requested-With': 'XMLHttpRequest',
    ...(extra || {}),
  };
}

describe('Step 15 — Security Hardening, Readiness & E2E Verification', () => {
  let server: http.Server;
  let baseUrl: string;

  let ownerCookie: string;
  let employeeCookie: string;
  let unverifiedCookie: string;
  let rivalCookie: string;
  let expiredCookie: string;
  let revokedCookie: string;

  let acmeOrgId: string;
  let rivalOrgId: string;

  const ownerUid = `sec_owner_${Date.now()}`;
  const employeeUid = `sec_emp_${Date.now()}`;
  const unverifiedUid = `sec_unver_${Date.now()}`;
  const rivalUid = `sec_rival_${Date.now()}`;

  before(async () => {
    const app = createApiApp();

    // Isolated rate-limiter test route
    const testLimiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      keyPrefix: 'sec-test-limit',
    });
    app.get('/api/test-ratelimit', testLimiter, (_req, res) => {
      res.status(200).json({ ok: true });
    });

    attachFinalErrorHandlers(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const ownerSess = sessionStore.createSession({
      userId: ownerUid,
      email: 'owner@acme-sec.test',
      emailVerified: true,
      displayName: 'Acme Owner',
      authProvider: 'password',
      deviceLabel: 'test-runner',
    });
    ownerCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      signSessionCookieValue(ownerSess.rawToken)
    )}`;

    const empSess = sessionStore.createSession({
      userId: employeeUid,
      email: 'employee@acme-sec.test',
      emailVerified: true,
      displayName: 'Acme Employee',
      authProvider: 'password',
      deviceLabel: 'test-runner',
    });
    employeeCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      signSessionCookieValue(empSess.rawToken)
    )}`;

    const unverSess = sessionStore.createSession({
      userId: unverifiedUid,
      email: 'unverified@acme-sec.test',
      emailVerified: false,
      displayName: 'Unverified User',
      authProvider: 'password',
      deviceLabel: 'test-runner',
    });
    unverifiedCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      signSessionCookieValue(unverSess.rawToken)
    )}`;

    const rivalSess = sessionStore.createSession({
      userId: rivalUid,
      email: 'rival@other-sec.test',
      emailVerified: true,
      displayName: 'Rival Owner',
      authProvider: 'password',
      deviceLabel: 'test-runner',
    });
    rivalCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      signSessionCookieValue(rivalSess.rawToken)
    )}`;

    const expSess = sessionStore.createSession({
      userId: ownerUid,
      email: 'owner@acme-sec.test',
      emailVerified: true,
      displayName: 'Expired',
      authProvider: 'password',
      deviceLabel: 'test-runner',
      ttlMs: -5000,
    });
    expiredCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      signSessionCookieValue(expSess.rawToken)
    )}`;

    const revSess = sessionStore.createSession({
      userId: ownerUid,
      email: 'owner@acme-sec.test',
      emailVerified: true,
      displayName: 'Revoked',
      authProvider: 'password',
      deviceLabel: 'test-runner',
    });
    sessionStore.revokeSessionById(revSess.session.id, ownerUid);
    revokedCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      signSessionCookieValue(revSess.rawToken)
    )}`;

    // Create organizations and add employee role
    const acmeRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie),
      body: JSON.stringify({
        name: 'Acme Sec Org',
        industry: 'Technology',
        companySize: '11-50',
        plan: 'enterprise', // Client privilege escalation attempt; must become starter
      }),
    });
    assert.equal(acmeRes.status, 201);
    const acmeBundle = (await acmeRes.json()) as {
      organization: { id: string; plan: string };
    };
    assert.equal(acmeBundle.organization.plan, 'starter');
    acmeOrgId = acmeBundle.organization.id;

    organizationStore.addInvitedMember({
      organizationId: acmeOrgId,
      userId: employeeUid,
      role: 'employee',
    });
    teamStore.recordUserIdentity({
      userId: employeeUid,
      email: 'employee@acme-sec.test',
      displayName: 'Acme Employee',
    });

    const rivalRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: cookieHeaders(rivalCookie),
      body: JSON.stringify({
        name: 'Rival Sec Org',
        industry: 'Logistics',
        companySize: '1-10',
      }),
    });
    assert.equal(rivalRes.status, 201);
    const rivalBundle = (await rivalRes.json()) as { organization: { id: string } };
    rivalOrgId = rivalBundle.organization.id;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('Authentication Security: rejects tampered, expired, revoked, unverified cookies and cross-origin CSRF', async () => {
    // Unauthenticated
    const unauth = await fetch(`${baseUrl}/api/v1/organizations`);
    assert.equal(unauth.status, 401);

    // Tampered HMAC cookie
    const tampered = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=forgedtoken.badhmac` },
    });
    assert.equal(tampered.status, 401);

    // Expired session
    const expired = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Cookie: expiredCookie },
    });
    assert.equal(expired.status, 401);
    const expBody = (await expired.json()) as { error: { code: string } };
    assert.equal(expBody.error.code, 'SESSION_EXPIRED');

    // Revoked session
    const revoked = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Cookie: revokedCookie },
    });
    assert.equal(revoked.status, 401);

    // Unverified email user blocked
    const unver = await fetch(`${baseUrl}/api/v1/organizations`, {
      headers: { Cookie: unverifiedCookie },
    });
    assert.equal(unver.status, 403);

    // Cross-origin CSRF blocked EVEN WITH X-Requested-With
    const csrfCrossOrigin = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie, { Origin: 'https://evil-attacker.example' }),
      body: JSON.stringify({
        name: 'Hijacked Org',
        industry: 'Finance',
        companySize: '1-10',
      }),
    });
    assert.equal(csrfCrossOrigin.status, 403);

    // Malformed JSON returns 400 INVALID_JSON cleanly instead of 500
    const badJson = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie),
      body: '{"brokenJson": ',
    });
    assert.equal(badJson.status, 400);
    const badJsonBody = (await badJson.json()) as { error: { code: string } };
    assert.equal(badJsonBody.error.code, 'INVALID_JSON');
  });

  it('Security Headers, Health Probes & RBAC-Protected Monitoring Metrics', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(
      healthRes.headers.get('cross-origin-opener-policy'),
      'same-origin-allow-popups'
    );
    assert.equal(healthRes.headers.get('x-dns-prefetch-control'), 'off');

    const healthJson = (await healthRes.json()) as {
      status: string;
      database: { projectId: string | null; databaseId: string | null; configured: boolean };
    };
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.database.configured, true);
    // GCP internal project identifiers must not leak on public unauthenticated health probe
    assert.equal(healthJson.database.projectId, null);
    assert.equal(healthJson.database.databaseId, null);

    const liveRes = await fetch(`${baseUrl}/api/health/live`);
    assert.equal(liveRes.status, 200);
    const liveJson = (await liveRes.json()) as { status: string };
    assert.equal(liveJson.status, 'alive');

    const readyRes = await fetch(`${baseUrl}/api/health/ready`);
    assert.equal(readyRes.status, 200);
    const readyJson = (await readyRes.json()) as { status: string };
    assert.equal(readyJson.status, 'ready');

    // System metrics RBAC + multi-tenant isolation checks
    const unauthMetrics = await fetch(
      `${baseUrl}/api/v1/system/metrics?organizationId=${acmeOrgId}`
    );
    assert.equal(unauthMetrics.status, 401);

    const empMetrics = await fetch(
      `${baseUrl}/api/v1/system/metrics?organizationId=${acmeOrgId}`,
      { headers: { Cookie: employeeCookie } }
    );
    assert.equal(empMetrics.status, 403);

    const rivalMetrics = await fetch(
      `${baseUrl}/api/v1/system/metrics?organizationId=${acmeOrgId}`,
      { headers: { Cookie: rivalCookie } }
    );
    assert.equal(rivalMetrics.status, 403);

    const ownerMetrics = await fetch(
      `${baseUrl}/api/v1/system/metrics?organizationId=${acmeOrgId}`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(ownerMetrics.status, 200);
    const metricsBody = (await ownerMetrics.json()) as {
      monitoring: { http: { totalRequests: number } };
      database: { projectId: string | null };
    };
    assert.ok(metricsBody.monitoring.http.totalRequests >= 0);
    assert.ok(metricsBody.database.projectId);
  });

  it('Production Config Validator enforces strong secrets, HTTPS URL, and paired provider secrets', () => {
    const invalid = validateProductionConfig({
      NODE_ENV: 'production',
      APP_URL: 'http://insecure.example.com',
      GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
      SESSION_SECRET: 'short',
      INTEGRATIONS_ENCRYPTION_KEY: 'changeme-changeme-changeme-changeme-1234',
      STRIPE_SECRET_KEY: 'sk_live_only',
      CORS_ORIGIN: '*',
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.length >= 6);

    const valid = validateProductionConfig({
      NODE_ENV: 'production',
      APP_URL: 'https://app.specialistos.com',
      GEMINI_API_KEY: 'AIza_real_server_side_key_value',
      SESSION_SECRET: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6',
      INTEGRATIONS_ENCRYPTION_KEY: 'z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4',
      STRIPE_SECRET_KEY: 'sk_live_configured',
      STRIPE_WEBHOOK_SECRET: 'whsec_configured',
      CORS_ORIGIN: 'https://app.specialistos.com',
    });
    assert.equal(valid.valid, true);
    assert.equal(valid.errors.length, 0);
  });

  it('Log Redaction & AES-256-GCM Credential Encryption protect secrets', () => {
    const redacted = redactSensitive({
      requestId: 'req-keep-me',
      accessToken: 'ya29.secret_google_token',
      refreshToken: '1//secret_refresh',
      clientSecret: 'shpss_secret',
      webhookSecret: 'whsec_secret',
      authHeader: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      url: '/api/v1/integrations/oauth/slack/callback?code=oauth_code_123&state=signed_state_abc',
    }) as Record<string, unknown>;

    assert.equal(redacted.requestId, 'req-keep-me');
    assert.equal(redacted.accessToken, '[REDACTED]');
    assert.equal(redacted.refreshToken, '[REDACTED]');
    assert.equal(redacted.clientSecret, '[REDACTED]');
    assert.equal(redacted.webhookSecret, '[REDACTED]');
    assert.equal(redacted.authHeader, 'Bearer [REDACTED]');
    assert.ok(!String(redacted.url).includes('oauth_code_123'));
    assert.ok(!String(redacted.url).includes('signed_state_abc'));
    assert.ok(!sanitizeLogUrl('/callback?token=secret123&ok=1').includes('secret123'));

    const ciphertext = encryptCredentialPayload({ token: 'xoxb-secret', scope: 'chat:write' });
    assert.ok(ciphertext.startsWith('v1:'));
    assert.ok(!ciphertext.includes('xoxb-secret'));

    const decrypted = decryptCredentialPayload<{ token: string; scope: string }>(ciphertext);
    assert.deepEqual(decrypted, { token: 'xoxb-secret', scope: 'chat:write' });

    // Tampered authTag/ciphertext fails closed
    assert.equal(decryptCredentialPayload(`${ciphertext.slice(0, -4)}ffff`), null);
  });

  it('File Upload & Sandboxed Download Security blocks traversal, spoofed magic bytes, and raw HTML execution', async () => {
    // Path traversal filename blocked
    const traversalRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        fileName: '../../etc/passwd.txt',
        mimeType: 'text/plain',
        textContent: 'safe text',
      }),
    });
    assert.equal(traversalRes.status, 400);

    // Spoofed PDF containing HTML/script instead of %PDF- magic bytes
    const spoofedPdfRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        fileName: 'malicious.pdf',
        mimeType: 'application/pdf',
        base64Data: Buffer.from('<script>alert(1)</script>', 'utf8').toString('base64'),
      }),
    });
    assert.equal(spoofedPdfRes.status, 400);

    // Spoofed PNG in Knowledge Hub without PNG signature
    const spoofedPngKnowledge = await fetch(`${baseUrl}/api/v1/knowledge/sources/upload`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        collectionId: 'col_nonexistent',
        fileName: 'fake.png',
        mimeType: 'image/png',
        base64Data: Buffer.from('not a real png', 'utf8').toString('base64'),
      }),
    });
    assert.equal(spoofedPngKnowledge.status, 400);

    // Valid HTML document upload downloads with strict sandbox CSP + text/plain MIME
    const htmlUpload = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        fileName: 'report.html',
        mimeType: 'text/html',
        textContent: '<html><body><script>alert(1)</script><p>Report</p></body></html>',
        processMode: 'sync',
      }),
    });
    assert.equal(htmlUpload.status, 201);
    const uploaded = (await htmlUpload.json()) as { document: { id: string } };

    // Cross-tenant download denied
    const rivalDownload = await fetch(
      `${baseUrl}/api/v1/documents/${uploaded.document.id}/download?organizationId=${acmeOrgId}`,
      { headers: { Cookie: rivalCookie } }
    );
    assert.equal(rivalDownload.status, 403);

    // Owner download gets sandbox CSP + nosniff + no-store + text/plain coercion
    const downloadRes = await fetch(
      `${baseUrl}/api/v1/documents/${uploaded.document.id}/download?organizationId=${acmeOrgId}`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(downloadRes.status, 200);
    assert.equal(downloadRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    assert.equal(downloadRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(downloadRes.headers.get('cache-control'), 'private, no-store');
    assert.ok((downloadRes.headers.get('content-type') || '').startsWith('text/plain'));
  });

  it('OAuth Popup HTML eliminates wildcard postMessage and escapes XSS', () => {
    const html = renderOAuthPopupHtml({
      ok: true,
      providerId: 'slack',
      organizationId: acmeOrgId,
      message: 'Connected </script><script>alert(1)</script>',
    });

    assert.ok(html.includes('http-equiv="Content-Security-Policy"'));
    assert.ok(!html.includes("postMessage(payload, '*')"));
    assert.ok(!html.includes('</script><script>alert(1)</script>'));
    assert.ok(html.includes('window.opener.postMessage(payload, targetOrigin)'));
  });

  it('Webhook Signatures & Direct Plan Escalation fail closed', async () => {
    // Direct plan upgrade via PATCH organization rejected 403
    const planEscalation = await fetch(`${baseUrl}/api/v1/organizations/${acmeOrgId}`, {
      method: 'PATCH',
      headers: cookieHeaders(ownerCookie),
      body: JSON.stringify({ plan: 'enterprise' }),
    });
    assert.equal(planEscalation.status, 403);

    // Unsigned Slack webhook rejected 403
    const slackBadWebhook = await fetch(`${baseUrl}/api/v1/integrations/webhooks/slack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'url_verification', challenge: 'abc' }),
    });
    assert.equal(slackBadWebhook.status, 403);

    // Unsigned Stripe webhook rejected 403/503
    const stripeBadWebhook = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': 't=123,v1=deadbeef',
      },
      body: JSON.stringify({ id: 'evt_bad' }),
    });
    assert.ok(stripeBadWebhook.status === 403 || stripeBadWebhook.status === 503);
  });

  it('Rate Limiting returns 429 RATE_LIMIT_EXCEEDED with Retry-After header', async () => {
    const r1 = await fetch(`${baseUrl}/api/test-ratelimit`);
    const r2 = await fetch(`${baseUrl}/api/test-ratelimit`);
    const r3 = await fetch(`${baseUrl}/api/test-ratelimit`);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get('retry-after'));
    assert.equal(r3.headers.get('x-ratelimit-remaining'), '0');
    const body = (await r3.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'RATE_LIMIT_EXCEEDED');
  });

  it('Database Backup Utility snapshots data safely, excludes .session-secret, and detects tampering', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-backup-test-'));
    const dataDir = path.join(tmpRoot, 'data');
    const backupRoot = path.join(tmpRoot, 'backups');

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, '.session-secret'), 'top-secret-key', 'utf8');
      fs.writeFileSync(
        path.join(dataDir, 'organizations.json'),
        JSON.stringify({ organizations: [{ id: acmeOrgId }] }),
        'utf8'
      );

      const { backupDir, manifest } = createLocalDataBackup({
        dataDir,
        backupRootDir: backupRoot,
      });

      assert.equal(manifest.fileCount, 1);
      assert.ok(!manifest.files.some((f) => f.relativePath.includes('.session-secret')));
      assert.equal(verifyLocalDataBackup(backupDir).valid, true);

      // Tamper with backup file and verify checksum mismatch is detected
      const backedUpOrgPath = path.join(backupDir, 'data', 'organizations.json');
      fs.appendFileSync(backedUpOrgPath, 'tampered');
      const afterTamper = verifyLocalDataBackup(backupDir);
      assert.equal(afterTamper.valid, false);
      assert.deepEqual(afterTamper.mismatches, ['checksum:organizations.json']);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('E2E Multi-Tenant Journey: workflow creation, high-risk human approval gate, and analytics/monitoring consistency', async () => {
    monitoringService.resetForTesting();

    // Create workflow with trigger -> high-risk human approval -> output
    const wfCreate = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: cookieHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'Vendor Payout Verification',
        category: 'operations',
        status: 'active',
        triggerType: 'manual',
        steps: [
          {
            id: 'step_trigger',
            type: 'trigger',
            title: 'Manual Trigger',
            config: { triggerEventName: 'payout.requested' },
          },
          {
            id: 'step_approval',
            type: 'human_approval',
            title: 'Approve External Payout',
            config: {
              approvalTitle: 'Approve Vendor Wire',
              approvalSummary: 'Review and approve outgoing vendor payout before completion.',
              riskLevel: 'high',
              requiredReviewerRole: 'admin',
            },
          },
          {
            id: 'step_output',
            type: 'output',
            title: 'Completion Output',
            config: { outputTemplate: 'Approved payout logged.' },
          },
        ],
        edges: [
          {
            id: 'edge_1',
            sourceStepId: 'step_trigger',
            targetStepId: 'step_approval',
            label: 'Proceed',
            isDefault: true,
            matchMode: 'all',
            rules: [],
          },
          {
            id: 'edge_2',
            sourceStepId: 'step_approval',
            targetStepId: 'step_output',
            label: 'Approved',
            isDefault: true,
            matchMode: 'all',
            rules: [],
          },
        ],
      }),
    });
    assert.equal(wfCreate.status, 201);
    const createdWf = (await wfCreate.json()) as {
      workflow: { id: string };
    };

    // Execute workflow -> pauses at awaiting_approval (never bypasses human approval)
    const runRes = await fetch(
      `${baseUrl}/api/v1/workflows/${createdWf.workflow.id}/trigger`,
      {
        method: 'POST',
        headers: cookieHeaders(ownerCookie),
        body: JSON.stringify({ organizationId: acmeOrgId, executionMode: 'sync' }),
      }
    );
    assert.equal(runRes.status, 201);
    const runBody = (await runRes.json()) as {
      run: { status: string; pendingApprovalId?: string | null };
    };
    assert.equal(runBody.run.status, 'awaiting_approval');
    assert.ok(runBody.run.pendingApprovalId);

    // Rival org cannot inspect Acme workflow or approval
    const crossTenantWf = await fetch(
      `${baseUrl}/api/v1/workflows/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: rivalCookie } }
    );
    assert.equal(crossTenantWf.status, 403);
    const crossTenantWfDetail = await fetch(
      `${baseUrl}/api/v1/workflows/${createdWf.workflow.id}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: rivalCookie } }
    );
    assert.equal(crossTenantWfDetail.status, 403);
    assert.ok(rivalOrgId !== acmeOrgId);

    // Flush server response finish callbacks on keep-alive connections
    await new Promise((resolve) => setTimeout(resolve, 40));

    const metricsRes = await fetch(
      `${baseUrl}/api/v1/system/metrics?organizationId=${acmeOrgId}`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(metricsRes.status, 200);
    const metricsJson = (await metricsRes.json()) as {
      monitoring: { http: { totalRequests: number; status5xx: number } };
    };
    assert.ok(
      metricsJson.monitoring.http.totalRequests >= 3,
      `Expected >= 3 recorded requests, got ${metricsJson.monitoring.http.totalRequests}`
    );
    assert.equal(metricsJson.monitoring.http.status5xx, 0);
  });
});
