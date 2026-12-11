import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import type { AgentModelClient } from '../lib/agents/types.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { setOrchestratorModelClientForTesting } from '../lib/orchestrator/planner.ts';
import type { OrchestratorModelClient } from '../lib/orchestrator/types.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { setAgentModelClientForTesting } from '../services/agentExecutor.ts';
import { agentStore } from '../services/agentStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';

describe('Step 06 — Specialist Agents Framework', () => {
  let server: http.Server;
  let baseUrl: string;
  let aliceCookie: string;
  let bobMemberCookie: string;
  let charlieSpecialistCookie: string;
  let outsiderCookie: string;
  let unverifiedCookie: string;
  let acmeOrgId: string;
  let otherOrgId: string;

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
    setAgentModelClientForTesting(null);
    setOrchestratorModelClientForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setAgentModelClientForTesting(null);
    setOrchestratorModelClientForTesting(null);
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    agentStore.clearAllForTesting();

    const sAlice = sessionStore.createSession({
      userId: 'user_alice',
      email: 'alice@acme.test',
      emailVerified: true,
      displayName: 'Alice Admin',
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    aliceCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sAlice.rawToken)}`;

    const sBob = sessionStore.createSession({
      userId: 'user_bob',
      email: 'bob@acme.test',
      emailVerified: true,
      displayName: 'Bob Member',
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    bobMemberCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sBob.rawToken)}`;

    const sCharlie = sessionStore.createSession({
      userId: 'user_charlie',
      email: 'charlie@acme.test',
      emailVerified: true,
      displayName: 'Charlie Specialist',
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    charlieSpecialistCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sCharlie.rawToken)}`;

    const sOutsider = sessionStore.createSession({
      userId: 'user_outsider',
      email: 'outsider@rival.test',
      emailVerified: true,
      displayName: 'Olivia Outsider',
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    outsiderCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sOutsider.rawToken)}`;

    const sUnverified = sessionStore.createSession({
      userId: 'user_unverified',
      email: 'pending@acme.test',
      emailVerified: false,
      displayName: 'Pending',
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    unverifiedCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sUnverified.rawToken)}`;

    const acmeBundle = organizationStore.createOrganization('user_alice', {
      name: 'Acme Logistics',
      industry: 'Supply Chain',
      companySize: '51-200',
    });
    acmeOrgId = acmeBundle.organization.id;

    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_bob',
      role: 'member',
      status: 'active',
    });
    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_charlie',
      role: 'specialist',
      status: 'active',
    });

    const otherBundle = organizationStore.createOrganization('user_outsider', {
      name: 'Rival Corp',
      industry: 'Finance',
      companySize: '11-50',
    });
    otherOrgId = otherBundle.organization.id;
  });

  it('enforces authentication, verified email, and cross-organization isolation across all agent endpoints', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/agents`);
    assert.equal(unauth.status, 401);

    const unverified = await fetch(`${baseUrl}/api/v1/agents`, {
      headers: { Cookie: unverifiedCookie },
    });
    assert.equal(unverified.status, 403);

    // Valid directory returns all 5 initial governed agents
    const dirRes = await fetch(
      `${baseUrl}/api/v1/agents?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(dirRes.status, 200);
    const dir = await dirRes.json();
    assert.equal(dir.agents.length, 5);
    assert.deepEqual(
      dir.agents.map((a: { definition: { id: string } }) => a.definition.id),
      [
        'document-analysis',
        'business-research',
        'data-extraction',
        'compliance-checking',
        'business-operations',
      ]
    );

    // Cross-organization access blocked on directory, detail, config, and executions
    const crossDir = await fetch(
      `${baseUrl}/api/v1/agents?organizationId=${otherOrgId}`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(crossDir.status, 403);

    const crossDetail = await fetch(
      `${baseUrl}/api/v1/agents/document-analysis?organizationId=${otherOrgId}`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(crossDetail.status, 403);

    const crossPatch = await fetch(
      `${baseUrl}/api/v1/agents/document-analysis/config`,
      {
        method: 'PATCH',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ organizationId: otherOrgId, status: 'paused' }),
      }
    );
    assert.equal(crossPatch.status, 403);

    const outsiderExecs = await fetch(
      `${baseUrl}/api/v1/agents/executions?organizationId=${acmeOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(outsiderExecs.status, 403);
  });

  it('enforces Admin/Specialist role gating on config updates, tool ceilings, and immutable instruction versioning/rollback', async () => {
    // Plain member cannot alter agent config or publish instruction versions
    const memberPatch = await fetch(
      `${baseUrl}/api/v1/agents/data-extraction/config`,
      {
        method: 'PATCH',
        headers: {
          Cookie: bobMemberCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          confidenceThreshold: 80,
        }),
      }
    );
    assert.equal(memberPatch.status, 403);

    const memberVersion = await fetch(
      `${baseUrl}/api/v1/agents/data-extraction/versions`,
      {
        method: 'POST',
        headers: {
          Cookie: bobMemberCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          systemInstruction: 'Member attempt to override specialist prompt.',
        }),
      }
    );
    assert.equal(memberVersion.status, 403);

    // Admin cannot grant a tool outside the agent's registry maxAllowedTools ceiling
    const escalateToolRes = await fetch(
      `${baseUrl}/api/v1/agents/document-analysis/config`,
      {
        method: 'PATCH',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          allowedTools: ['workspace:read_context', 'integration:gmail:send_email'],
        }),
      }
    );
    assert.equal(escalateToolRes.status, 403);

    // Organization Specialist CAN publish v2 instruction, inspect versions, and rollback to v1
    const v2Res = await fetch(
      `${baseUrl}/api/v1/agents/data-extraction/versions`,
      {
        method: 'POST',
        headers: {
          Cookie: charlieSpecialistCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          systemInstruction:
            'Extract ISO-8601 dates and currency codes strictly from verified inputs only.',
          changeNote: 'Require ISO dates and currency codes',
        }),
      }
    );
    assert.equal(v2Res.status, 201);
    const v2Data = await v2Res.json();
    assert.equal(v2Data.version.versionNumber, 2);
    assert.equal(v2Data.config.activeVersionNumber, 2);
    assert.equal(v2Data.versions.length, 2);

    const v1 = v2Data.versions.find(
      (v: { versionNumber: number }) => v.versionNumber === 1
    );
    assert.ok(v1);

    const rollbackRes = await fetch(
      `${baseUrl}/api/v1/agents/data-extraction/versions/${v1.id}/activate`,
      {
        method: 'POST',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ organizationId: acmeOrgId }),
      }
    );
    assert.equal(rollbackRes.status, 200);
    const rollbackData = await rollbackRes.json();
    assert.equal(rollbackData.config.activeVersionNumber, 1);
    assert.equal(rollbackData.config.activeVersionId, v1.id);
  });

  it('validates structured outputs, enforces paused-agent & disabled-tool blocks, records usage, and triggers human approval gates', async () => {
    // 1. Paused agent blocks execution with 409 and logs failed run
    const pauseRes = await fetch(
      `${baseUrl}/api/v1/agents/business-research/config`,
      {
        method: 'PATCH',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          status: 'paused',
        }),
      }
    );
    assert.equal(pauseRes.status, 200);

    const pausedRun = await fetch(
      `${baseUrl}/api/v1/agents/business-research/execute`,
      {
        method: 'POST',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          prompt: 'Compare 3PL fulfillment vendors.',
        }),
      }
    );
    assert.equal(pausedRun.status, 409);

    const failedExecsRes = await fetch(
      `${baseUrl}/api/v1/agents/executions?organizationId=${acmeOrgId}&agentId=business-research`,
      { headers: { Cookie: aliceCookie } }
    );
    const failedExecs = await failedExecsRes.json();
    assert.equal(failedExecs.executions.length, 1);
    assert.equal(failedExecs.executions[0].status, 'failed');

    // 2. Rejects malformed structured model output (502)
    const malformedClient: AgentModelClient = {
      id: 'mock-bad-agent',
      model: 'mock-1',
      isConfigured: () => true,
      async executeAgent() {
        return {
          structuredOutput: { wrongField: 'missing required fields' },
          usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
          latencyMs: 5,
        };
      },
    };
    setAgentModelClientForTesting(malformedClient);

    const malformedRun = await fetch(
      `${baseUrl}/api/v1/agents/document-analysis/execute`,
      {
        method: 'POST',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          prompt: 'Analyze vendor SLA.',
        }),
      }
    );
    assert.equal(malformedRun.status, 502);

    // 3. Disabled org tool in config is blocked cleanly (403)
    await fetch(`${baseUrl}/api/v1/agents/document-analysis/config`, {
      method: 'PATCH',
      headers: {
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        allowedTools: ['workspace:read_context'],
      }),
    });

    const disabledToolRun = await fetch(
      `${baseUrl}/api/v1/agents/document-analysis/execute`,
      {
        method: 'POST',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          prompt: 'List Drive files.',
          requestedTools: ['integration:google-drive:list_files'],
        }),
      }
    );
    assert.equal(disabledToolRun.status, 403);

    // 4. Valid Compliance Checking Agent run with high risk triggers awaiting_approval & tracks usage
    setAgentModelClientForTesting({
      id: 'mock-compliance',
      model: 'mock-compliance-1',
      isConfigured: () => true,
      async executeAgent(req) {
        assert.ok(req.organizationContext?.name === 'Acme Logistics');
        return {
          structuredOutput: {
            summary: 'Bulk export contains EU customer PII and lacks DPA verification.',
            riskLevel: 'high',
            checks: [
              {
                rule: 'GDPR data export DPA check',
                status: 'fail',
                detail: 'No verified vendor DPA attached.',
              },
            ],
            violationsOrGaps: ['Unverified vendor DPA'],
            recommendedMitigations: ['Require Security & Legal Admin sign-off'],
            confidenceScore: 93,
            requiresHumanApproval: false,
            approvalReason: '',
          },
          usage: { promptTokens: 45, completionTokens: 65, totalTokens: 110 },
          latencyMs: 18,
        };
      },
    });

    const complianceRun = await fetch(
      `${baseUrl}/api/v1/agents/compliance-checking/execute`,
      {
        method: 'POST',
        headers: {
          Cookie: bobMemberCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          prompt: 'Approve exporting customer contact list to new fulfillment vendor.',
          requestedTools: ['workspace:read_context'],
        }),
      }
    );
    assert.equal(complianceRun.status, 200);
    const { execution } = await complianceRun.json();
    assert.equal(execution.status, 'awaiting_approval');
    assert.equal(execution.requiresHumanApproval, true);
    assert.equal(execution.totalTokens, 110);
    assert.deepEqual(execution.toolsUsed, ['workspace:read_context']);

    // Usage recorded in Bob's AI usage summary and Alice's Admin agent metrics view
    const usageRes = await fetch(
      `${baseUrl}/api/v1/ai/usage?organizationId=${acmeOrgId}`,
      { headers: { Cookie: bobMemberCookie } }
    );
    const usageBody = await usageRes.json();
    assert.ok(usageBody.usage.totalTokens >= 110);

    const detailMetricsRes = await fetch(
      `${baseUrl}/api/v1/agents/compliance-checking?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceCookie } }
    );
    const detailMetrics = await detailMetricsRes.json();
    assert.ok(detailMetrics.agent.metrics.totalTokens >= 110);
  });

  it('integrates cleanly with central AI Orchestrator via specialist:invoke_agent and propagates human escalation', async () => {
    setAgentModelClientForTesting({
      id: 'mock-ops-agent',
      model: 'mock-1',
      isConfigured: () => true,
      async executeAgent(req) {
        assert.equal(req.definition.id, 'business-operations');
        return {
          structuredOutput: {
            summary: 'Prepared outbound partner email draft for human sign-off; email NOT sent yet.',
            operationalDomain: 'Supplier Communications',
            actionPlan: [
              {
                step: 'Review draft message before sending via Gmail',
                ownerRole: 'Operations Admin',
                requiresApproval: true,
              },
            ],
            dependencies: ['Gmail approval'],
            draftArtifacts: ['Subject: Q4 Carrier Schedule Update\nBody: Please confirm dock slots.'],
            confidenceScore: 91,
            requiresHumanApproval: true,
            approvalReason: 'Outbound supplier communication requires human approval.',
          },
          usage: { promptTokens: 30, completionTokens: 50, totalTokens: 80 },
          latencyMs: 14,
        };
      },
    });

    const orchClient: OrchestratorModelClient = {
      id: 'mock-orch',
      model: 'mock-orch-1',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: {
            taskTitle: 'Draft Q4 carrier update',
            taskUnderstanding: 'Use Business Operations Agent to draft supplier update.',
            intentCategory: 'communication_draft',
            intentSummary: 'Draft outbound communication requiring approval.',
            selectedAgentId: 'business-operations',
            routingRationale: 'Business Operations Agent owns supplier communications drafts.',
            confidenceScore: 92,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: false,
            escalationReason: '',
            sensitiveActionDetected: false,
            steps: [
              {
                title: 'Invoke Business Operations Agent',
                description: 'Generate governed operational draft without sending.',
                targetAgentId: 'business-operations',
                toolId: 'specialist:invoke_agent',
                toolInput: {
                  priority: 'Normal',
                },
              },
            ],
          },
          usage: { promptTokens: 15, completionTokens: 20, totalTokens: 35 },
          latencyMs: 5,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(input, onDelta) {
        const msg = `Draft ready for review (${input.task.completedSteps}/${input.task.totalSteps} steps).`;
        onDelta(msg);
        return {
          summary: msg,
          usage: { promptTokens: 10, completionTokens: 12, totalTokens: 22 },
          latencyMs: 4,
        };
      },
    };
    setOrchestratorModelClientForTesting(orchClient);

    const runRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: bobMemberCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        prompt: 'Draft an update email to our freight carrier for Q4.',
      }),
    });
    assert.equal(runRes.status, 200);
    const { bundle } = await runRes.json();

    assert.equal(bundle.task.status, 'awaiting_approval');
    assert.equal(bundle.task.requiresHumanEscalation, true);
    assert.equal(bundle.task.escalationStatus, 'pending');
    assert.ok(bundle.steps[0].outputSummary.includes('Business Operations Agent'));

    // Specialist agent execution log recorded with triggerSource = 'orchestrator'
    const execsRes = await fetch(
      `${baseUrl}/api/v1/agents/executions?organizationId=${acmeOrgId}&agentId=business-operations`,
      { headers: { Cookie: aliceCookie } }
    );
    const execsBody = await execsRes.json();
    assert.equal(execsBody.executions.length, 1);
    assert.equal(execsBody.executions[0].triggerSource, 'orchestrator');
    assert.equal(execsBody.executions[0].orchestrationTaskId, bundle.task.id);
    assert.equal(execsBody.executions[0].status, 'awaiting_approval');
  });
});
