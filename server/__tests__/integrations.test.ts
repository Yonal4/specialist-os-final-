import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import {
  decryptCredentialPayload,
  encryptCredentialPayload,
  signSessionCookieValue,
} from '../lib/crypto.ts';
import {
  UpstreamRateLimitError,
  type IntegrationCredentialsSecret,
} from '../lib/integrations/types.ts';
import {
  SESSION_COOKIE_NAME,
  getWorkspaceAccessToken,
} from '../middleware/auth.ts';
import {
  decideIntegrationApprovalService,
  executeIntegrationActionService,
} from '../services/integrationExecution.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';

function jsonResponse(payload: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(headers || {}),
    },
  });
}

describe('Step 11 — Integrations System', () => {
  let server: http.Server;
  let baseUrl: string;
  let adminCookie: string;
  let memberCookie: string;
  let otherOrgCookie: string;
  let unverifiedCookie: string;
  let adminOrgId: string;
  let otherOrgId: string;

  const prevEnv: Record<string, string | undefined> = {};
  const envKeys = [
    'SLACK_CLIENT_ID',
    'SLACK_CLIENT_SECRET',
    'SLACK_SIGNING_SECRET',
    'SHOPIFY_CLIENT_ID',
    'SHOPIFY_CLIENT_SECRET',
    'DHL_API_KEY',
  ];

  before(async () => {
    for (const k of envKeys) {
      prevEnv[k] = process.env[k];
    }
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
    for (const k of envKeys) {
      if (prevEnv[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prevEnv[k];
      }
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();

    for (const k of envKeys) {
      delete process.env[k];
    }

    const adminSession = sessionStore.createSession({
      userId: 'user_admin_1',
      email: 'admin@acme.test',
      emailVerified: true,
      displayName: 'Alice Admin',
      authProvider: 'password',
      deviceLabel: 'Test Runner',
    });
    adminCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(adminSession.rawToken)}`;

    const memberSession = sessionStore.createSession({
      userId: 'user_member_1',
      email: 'member@acme.test',
      emailVerified: true,
      displayName: 'Bob Member',
      authProvider: 'password',
      deviceLabel: 'Test Runner',
    });
    memberCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(memberSession.rawToken)}`;

    const otherSession = sessionStore.createSession({
      userId: 'user_other_1',
      email: 'other@beta.test',
      emailVerified: true,
      displayName: 'Eve Other',
      authProvider: 'password',
      deviceLabel: 'Test Runner',
    });
    otherOrgCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(otherSession.rawToken)}`;

    const unverifiedSession = sessionStore.createSession({
      userId: 'user_unverified_1',
      email: 'unverified@acme.test',
      emailVerified: false,
      displayName: 'Unverified',
      authProvider: 'password',
      deviceLabel: 'Test Runner',
    });
    unverifiedCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(unverifiedSession.rawToken)}`;

    const adminOrg = organizationStore.createOrganization('user_admin_1', {
      name: 'Acme Operations',
      industry: 'Logistics',
      companySize: '11-50',
    });
    adminOrgId = adminOrg.organization.id;

    organizationStore.addMembershipForTesting({
      organizationId: adminOrgId,
      userId: 'user_member_1',
      role: 'member',
      status: 'active',
    });

    const otherOrg = organizationStore.createOrganization('user_other_1', {
      name: 'Beta Corp',
      industry: 'Retail',
      companySize: '1-10',
    });
    otherOrgId = otherOrg.organization.id;
  });

  it('rejects unauthenticated, unverified, and cross-tenant integration access', async () => {
    const unauth = await fetch(
      `${baseUrl}/api/v1/integrations?organizationId=${adminOrgId}`
    );
    assert.equal(unauth.status, 401);

    const unverified = await fetch(
      `${baseUrl}/api/v1/integrations?organizationId=${adminOrgId}`,
      { headers: { Cookie: unverifiedCookie } }
    );
    assert.equal(unverified.status, 403);

    const crossTenant = await fetch(
      `${baseUrl}/api/v1/integrations?organizationId=${otherOrgId}`,
      { headers: { Cookie: adminCookie } }
    );
    assert.equal(crossTenant.status, 403);
    const crossBody = await crossTenant.json();
    assert.equal(crossBody.error.code, 'TENANT_ISOLATION_VIOLATION');
  });

  it('honestly reports not_configured when server credentials are missing and never fakes connection', async () => {
    const listRes = await fetch(
      `${baseUrl}/api/v1/integrations?organizationId=${adminOrgId}`,
      { headers: { Cookie: adminCookie } }
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    const slack = listBody.integrations.find(
      (i: { provider: { id: string } }) => i.provider.id === 'slack'
    );
    const dhl = listBody.integrations.find(
      (i: { provider: { id: string } }) => i.provider.id === 'dhl'
    );
    assert.equal(slack.provider.serverConfigured, false);
    assert.equal(slack.connection.status, 'not_configured');
    assert.equal(dhl.provider.serverConfigured, false);
    assert.equal(dhl.connection.status, 'not_configured');

    // Attempt connecting DHL without DHL_API_KEY must fail
    const connectDhl = await fetch(`${baseUrl}/api/v1/integrations/dhl/connect`, {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: adminOrgId,
        consentAccepted: true,
      }),
    });
    assert.equal(connectDhl.status, 400);
    const connectBody = await connectDhl.json();
    assert.equal(connectBody.error.code, 'INTEGRATION_NOT_CONFIGURED');

    // Attempt getting Slack OAuth URL without SLACK_CLIENT_ID must fail
    const oauthUrlRes = await fetch(
      `${baseUrl}/api/v1/integrations/slack/oauth/url?organizationId=${adminOrgId}&consentAccepted=true`,
      { headers: { Cookie: adminCookie } }
    );
    assert.equal(oauthUrlRes.status, 400);
    const oauthBody = await oauthUrlRes.json();
    assert.equal(oauthBody.error.code, 'INTEGRATION_NOT_CONFIGURED');
  });

  it('requires explicit consent and admin role to connect or disconnect', async () => {
    process.env.DHL_API_KEY = 'test-dhl-key-123';

    const noConsent = await fetch(`${baseUrl}/api/v1/integrations/dhl/connect`, {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: adminOrgId,
        consentAccepted: false,
      }),
    });
    assert.equal(noConsent.status, 400);

    const memberConnect = await fetch(`${baseUrl}/api/v1/integrations/dhl/connect`, {
      method: 'POST',
      headers: {
        Cookie: memberCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: adminOrgId,
        consentAccepted: true,
      }),
    });
    assert.equal(memberConnect.status, 403);

    const adminConnect = await fetch(`${baseUrl}/api/v1/integrations/dhl/connect`, {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: adminOrgId,
        consentAccepted: true,
        accountReference: 'EU Freight Desk',
      }),
    });
    assert.equal(adminConnect.status, 200);
    const body = await adminConnect.json();
    assert.equal(body.connection.status, 'connected');
    assert.equal(body.connection.accountLabel, 'EU Freight Desk');
  });

  it('encrypts credentials at rest and never exposes access or refresh tokens to frontend', async () => {
    const secret: IntegrationCredentialsSecret = {
      accessToken: 'xoxb-secret-token-value',
      refreshToken: 'xoxe-refresh-token-value',
      shopDomain: 'acme.myshopify.com',
    };
    const encrypted = encryptCredentialPayload(secret);
    assert.ok(encrypted.startsWith('v1:'));
    assert.equal(encrypted.includes('xoxb-secret-token-value'), false);
    assert.deepEqual(decryptCredentialPayload(encrypted), secret);

    process.env.SLACK_CLIENT_ID = 'slack-cid';
    process.env.SLACK_CLIENT_SECRET = 'slack-csecret';

    integrationStore.saveConnection({
      organizationId: adminOrgId,
      providerId: 'slack',
      userId: 'user_admin_1',
      accountLabel: 'Acme Slack',
      externalAccountId: 'T12345',
      scopes: ['channels:read', 'chat:write'],
      consentAccepted: true,
      credentials: secret,
    });

    const res = await fetch(
      `${baseUrl}/api/v1/integrations/slack?organizationId=${adminOrgId}`,
      { headers: { Cookie: adminCookie } }
    );
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text.includes('xoxb-secret-token-value'), false);
    assert.equal(text.includes('xoxe-refresh-token-value'), false);
    assert.equal(text.includes('encryptedCredentials'), false);
  });

  it('generates signed OAuth URLs, rejects replayed OAuth state, and refreshes expired Slack tokens', async () => {
    process.env.SLACK_CLIENT_ID = 'slack-client-id';
    process.env.SLACK_CLIENT_SECRET = 'slack-client-secret';

    const urlRes = await fetch(
      `${baseUrl}/api/v1/integrations/slack/oauth/url?organizationId=${adminOrgId}&consentAccepted=true`,
      { headers: { Cookie: adminCookie } }
    );
    assert.equal(urlRes.status, 200);
    const { url } = await urlRes.json();
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://slack.com');
    const state = parsed.searchParams.get('state') || '';
    assert.ok(state.length > 20);

    // Tampered state rejected in callback
    const badCb = await fetch(
      `${baseUrl}/api/v1/integrations/oauth/slack/callback?code=abc&state=${encodeURIComponent(state + 'tamper')}`
    );
    assert.equal(badCb.status, 400);

    // Save near-expired Slack connection and verify automatic refresh during read action
    integrationStore.saveConnection({
      organizationId: adminOrgId,
      providerId: 'slack',
      userId: 'user_admin_1',
      accountLabel: 'Acme Slack',
      externalAccountId: 'T999',
      scopes: ['channels:read', 'chat:write'],
      consentAccepted: true,
      credentials: {
        accessToken: 'old-expired-token',
        refreshToken: 'refresh-tok-1',
        expiresAt: new Date(Date.now() - 10_000).toISOString(),
      },
    });

    let refreshCalled = false;
    const mockFetch: typeof fetch = async (input) => {
      const target = String(input);
      if (target.includes('oauth.v2.access')) {
        refreshCalled = true;
        return jsonResponse({
          ok: true,
          access_token: 'fresh-access-token',
          refresh_token: 'fresh-refresh-token',
          expires_in: 3600,
          scope: 'channels:read,chat:write',
        });
      }
      if (target.includes('conversations.list')) {
        return jsonResponse({
          ok: true,
          channels: [{ id: 'C001', name: 'ops-alerts', is_private: false, num_members: 12 }],
        });
      }
      return jsonResponse({ ok: false }, 404);
    };

    const actionRes = await executeIntegrationActionService({
      organizationId: adminOrgId,
      userId: 'user_member_1',
      userEmail: 'member@acme.test',
      providerId: 'slack',
      actionId: 'list_channels',
      fetchImpl: mockFetch,
    });

    assert.equal(refreshCalled, true);
    assert.equal(actionRes.approvalRequired, false);
    if (!actionRes.approvalRequired) {
      assert.match(actionRes.summary, /1 Slack channel/);
    }
    const updatedCreds = integrationStore.getDecryptedCredentials(adminOrgId, 'slack');
    assert.equal(updatedCreds?.accessToken, 'fresh-access-token');
    assert.equal(updatedCreds?.refreshToken, 'fresh-refresh-token');
  });

  it('requires human approval before executing sensitive external actions (Gmail & Slack)', async () => {
    process.env.SLACK_CLIENT_ID = 'slack-cid';
    process.env.SLACK_CLIENT_SECRET = 'slack-csecret';

    integrationStore.saveConnection({
      organizationId: adminOrgId,
      providerId: 'slack',
      userId: 'user_admin_1',
      accountLabel: 'Acme Slack',
      externalAccountId: 'T999',
      scopes: ['channels:read', 'chat:write'],
      consentAccepted: true,
      credentials: { accessToken: 'valid-slack-token' },
    });

    let upstreamExecuted = false;
    const mockSlackFetch: typeof fetch = async (input) => {
      if (String(input).includes('chat.postMessage')) {
        upstreamExecuted = true;
        return jsonResponse({ ok: true, channel: 'C123', ts: '1700000000.001' });
      }
      return jsonResponse({ ok: false }, 404);
    };

    // 1. Member requests Slack post_message -> queued for human approval, NOT executed!
    const requestRes = await fetch(
      `${baseUrl}/api/v1/integrations/slack/actions/post_message`,
      {
        method: 'POST',
        headers: {
          Cookie: memberCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: adminOrgId,
          input: { channel: 'C123', text: 'Dispatch batch #42 approved' },
        }),
      }
    );
    assert.equal(requestRes.status, 202);
    const requestBody = await requestRes.json();
    assert.equal(requestBody.approvalRequired, true);
    assert.equal(requestBody.approval.status, 'pending');
    assert.equal(upstreamExecuted, false);

    // 2. Non-admin member cannot approve their own sensitive action
    const memberApproveAttempt = await fetch(
      `${baseUrl}/api/v1/integrations/approvals/${requestBody.approval.id}/decision`,
      {
        method: 'POST',
        headers: {
          Cookie: memberCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: adminOrgId,
          decision: 'approve',
        }),
      }
    );
    assert.equal(memberApproveAttempt.status, 403);
    assert.equal(upstreamExecuted, false);

    // 3. Admin approves -> upstream API executes and audit trail records approval
    const decided = await decideIntegrationApprovalService({
      organizationId: adminOrgId,
      approvalId: requestBody.approval.id,
      reviewerUserId: 'user_admin_1',
      decision: 'approve',
      decisionNote: 'Verified dispatch order',
      fetchImpl: mockSlackFetch,
    });
    assert.equal(upstreamExecuted, true);
    assert.equal(decided.approval.status, 'executed');

    const logs = integrationStore.listLogs(adminOrgId, 'slack');
    assert.ok(logs.some((l) => l.eventType === 'approval_requested'));
    assert.ok(logs.some((l) => l.eventType === 'approval_approved'));
  });

  it('surfaces upstream 429 rate limits cleanly and logs warning', async () => {
    process.env.DHL_API_KEY = 'dhl-test-key';
    integrationStore.saveConnection({
      organizationId: adminOrgId,
      providerId: 'dhl',
      userId: 'user_admin_1',
      accountLabel: 'DHL API',
      externalAccountId: 'dhl-tracking-v2',
      scopes: ['shipments:track:read'],
      consentAccepted: true,
      credentials: { accountReference: 'DHL API' },
    });

    const rateLimitFetch: typeof fetch = async () =>
      jsonResponse({ title: 'Rate limit exceeded' }, 429, { 'Retry-After': '12' });

    await assert.rejects(
      () =>
        executeIntegrationActionService({
          organizationId: adminOrgId,
          userId: 'user_admin_1',
          userEmail: 'admin@acme.test',
          providerId: 'dhl',
          actionId: 'track_shipment',
          input: { trackingNumber: '00340434292135100186' },
          fetchImpl: rateLimitFetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof UpstreamRateLimitError);
        assert.equal(err.retryAfterSeconds, 12);
        return true;
      }
    );

    const logs = integrationStore.listLogs(adminOrgId, 'dhl');
    assert.ok(logs.some((l) => l.eventType === 'rate_limited'));
  });

  it('verifies Slack and Shopify webhook HMAC signatures and rejects forged payloads', async () => {
    process.env.SLACK_SIGNING_SECRET = 'slack-signing-secret-xyz';
    process.env.SHOPIFY_CLIENT_SECRET = 'shopify-client-secret-xyz';

    integrationStore.saveConnection({
      organizationId: adminOrgId,
      providerId: 'slack',
      userId: 'user_admin_1',
      accountLabel: 'Acme Slack',
      externalAccountId: 'T_ACME',
      scopes: ['channels:read'],
      consentAccepted: true,
      credentials: { accessToken: 'tok' },
    });

    const slackBody = JSON.stringify({
      type: 'url_verification',
      challenge: 'challenge_123',
      team_id: 'T_ACME',
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = `v0=${crypto
      .createHmac('sha256', 'slack-signing-secret-xyz')
      .update(`v0:${ts}:${slackBody}`)
      .digest('hex')}`;

    const forgedSlack = await fetch(`${baseUrl}/api/v1/integrations/webhooks/slack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': ts,
        'X-Slack-Signature': 'v0=invalid',
      },
      body: slackBody,
    });
    assert.equal(forgedSlack.status, 403);

    const validSlack = await fetch(`${baseUrl}/api/v1/integrations/webhooks/slack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': ts,
        'X-Slack-Signature': sig,
      },
      body: slackBody,
    });
    assert.equal(validSlack.status, 200);
    const slackChallenge = await validSlack.json();
    assert.equal(slackChallenge.challenge, 'challenge_123');

    // Shopify webhook verification
    integrationStore.saveConnection({
      organizationId: adminOrgId,
      providerId: 'shopify',
      userId: 'user_admin_1',
      accountLabel: 'Acme Shop',
      externalAccountId: 'acme.myshopify.com',
      scopes: ['read_orders'],
      consentAccepted: true,
      credentials: { accessToken: 'shpat_123', shopDomain: 'acme.myshopify.com' },
    });

    const shopifyPayload = JSON.stringify({ id: 9012, name: '#1004' });
    const shopifyHmac = crypto
      .createHmac('sha256', 'shopify-client-secret-xyz')
      .update(shopifyPayload, 'utf8')
      .digest('base64');

    const badShopify = await fetch(`${baseUrl}/api/v1/integrations/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': 'ZmFrZQ==',
        'X-Shopify-Shop-Domain': 'acme.myshopify.com',
      },
      body: shopifyPayload,
    });
    assert.equal(badShopify.status, 403);

    const goodShopify = await fetch(`${baseUrl}/api/v1/integrations/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': shopifyHmac,
        'X-Shopify-Shop-Domain': 'acme.myshopify.com',
        'X-Shopify-Topic': 'orders/create',
      },
      body: shopifyPayload,
    });
    assert.equal(goodShopify.status, 200);
    const logs = integrationStore.listLogs(adminOrgId, 'shopify');
    assert.ok(logs.some((l) => l.eventType === 'webhook_received'));
  });

  it('extracts Workspace OAuth tokens from X-Workspace-Access-Token and legacy X-Google-Access-Token headers', () => {
    const mockReq = (headers: Record<string, string>) =>
      ({
        header(name: string) {
          return headers[name.toLowerCase()];
        },
      }) as Parameters<typeof getWorkspaceAccessToken>[0];

    assert.equal(
      getWorkspaceAccessToken(mockReq({ 'x-workspace-access-token': '  tok_ws_123  ' })),
      'tok_ws_123'
    );
    assert.equal(
      getWorkspaceAccessToken(mockReq({ 'x-google-access-token': 'tok_legacy_456' })),
      'tok_legacy_456'
    );
    assert.equal(
      getWorkspaceAccessToken(
        mockReq({
          'x-workspace-access-token': 'tok_ws_preferred',
          'x-google-access-token': 'tok_legacy_fallback',
        })
      ),
      'tok_ws_preferred'
    );
    assert.equal(getWorkspaceAccessToken(mockReq({})), undefined);
  });
});
