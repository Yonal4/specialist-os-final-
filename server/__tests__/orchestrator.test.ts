import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import type { AgentModelClient } from '../lib/agents/types.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { setOrchestratorModelClientForTesting } from '../lib/orchestrator/planner.ts';
import type {
  OrchestratorModelClient,
  OrchestratorPlanOutput,
} from '../lib/orchestrator/types.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { setAgentModelClientForTesting } from '../services/agentExecutor.ts';
import { agentStore } from '../services/agentStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { runOrchestrationTask } from '../services/orchestratorEngine.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';

function buildSchemaValidAgentMockClient(): AgentModelClient {
  return {
    id: 'mock-agent',
    model: 'mock-agent-1',
    isConfigured: () => true,
    async executeAgent(req) {
      const defId = req.definition.id;
      if (defId === 'compliance-checking') {
        return {
          structuredOutput: {
            summary: 'Compliance review flagged missing invoice reference; human sign-off required.',
            riskLevel: 'medium',
            checks: [
              {
                rule: 'Refund evidence check',
                status: 'warning',
                detail: 'Missing invoice identifier and amount.',
              },
            ],
            violationsOrGaps: ['Invoice ID not supplied'],
            recommendedMitigations: ['Request invoice ID before issuing refund'],
            confidenceScore: 82,
            requiresHumanApproval: true,
            approvalReason: 'Refund confirmation requires reviewer sign-off.',
          },
          usage: { promptTokens: 12, completionTokens: 18, totalTokens: 30 },
          latencyMs: 7,
        };
      }

      return {
        structuredOutput: {
          summary: 'Business Operations Agent structured vendor onboarding checklist cleanly.',
          operationalDomain: 'Vendor Onboarding',
          actionPlan: [
            {
              step: 'Verify vendor tax & bank documentation',
              ownerRole: 'Finance Admin',
              requiresApproval: false,
            },
          ],
          dependencies: ['Signed MSA'],
          draftArtifacts: [],
          confidenceScore: 89,
          requiresHumanApproval: false,
          approvalReason: '',
        },
        usage: { promptTokens: 14, completionTokens: 20, totalTokens: 34 },
        latencyMs: 9,
      };
    },
  };
}

function parseSseBody(raw: string): Array<{ event: string; data: Record<string, unknown> }> {
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const block of raw.split('\n\n')) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }
    if (dataLines.length > 0) {
      events.push({
        event: eventName,
        data: JSON.parse(dataLines.join('\n')) as Record<string, unknown>,
      });
    }
  }
  return events;
}

