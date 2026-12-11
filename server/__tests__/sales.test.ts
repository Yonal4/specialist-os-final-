import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { agentStore } from '../services/agentStore.ts';
import { analyticsStore } from '../services/analyticsStore.ts';
import { approvalStore } from '../services/approvalStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { documentStore } from '../services/documentStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { knowledgeStore } from '../services/knowledgeStore.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { salesStore } from '../services/salesStore.ts';
import { sessionStore } from '../services/sessionStore.ts';
import { teamStore } from '../services/teamStore.ts';
import { workflowStore } from '../services/workflowStore.ts';

function getHeaders(cookie: string): Record<string, string> {
  return { Cookie: cookie };
}

describe('Stage 01 — Sales & Customers Module Foundation', () => {
  let server: http.Server;
  let baseUrl: string;

  let ownerCookie: string;
  let managerCookie: string;
  let employeeCookie: string;
  let unverifiedCookie: string;
  let rivalCookie: string;

  let acmeOrgId: string;
  let rivalOrgId: string;

  before(async () => {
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
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    salesStore.clearAllForTesting();
    analyticsStore.clearAllForTesting();
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    teamStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    agentStore.clearAllForTesting();
    knowledgeStore.clearAllForTesting();
    documentStore.clearAllForTesting();
    approvalStore.clearAllForTesting();
    workflowStore.clearAllForTesting();

    const sOwner = sessionStore.createSession({
      userId: 'user_owner',
      email: 'owner@acme.test',
      displayName: 'Olivia Owner',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    ownerCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sOwner.rawToken)}`;

    const sManager = sessionStore.createSession({
      userId: 'user_manager',
      email: 'mgr@acme.test',
      displayName: 'Marcus Manager',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    managerCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sManager.rawToken)}`;

    const sEmp = sessionStore.createSession({
      userId: 'user_emp',
      email: 'maya@acme.test',
      displayName: 'Maya Rep',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    employeeCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sEmp.rawToken)}`;

    const sUnverified = sessionStore.createSession({
      userId: 'user_unverified',
      email: 'pending@acme.test',
      displayName: 'Pending User',
      emailVerified: false,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    unverifiedCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sUnverified.rawToken)}`;

    const sRival = sessionStore.createSession({
      userId: 'user_rival',
      email: 'ceo@rival.test',
      displayName: 'Rival Owner',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    rivalCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sRival.rawToken)}`;

    const acme = organizationStore.createOrganization('user_owner', {
      name: 'Acme Operations',
      industry: 'Technology & SaaS',
      companySize: '51-200',
    });
    acmeOrgId = acme.organization.id;

    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_manager',
      role: 'manager',
    });
    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_emp',
      role: 'employee',
    });
    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_unverified',
      role: 'employee',
    });

    const rival = organizationStore.createOrganization('user_rival', {
      name: 'Rival Corp',
      industry: 'Retail',
      companySize: '11-50',
    });
    rivalOrgId = rival.organization.id;
  });

  it('rejects unauthenticated and unverified callers on /api/v1/sales/*', async () => {
    const unauth = await fetch(
      `${baseUrl}/api/v1/sales/overview?organizationId=${acmeOrgId}`
    );
    assert.equal(unauth.status, 401);

    const unverified = await fetch(
      `${baseUrl}/api/v1/sales/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(unverifiedCookie) }
    );
    assert.equal(unverified.status, 403);
  });

  it('enforces strict multi-tenant organization isolation across all sales routes', async () => {
    const routes = [
      'architecture',
      'overview',
      'customers',
      'leads',
      'pipeline',
      'messages',
      'follow-ups',
      'reports',
    ];

    for (const route of routes) {
      const res = await fetch(
        `${baseUrl}/api/v1/sales/${route}?organizationId=${acmeOrgId}`,
        { headers: getHeaders(rivalCookie) }
      );
      assert.equal(
        res.status,
        403,
        `Expected 403 cross-tenant isolation on /api/v1/sales/${route}`
      );
    }

    const ownRivalRes = await fetch(
      `${baseUrl}/api/v1/sales/overview?organizationId=${rivalOrgId}`,
      { headers: getHeaders(rivalCookie) }
    );
    assert.equal(ownRivalRes.status, 200);
  });

  it('enforces RBAC role permissions for employee vs manager/owner on sales:reports', async () => {
    const empOverview = await fetch(
      `${baseUrl}/api/v1/sales/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(employeeCookie) }
    );
    assert.equal(empOverview.status, 200);

    const empReports = await fetch(
      `${baseUrl}/api/v1/sales/reports?organizationId=${acmeOrgId}`,
      { headers: getHeaders(employeeCookie) }
    );
    assert.equal(empReports.status, 403);

    const mgrReports = await fetch(
      `${baseUrl}/api/v1/sales/reports?organizationId=${acmeOrgId}`,
      { headers: getHeaders(managerCookie) }
    );
    assert.equal(mgrReports.status, 200);
  });

  it('returns architecture, overview, default pipeline stages, and all 7 endpoints with real zeroed metrics', async () => {
    const archRes = await fetch(
      `${baseUrl}/api/v1/sales/architecture?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(archRes.status, 200);
    const arch = await archRes.json();
    assert.equal(arch.organizationId, acmeOrgId);
    assert.equal(arch.mainRoute, '#sales-customers');
    assert.equal(arch.tenantKey, 'organizationId');
    assert.equal(arch.sections.length, 7);
    assert.equal(arch.collections.length, 7);
    assert.ok(
      arch.platformHooks.some((h: { id: string }) => h.id === 'ai_orchestrator')
    );
    assert.ok(
      arch.platformHooks.some((h: { id: string }) => h.id === 'workflow_engine')
    );

    const ovRes = await fetch(
      `${baseUrl}/api/v1/sales/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.equal(ov.summary.totalCustomers, 0);
    assert.equal(ov.summary.totalLeads, 0);
    assert.equal(ov.summary.openPipelineValueCents, 0);
    assert.equal(ov.pipelineStages.length, 6);
    assert.equal(ov.capabilities.canDelete, true);

    const pipeRes = await fetch(
      `${baseUrl}/api/v1/sales/pipeline?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(pipeRes.status, 200);
    const pipe = await pipeRes.json();
    assert.equal(pipe.stages.length, 6);
    assert.equal(pipe.totals.openDeals, 0);

    const custRes = await fetch(
      `${baseUrl}/api/v1/sales/customers?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(custRes.status, 200);
    assert.deepEqual((await custRes.json()).customers, []);

    const leadsRes = await fetch(
      `${baseUrl}/api/v1/sales/leads?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(leadsRes.status, 200);
    assert.deepEqual((await leadsRes.json()).leads, []);

    const msgRes = await fetch(
      `${baseUrl}/api/v1/sales/messages?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(msgRes.status, 200);
    assert.deepEqual((await msgRes.json()).threads, []);

    const fuRes = await fetch(
      `${baseUrl}/api/v1/sales/follow-ups?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(fuRes.status, 200);
    assert.deepEqual((await fuRes.json()).followUps, []);

    const repRes = await fetch(
      `${baseUrl}/api/v1/sales/reports?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(repRes.status, 200);
    const rep = await repRes.json();
    assert.equal(rep.stageConversionBreakdown.length, 6);
    assert.equal(rep.followUpHealth.total, 0);
  });
});