describe('Step 05 — Central AI Orchestrator', () => {
  let server: http.Server;
  let baseUrl: string;
  let aliceCookie: string;
  let bobMemberCookie: string;
  let charlieSpecialistCookie: string;
  let outsiderCookie: string;
  let unverifiedCookie: string;
  let acmeOrgId: string;
  let otherOrgId: string;
  let prevDhlKey: string | undefined;

  before(async () => {
    prevDhlKey = process.env.DHL_API_KEY;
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
    setOrchestratorModelClientForTesting(null);
    setAgentModelClientForTesting(null);
    if (prevDhlKey === undefined) {
      delete process.env.DHL_API_KEY;
    } else {
      process.env.DHL_API_KEY = prevDhlKey;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setOrchestratorModelClientForTesting(null);
    setAgentModelClientForTesting(null);
    delete process.env.DHL_API_KEY;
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

  it('enforces auth, email verification, and accurate foundation flags', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/orchestrator/tasks`);
    assert.equal(unauth.status, 401);

    const unverified = await fetch(`${baseUrl}/api/v1/orchestrator/tasks`, {
      headers: { Cookie: unverifiedCookie },
    });
    assert.equal(unverified.status, 403);

    const capsRes = await fetch(`${baseUrl}/api/v1/orchestrator/capabilities`, {
      headers: { Cookie: aliceCookie },
    });
    assert.equal(capsRes.status, 200);
    const caps = await capsRes.json();
    assert.equal(caps.architecture, 'hub-and-spoke');
    assert.equal(caps.agentToAgentExecutionAllowed, false);
    assert.equal(caps.specialistAgentsImplemented, true);

    const foundationRes = await fetch(`${baseUrl}/api/v1/system/foundation`);
    assert.equal(foundationRes.status, 200);
    const foundation = await foundationRes.json();
    assert.equal(foundation.modules.aiOrchestrator, 'active');
    assert.equal(foundation.modules.aiAgents, 'active');
  });

  it('enforces organization context isolation and rejects malformed model plan outputs', async () => {
    const badClient: OrchestratorModelClient = {
      id: 'mock-bad',
      model: 'mock-1',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: { invalidField: true } as unknown as OrchestratorPlanOutput,
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          latencyMs: 10,
          plannerAttempts: 1,
        };
      },
      async aggregateResult() {
        return {
          summary: 'Should not run',
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          latencyMs: 1,
        };
      },
    };
    setOrchestratorModelClientForTesting(badClient);

    const badRun = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        prompt: 'Analyze vendor contracts',
      }),
    });
    assert.equal(badRun.status, 502);

    // Cross-organization request blocked
    const crossOrgRun = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: otherOrgId,
        prompt: 'Read rival org data',
      }),
    });
    assert.equal(crossOrgRun.status, 403);
  });

  it('executes controlled tools, blocks disallowed tool permissions, and runs specialist agent handoffs cleanly', async () => {
    setAgentModelClientForTesting(buildSchemaValidAgentMockClient());
    const client: OrchestratorModelClient = {
      id: 'mock-good',
      model: 'mock-1',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: {
            taskTitle: 'Vendor onboarding plan & shipment check',
            taskUnderstanding: 'Prepare vendor onboarding steps and inspect permission boundaries.',
            intentCategory: 'operations_analysis',
            intentSummary: 'Operations planning and logistics lookup check.',
            selectedAgentId: 'operations-specialist',
            routingRationale: 'Operations Specialist owns vendor SOPs and checklists.',
            confidenceScore: 88,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: false,
            escalationReason: '',
            sensitiveActionDetected: false,
            steps: [
              {
                title: 'Load active organization context',
                description: 'Read tenant profile safely.',
                targetAgentId: 'operations-specialist',
                toolId: 'workspace:read_context',
              },
              {
                title: 'Disallowed cross-domain DHL call by Document Specialist',
                description: 'Attempt to invoke DHL under wrong target agent.',
                targetAgentId: 'document-specialist',
                toolId: 'integration:dhl:track_shipment',
                toolInput: { trackingNumber: 'DHL-123' },
              },
              {
                title: 'Attempt disconnected Drive lookup',
                description: 'Check Drive files when Drive is not connected.',
                targetAgentId: 'document-specialist',
                toolId: 'integration:google-drive:list_files',
              },
              {
                title: 'Prepare handoff brief',
                description: 'Structure checklist for Operations Specialist.',
                targetAgentId: 'operations-specialist',
                toolId: 'specialist:handoff_brief',
              },
            ],
          },
          usage: { promptTokens: 20, completionTokens: 30, totalTokens: 50 },
          latencyMs: 12,
          plannerAttempts: 2,
        };
      },
      async aggregateResult(input, onDelta) {
        const text = `Prepared task "${input.task.title}" with ${input.task.completedSteps}/${input.task.totalSteps} completed steps.`;
        onDelta(text);
        return {
          summary: text,
          usage: { promptTokens: 10, completionTokens: 15, totalTokens: 25 },
          latencyMs: 8,
        };
      },
    };
    setOrchestratorModelClientForTesting(client);

    const runRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        prompt: 'Create vendor onboarding checklist and check Drive + DHL',
      }),
    });
    assert.equal(runRes.status, 200);
    const { bundle } = await runRes.json();

    assert.equal(bundle.task.status, 'completed');
    assert.equal(bundle.task.selectedAgentId, 'operations-specialist');
    assert.equal(bundle.task.confidenceScore, 88);
    assert.equal(bundle.steps.length, 4);

    // Step 1: workspace context succeeded cleanly for Acme Logistics
    assert.equal(bundle.steps[0].status, 'completed');
    assert.ok(bundle.steps[0].outputSummary.includes('Acme Logistics'));

    // Step 2: controlled permission denied cross-agent tool use
    assert.equal(bundle.steps[1].permissionStatus, 'denied');
    assert.equal(bundle.steps[1].status, 'skipped');

    // Step 3: disconnected Drive honestly failed instead of faking data
    assert.equal(bundle.steps[2].status, 'failed');
    assert.ok(bundle.steps[2].errorMessage.includes('connected'));

    // Step 4: handoff brief delegates directly to active Specialist Agent runtime
    assert.equal(bundle.steps[3].status, 'completed');
    assert.ok(
      bundle.steps[3].outputSummary.includes('Business Operations Agent') ||
        bundle.steps[3].outputSummary.includes('vendor onboarding checklist')
    );

    // Planner retry recovery logged
    assert.ok(bundle.logs.some((l: { phase: string }) => l.phase === 'retry'));

    // Another user (Outsider & non-reviewer Member) cannot inspect Alice's task
    const outsiderGet = await fetch(
      `${baseUrl}/api/v1/orchestrator/tasks/${bundle.task.id}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(outsiderGet.status, 403);

    const memberGet = await fetch(
      `${baseUrl}/api/v1/orchestrator/tasks/${bundle.task.id}`,
      { headers: { Cookie: bobMemberCookie } }
    );
    assert.equal(memberGet.status, 403);
  });

  it('retries transient integration errors cleanly via bounded step retry policy and succeeds when upstream recovers', async () => {
    process.env.DHL_API_KEY = 'test-dhl-key';
    integrationStore.saveConnection({
      organizationId: acmeOrgId,
      providerId: 'dhl',
      userId: 'user_alice',
      accountLabel: 'DHL Express',
      externalAccountId: 'dhl-tracking-v2',
      scopes: ['tracking:read'],
      consentAccepted: true,
      credentials: { accountReference: 'DHL Express' },
      persistCredentials: true,
    });

    setOrchestratorModelClientForTesting({
      id: 'mock-dhl',
      model: 'mock-1',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: {
            taskTitle: 'Track DHL shipment',
            taskUnderstanding: 'Look up DHL tracking status for parcel.',
            intentCategory: 'integration_lookup',
            intentSummary: 'Logistics shipment tracking request.',
            selectedAgentId: 'logistics-commerce-specialist',
            routingRationale: 'Logistics Specialist handles DHL tracking.',
            confidenceScore: 95,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: false,
            escalationReason: '',
            sensitiveActionDetected: false,
            steps: [
              {
                title: 'Track shipment 777111222',
                description: 'Query DHL Tracking API.',
                targetAgentId: 'logistics-commerce-specialist',
                toolId: 'integration:dhl:track_shipment',
                toolInput: { trackingNumber: '777111222' },
              },
            ],
          },
          usage: { promptTokens: 10, completionTokens: 15, totalTokens: 25 },
          latencyMs: 5,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(input, onDelta) {
        const msg = `Shipment tracked: ${input.steps[0]?.outputSummary}`;
        onDelta(msg);
        return {
          summary: msg,
          usage: { promptTokens: 5, completionTokens: 10, totalTokens: 15 },
          latencyMs: 4,
        };
      },
    });

    let callCount = 0;
    const mockFetch = async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response('Rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          shipments: [
            {
              id: '777111222',
              service: 'express',
              status: { statusCode: 'transit', description: 'Arrived at Leipzig hub' },
              events: [],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const { bundle } = await runOrchestrationTask({
      userId: 'user_alice',
      userEmail: 'alice@acme.test',
      organizationId: acmeOrgId,
      prompt: 'Track DHL shipment 777111222',
      fetchImpl: mockFetch,
    });

    assert.equal(callCount, 2);
    assert.equal(bundle.task.status, 'completed');
    assert.equal(bundle.steps[0]?.status, 'completed');
    assert.equal(bundle.steps[0]?.attemptCount, 2);
    assert.ok(bundle.logs.some((l) => l.phase === 'retry'));
  });

  it('triggers human escalation for low confidence and sensitive writes, enforces reviewer roles, and records approval/decline decisions', async () => {
    setAgentModelClientForTesting(buildSchemaValidAgentMockClient());
    // Low confidence escalation
    setOrchestratorModelClientForTesting({
      id: 'mock-low-conf',
      model: 'mock-1',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: {
            taskTitle: 'Ambiguous refund policy question',
            taskUnderstanding: 'User asked to process an unspecified refund.',
            intentCategory: 'approval_escalation',
            intentSummary: 'Unclear financial refund request.',
            selectedAgentId: 'compliance-specialist',
            routingRationale: 'Low confidence requires compliance review.',
            confidenceScore: 42,
            uncertaintyLevel: 'high',
            uncertaintyReason: 'Missing invoice ID, refund amount, and customer.',
            requiresHumanEscalation: false,
            escalationReason: '',
            sensitiveActionDetected: false,
            steps: [
              {
                title: 'Prepare clarification & escalation brief',
                description: 'List missing refund details for specialist review.',
                targetAgentId: 'compliance-specialist',
                toolId: 'specialist:handoff_brief',
              },
            ],
          },
          usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
          latencyMs: 5,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(_input, onDelta) {
        const text = 'Escalated to human reviewer due to low confidence (42%).';
        onDelta(text);
        return {
          summary: text,
          usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
          latencyMs: 5,
        };
      },
    });

    const escRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: bobMemberCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        prompt: 'Issue that refund we talked about yesterday',
      }),
    });
    assert.equal(escRes.status, 200);
    const { bundle: escBundle } = await escRes.json();
    assert.equal(escBundle.task.requiresHumanEscalation, true);
    assert.equal(escBundle.task.escalationStatus, 'pending');
    assert.equal(escBundle.task.status, 'awaiting_approval');

    // Member cannot approve their own escalation in an organization
    const memberApprove = await fetch(
      `${baseUrl}/api/v1/orchestrator/tasks/${escBundle.task.id}/decision`,
      {
        method: 'POST',
        headers: {
          Cookie: bobMemberCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ decision: 'approve' }),
      }
    );
    assert.equal(memberApprove.status, 403);

    // Organization Specialist CAN review and approve escalation
    const specialistApprove = await fetch(
      `${baseUrl}/api/v1/orchestrator/tasks/${escBundle.task.id}/decision`,
      {
        method: 'POST',
        headers: {
          Cookie: charlieSpecialistCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          decision: 'approve',
          decisionNote: 'Verified customer invoice #INV-99.',
        }),
      }
    );
    assert.equal(specialistApprove.status, 200);
    const approvedBundle = await specialistApprove.json();
    assert.equal(approvedBundle.task.escalationStatus, 'approved');
    assert.equal(approvedBundle.task.status, 'completed');
    assert.equal(approvedBundle.task.reviewedBy, 'user_charlie');

    // Sensitive Slack write pauses awaiting_approval and queues IntegrationApprovalRecord
    process.env.SLACK_CLIENT_ID = 'slack-id';
    process.env.SLACK_CLIENT_SECRET = 'slack-secret';
    integrationStore.saveConnection({
      organizationId: acmeOrgId,
      providerId: 'slack',
      userId: 'user_alice',
      accountLabel: 'Acme Slack',
      externalAccountId: 'T123',
      scopes: ['chat:write'],
      consentAccepted: true,
      credentials: { accessToken: 'xoxb-secret-token' },
      persistCredentials: true,
    });

    setOrchestratorModelClientForTesting({
      id: 'mock-sensitive',
      model: 'mock-1',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: {
            taskTitle: 'Broadcast announcement in Slack',
            taskUnderstanding: 'Post a warehouse update to #ops-alerts.',
            intentCategory: 'communication_draft',
            intentSummary: 'Outbound Slack post requires human approval.',
            selectedAgentId: 'communications-specialist',
            routingRationale: 'Communications Specialist prepares governed posts.',
            confidenceScore: 91,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: true,
            escalationReason: 'Posting in Slack is an external team broadcast.',
            sensitiveActionDetected: true,
            steps: [
              {
                title: 'Queue Slack message for human approval',
                description: 'Prepare Slack message payload without auto-posting.',
                targetAgentId: 'communications-specialist',
                toolId: 'integration:slack:post_message',
                toolInput: {
                  channel: 'C_OPS_ALERTS',
                  text: 'Warehouse dock 2 maintenance starts at 17:00.',
                },
              },
            ],
          },
          usage: { promptTokens: 15, completionTokens: 20, totalTokens: 35 },
          latencyMs: 6,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(_input, onDelta) {
        const text = 'Slack post prepared and paused for human approval. It has NOT been posted yet.';
        onDelta(text);
        return {
          summary: text,
          usage: { promptTokens: 8, completionTokens: 10, totalTokens: 18 },
          latencyMs: 5,
        };
      },
    });

    const sensitiveRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: bobMemberCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        prompt: 'Post warehouse dock maintenance alert in Slack #ops-alerts',
      }),
    });
    assert.equal(sensitiveRes.status, 200);
    const { bundle: sensBundle } = await sensitiveRes.json();
    assert.equal(sensBundle.task.status, 'awaiting_approval');
    assert.equal(sensBundle.steps[0].permissionStatus, 'approval_required');
    assert.equal(sensBundle.steps[0].status, 'awaiting_approval');
    assert.ok(sensBundle.steps[0].approvalId);

    // Decline escalation via Admin
    const declineRes = await fetch(
      `${baseUrl}/api/v1/orchestrator/tasks/${sensBundle.task.id}/decision`,
      {
        method: 'POST',
        headers: {
          Cookie: aliceCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          decision: 'decline',
          decisionNote: 'Hold maintenance announcement until tomorrow.',
        }),
      }
    );
    assert.equal(declineRes.status, 200);
    const declinedBundle = await declineRes.json();
    assert.equal(declinedBundle.task.escalationStatus, 'declined');
    assert.equal(declinedBundle.task.status, 'failed');
    assert.equal(declinedBundle.steps[0].status, 'skipped');
  });

  it('streams SSE events into AI Workspace conversation history and enforces bounded task retries', async () => {
    const conv = conversationStore.createConversation({
      userId: 'user_alice',
      organizationId: acmeOrgId,
      title: 'Orchestrated Ops Thread',
    });

    let failMode = true;
    setOrchestratorModelClientForTesting({
      id: 'mock-retry',
      model: 'mock-1',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: {
            taskTitle: 'Check Drive inventory',
            taskUnderstanding: 'List organization Drive files.',
            intentCategory: 'document_review',
            intentSummary: 'Document inventory lookup.',
            selectedAgentId: 'document-specialist',
            routingRationale: 'Document Specialist inspects Drive files.',
            confidenceScore: 90,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: false,
            escalationReason: '',
            sensitiveActionDetected: false,
            steps: [
              {
                title: 'Inspect workspace context',
                description: 'Read org context.',
                targetAgentId: 'document-specialist',
                toolId: failMode
                  ? 'integration:google-drive:list_files'
                  : 'workspace:read_context',
              },
            ],
          },
          usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
          latencyMs: 5,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(input, onDelta) {
        const msg = `Task status is ${input.task.status}.`;
        onDelta(msg);
        return {
          summary: msg,
          usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
          latencyMs: 3,
        };
      },
    });

    const sseRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        conversationId: conv.id,
        prompt: 'Check Drive inventory for Q4.',
        stream: true,
      }),
    });
    assert.equal(sseRes.status, 200);
    const rawSse = await sseRes.text();
    const events = parseSseBody(rawSse);
    assert.ok(events.some((e) => e.event === 'user_message'));
    assert.ok(events.some((e) => e.event === 'task_update'));
    assert.ok(events.some((e) => e.event === 'step_update'));
    assert.ok(events.some((e) => e.event === 'log'));
    assert.ok(events.some((e) => e.event === 'delta'));
    const doneEvt = events.find((e) => e.event === 'done');
    assert.ok(doneEvt);

    const taskId = ((doneEvt!.data.bundle as { task: { id: string } }).task).id;

    // Conversation persisted both user & assistant messages cleanly
    const convHistory = conversationStore.getConversationWithMessages(conv.id, 'user_alice');
    assert.equal(convHistory.messages.length, 2);

    // Retry failed task (1 -> succeeds when failMode flips false, 2 -> allowed, 3 -> 409 conflict)
    failMode = false;
    const retry1 = await fetch(`${baseUrl}/api/v1/orchestrator/tasks/${taskId}/retry`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    assert.equal(retry1.status, 200);
    const retry1Bundle = await retry1.json();
    assert.equal(retry1Bundle.task.retryCount, 1);
    assert.equal(retry1Bundle.task.status, 'completed');

    const retry2 = await fetch(`${baseUrl}/api/v1/orchestrator/tasks/${taskId}/retry`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    assert.equal(retry2.status, 200);
    const retry2Bundle = await retry2.json();
    assert.equal(retry2Bundle.task.retryCount, 2);

    const retry3 = await fetch(`${baseUrl}/api/v1/orchestrator/tasks/${taskId}/retry`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    assert.equal(retry3.status, 409);
  });

  it('keeps AbortSignal active across async SSE planning and aggregation without false req close aborts', async () => {
    const conv = conversationStore.createConversation({
      userId: 'user_alice',
      organizationId: acmeOrgId,
      title: 'Async SSE Signal Test',
    });

    let planSignalAborted = false;
    let aggregateSignalAborted = false;

    setOrchestratorModelClientForTesting({
      id: 'mock-async-sse',
      model: 'mock-1',
      isConfigured: () => true,
      async planTask(_input, signal) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        planSignalAborted = Boolean(signal?.aborted);
        if (signal?.aborted) {
          throw new Error('Request aborted prematurely during planning.');
        }
        return {
          plan: {
            taskTitle: 'Async signal check',
            taskUnderstanding: 'Verify SSE stream stays open.',
            intentCategory: 'operations_analysis',
            intentSummary: 'Signal check.',
            selectedAgentId: 'business-operations',
            routingRationale: 'Operations routing.',
            confidenceScore: 95,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: false,
            escalationReason: '',
            sensitiveActionDetected: false,
            steps: [
              {
                title: 'Read workspace context',
                description: 'Inspect organization context.',
                targetAgentId: 'business-operations',
                toolId: 'workspace:read_context',
              },
            ],
          },
          usage: { promptTokens: 8, completionTokens: 10, totalTokens: 18 },
          latencyMs: 40,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(_input, onDelta, signal) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        aggregateSignalAborted = Boolean(signal?.aborted);
        if (signal?.aborted) {
          throw new Error('Request aborted prematurely during aggregation.');
        }
        const msg = 'SSE signal remained open cleanly.';
        onDelta(msg);
        return {
          summary: msg,
          usage: { promptTokens: 4, completionTokens: 6, totalTokens: 10 },
          latencyMs: 40,
        };
      },
    });

    const sseRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: {
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        conversationId: conv.id,
        prompt: 'Verify async SSE abort signal behavior.',
        stream: true,
      }),
    });

    assert.equal(sseRes.status, 200);
    const events = parseSseBody(await sseRes.text());
    assert.equal(planSignalAborted, false);
    assert.equal(aggregateSignalAborted, false);
    assert.ok(events.some((e) => e.event === 'done'));
    assert.equal(
      events.some((e) => e.event === 'error'),
      false
    );
  });
});
