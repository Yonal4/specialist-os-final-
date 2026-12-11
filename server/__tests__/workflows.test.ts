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
import { approvalStore } from '../services/approvalStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { documentStore } from '../services/documentStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { knowledgeStore } from '../services/knowledgeStore.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';
import { setWorkflowExecutorHooksForTesting } from '../services/workflowEngine.ts';
import { workflowStore } from '../services/workflowStore.ts';

function jsonHeaders(cookie: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Cookie: cookie,
    'X-Requested-With': 'XMLHttpRequest',
  };
}

function createWorkflowMockAgentClient(options?: {
  failFirstComplianceCall?: boolean;
  alwaysFailAgent?: boolean;
  requiresApproval?: boolean;
  delayMs?: number;
}): AgentModelClient {
  let complianceCalls = 0;
  return {
    id: 'mock-workflow-agent',
    model: 'mock-agent-wf',
    isConfigured: () => true,
    async executeAgent(req) {
      if (options?.delayMs && options.delayMs > 0) {
        await new Promise((r) => setTimeout(r, options.delayMs));
      }
      if (options?.alwaysFailAgent) {
        throw new Error('Simulated persistent specialist agent outage.');
      }

      if (req.definition.id === 'compliance-checking') {
        complianceCalls += 1;
        if (options?.failFirstComplianceCall && complianceCalls === 1) {
          throw new Error('Transient compliance model timeout.');
        }
        return {
          structuredOutput: {
            summary: 'Compliance review evaluated indemnification and SLA clauses.',
            riskLevel: options?.requiresApproval ? 'high' : 'low',
            checks: [
              {
                rule: 'Indemnification cap check',
                status: options?.requiresApproval ? 'warning' : 'pass',
                detail: options?.requiresApproval
                  ? 'Contract exceeds automatic sign-off threshold.'
                  : 'Standard net terms verified against Knowledge Hub policy.',
              },
            ],
            violationsOrGaps: [],
            recommendedMitigations: [],
            confidenceScore: 90,
            requiresHumanApproval: Boolean(options?.requiresApproval),
            approvalReason: options?.requiresApproval
              ? 'Contract value exceeds auto-approval threshold.'
              : '',
          },
          usage: { promptTokens: 20, completionTokens: 30, totalTokens: 50 },
          latencyMs: 5,
        };
      }

      if (req.definition.id === 'business-research') {
        return {
          structuredOutput: {
            summary: 'Business Research synthesized operational benchmarks.',
            researchQuestion: 'How to consolidate vendor intake checks?',
            findings: ['Standardizing PO validation reduces cycle latency.'],
            optionsComparison: [
              {
                option: 'Automated Intake Gate',
                strengths: 'Consistent compliance coverage',
                tradeoffs: 'Requires initial template calibration',
              },
            ],
            uncertainties: [],
            recommendedActions: ['Route high-value items to Compliance Checking'],
            confidenceScore: 91,
            requiresHumanApproval: false,
            approvalReason: '',
          },
          usage: { promptTokens: 15, completionTokens: 20, totalTokens: 35 },
          latencyMs: 5,
        };
      }

      if (req.definition.id === 'data-extraction') {
        return {
          structuredOutput: {
            summary: 'Extracted PO #8841 entities cleanly.',
            entityType: 'Purchase Order',
            extractedFields: [
              { key: 'Vendor', value: 'Apex Supplies', confidence: 'high' },
              { key: 'Amount', value: '$14,200', confidence: 'high' },
            ],
            missingFields: [],
            validationWarnings: [],
            confidenceScore: 93,
            requiresHumanApproval: false,
            approvalReason: '',
          },
          usage: { promptTokens: 14, completionTokens: 18, totalTokens: 32 },
          latencyMs: 4,
        };
      }

      if (req.definition.id === 'business-operations') {
        return {
          structuredOutput: {
            summary: 'Drafted operations execution checklist.',
            operationalDomain: 'Procurement',
            actionPlan: [
              {
                step: 'Verify vendor terms and budget alignment',
                ownerRole: 'Operations Lead',
                requiresApproval: false,
              },
            ],
            dependencies: [],
            draftArtifacts: ['Operations Intake Packet'],
            confidenceScore: 92,
            requiresHumanApproval: false,
            approvalReason: '',
          },
          usage: { promptTokens: 12, completionTokens: 18, totalTokens: 30 },
          latencyMs: 4,
        };
      }

      return {
        structuredOutput: {
          summary: `Executed ${req.definition.name} successfully.`,
          documentType: 'Business Record',
          keyFindings: ['Verified input fields'],
          risksAndGaps: [],
          recommendedActions: ['Proceed to next workflow stage'],
          confidenceScore: 92,
          requiresHumanApproval: false,
          approvalReason: '',
        },
        usage: { promptTokens: 12, completionTokens: 18, totalTokens: 30 },
        latencyMs: 4,
      };
    },
  };
}

function createWorkflowMockOrchestrator(): OrchestratorModelClient {
  return {
    id: 'mock-workflow-orch',
    model: 'mock-orch-wf',
    isConfigured: () => true,
    async planTask() {
      return {
        plan: {
          taskTitle: 'Operations executive brief',
          taskUnderstanding: 'Synthesize operations steps for supplier onboarding.',
          intentCategory: 'workflow_planning',
          intentSummary: 'Build concise operational action plan.',
          selectedAgentId: 'business-operations',
          routingRationale: 'Business Operations Agent handles operational plans.',
          confidenceScore: 91,
          uncertaintyLevel: 'low',
          uncertaintyReason: '',
          requiresHumanEscalation: false,
          escalationReason: '',
          sensitiveActionDetected: false,
          steps: [
            {
              title: 'Draft operations checklist',
              description: 'Prepare actionable checklist.',
              targetAgentId: 'business-operations',
              toolId: 'specialist:invoke_agent',
            },
          ],
        },
        usage: { promptTokens: 15, completionTokens: 20, totalTokens: 35 },
        latencyMs: 5,
        plannerAttempts: 1,
      };
    },
    async aggregateResult(_input, onDelta) {
      const summary = 'Orchestrator action brief finalized.';
      onDelta(summary);
      return {
        summary,
        usage: { promptTokens: 10, completionTokens: 14, totalTokens: 24 },
        latencyMs: 3,
      };
    },
  };
}

describe('Step 10 — Real Workflow Engine', () => {
  let server: http.Server;
  let baseUrl: string;
  let aliceAdminCookie: string;
  let charlieSpecialistCookie: string;
  let bobMemberCookie: string;
  let outsiderCookie: string;
  let unverifiedCookie: string;
  let acmeOrgId: string;
  let rivalOrgId: string;

  before(async () => {
    const app = createApiApp();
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
  });

  after(async () => {
    setWorkflowExecutorHooksForTesting(null);
    setAgentModelClientForTesting(null);
    setOrchestratorModelClientForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setWorkflowExecutorHooksForTesting(null);
    setAgentModelClientForTesting(null);
    setOrchestratorModelClientForTesting(null);
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    agentStore.clearAllForTesting();
    knowledgeStore.clearAllForTesting();
    documentStore.clearAllForTesting();
    approvalStore.clearAllForTesting();
    workflowStore.clearAllForTesting();

    const sAlice = sessionStore.createSession({
      userId: 'user_alice',
      email: 'alice@acme.test',
      displayName: 'Alice Admin',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    aliceAdminCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sAlice.rawToken)}`;

    const sCharlie = sessionStore.createSession({
      userId: 'user_charlie',
      email: 'charlie@acme.test',
      displayName: 'Charlie Specialist',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    charlieSpecialistCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sCharlie.rawToken)}`;

    const sBob = sessionStore.createSession({
      userId: 'user_bob',
      email: 'bob@acme.test',
      displayName: 'Bob Member',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    bobMemberCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sBob.rawToken)}`;

    const sOutsider = sessionStore.createSession({
      userId: 'user_outsider',
      email: 'outsider@rival.test',
      displayName: 'Rival Admin',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    outsiderCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sOutsider.rawToken)}`;

    const sUnverified = sessionStore.createSession({
      userId: 'user_unverified',
      email: 'unverified@acme.test',
      displayName: 'Pending User',
      emailVerified: false,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    unverifiedCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sUnverified.rawToken)}`;

    const acme = organizationStore.createOrganization('user_alice', {
      name: 'Acme Operations',
      industry: 'Technology',
      companySize: '11-50',
    });
    acmeOrgId = acme.organization.id;
    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_charlie',
      role: 'specialist',
    });
    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_bob',
      role: 'member',
    });

    const rival = organizationStore.createOrganization('user_outsider', {
      name: 'Rival Logistics',
      industry: 'Logistics',
      companySize: '11-50',
    });
    rivalOrgId = rival.organization.id;
  });

  it('enforces authentication, email verification, RBAC, and tenant isolation', async () => {
    // Unauthenticated
    const unauth = await fetch(
      `${baseUrl}/api/v1/workflows/overview?organizationId=${acmeOrgId}`
    );
    assert.equal(unauth.status, 401);

    // Unverified email
    const unverified = await fetch(
      `${baseUrl}/api/v1/workflows/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: unverifiedCookie } }
    );
    assert.equal(unverified.status, 403);

    // Member cannot create workflows
    const memberCreate = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(bobMemberCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'compliance-intake-escalation',
        name: 'Member Attempt',
        status: 'active',
      }),
    });
    assert.equal(memberCreate.status, 403);

    // Specialist CAN create workflow
    const specCreate = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(charlieSpecialistCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'compliance-intake-escalation',
        name: 'Specialist Compliance Flow',
        status: 'active',
      }),
    });
    assert.equal(specCreate.status, 201);
    const created = await specCreate.json();
    const wfId = created.workflow.id;

    // Rival org outsider cannot view or update Acme workflow
    const outsiderGet = await fetch(
      `${baseUrl}/api/v1/workflows/${wfId}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(outsiderGet.status, 403);

    const outsiderCrossOrg = await fetch(
      `${baseUrl}/api/v1/workflows/${wfId}?organizationId=${rivalOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(outsiderCrossOrg.status, 403);

    // Specialist cannot delete workflow (admin only)
    const specDelete = await fetch(
      `${baseUrl}/api/v1/workflows/${wfId}?organizationId=${acmeOrgId}`,
      {
        method: 'DELETE',
        headers: jsonHeaders(charlieSpecialistCookie),
      }
    );
    assert.equal(specDelete.status, 403);

    // Admin can delete workflow when no active runs exist
    const adminDelete = await fetch(
      `${baseUrl}/api/v1/workflows/${wfId}?organizationId=${acmeOrgId}`,
      {
        method: 'DELETE',
        headers: jsonHeaders(aliceAdminCookie),
      }
    );
    assert.equal(adminDelete.status, 200);
  });

  it('rejects external integration tools in workflow steps', async () => {
    const res = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'Forbidden External Tool Workflow',
        status: 'active',
        steps: [
          {
            id: 'step_trigger',
            type: 'trigger',
            title: 'Trigger',
            description: '',
            position: { x: 40, y: 100 },
            config: {},
          },
          {
            id: 'step_agent',
            type: 'specialist_agent',
            title: 'Email Sender',
            description: '',
            position: { x: 320, y: 100 },
            config: {
              agentId: 'business-operations',
              promptTemplate: 'Send email',
              requestedTools: ['integration:gmail:send_email'],
            },
          },
        ],
        edges: [
          {
            id: 'edge_1',
            sourceStepId: 'step_trigger',
            targetStepId: 'step_agent',
            label: 'Next',
            isDefault: true,
            matchMode: 'all',
            rules: [],
          },
        ],
      }),
    });

    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
  });

  it('supports immutable versioning, pinned run versions, and version restore', async () => {
    setOrchestratorModelClientForTesting(createWorkflowMockOrchestrator());
    setAgentModelClientForTesting(createWorkflowMockAgentClient({ requiresApproval: false }));

    const createRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'operations-research-orchestrator',
        name: 'Versioned Operations Flow',
        status: 'active',
      }),
    });
    assert.equal(createRes.status, 201);
    const { workflow, version: v1 } = await createRes.json();
    assert.equal(v1.versionNumber, 1);

    // Run on v1 -> completes cleanly
    const runV1Res = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(bobMemberCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        input: {
          objective: 'Consolidate vendor onboarding checks',
          department: 'Procurement',
        },
        executionMode: 'sync',
      }),
    });
    assert.equal(runV1Res.status, 201);
    const runV1Body = await runV1Res.json();
    assert.equal(runV1Body.run.status, 'completed');
    assert.equal(runV1Body.run.workflowVersionId, v1.id);
    assert.equal(runV1Body.run.versionNumber, 1);

    // Update steps -> creates v2
    const modifiedSteps = v1.steps.map((s: any) =>
      s.id === 'step_output_done'
        ? { ...s, title: 'Updated Decision Brief v2' }
        : s
    );
    const updateRes = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}`, {
      method: 'PATCH',
      headers: jsonHeaders(charlieSpecialistCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        changeNote: 'Renamed output brief step',
        steps: modifiedSteps,
      }),
    });
    assert.equal(updateRes.status, 200);
    const updateBody = await updateRes.json();
    assert.equal(updateBody.createdNewVersion, true);
    assert.equal(updateBody.activeVersion.versionNumber, 2);

    // Previous run still pinned to v1
    const oldRunRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${runV1Body.run.id}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceAdminCookie } }
    );
    const oldRunBody = await oldRunRes.json();
    assert.equal(oldRunBody.run.workflowVersionId, v1.id);
    assert.equal(oldRunBody.version.versionNumber, 1);

    // Restore v1 -> creates v3
    const restoreRes = await fetch(
      `${baseUrl}/api/v1/workflows/${workflow.id}/versions/${v1.id}/restore`,
      {
        method: 'POST',
        headers: jsonHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          changeNote: 'Revert to v1 baseline',
        }),
      }
    );
    assert.equal(restoreRes.status, 200);
    const restoreBody = await restoreRes.json();
    assert.equal(restoreBody.activeVersion.versionNumber, 3);
  });

  it('enforces conditional branching, Human Approval gate, blocks bypassing approval, and resumes on approval/rejects on reject', async () => {
    setAgentModelClientForTesting(createWorkflowMockAgentClient({ requiresApproval: true }));

    // Seed an indexed Knowledge Hub source to test real Knowledge Search grounding
    const col = knowledgeStore.createCollection({
      organizationId: acmeOrgId,
      userId: 'user_alice',
      name: 'Compliance Policies',
      description: 'Vendor policy handbook',
    });
    await knowledgeStore.uploadSource({
      organizationId: acmeOrgId,
      collectionId: col.id,
      userId: 'user_alice',
      title: 'Vendor Indemnification Standard',
      description: 'Contract approval thresholds',
      tags: ['compliance'],
      fileName: 'vendor-indemnification.txt',
      mimeType: 'text/plain',
      contentBuffer: Buffer.from(
        'All vendor contracts exceeding $25,000 require formal compliance sign-off on indemnification and SLA terms.',
        'utf8'
      ),
      processImmediately: true,
    });

    const createRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'compliance-intake-escalation',
        name: 'Compliance Gate Enforcement Flow',
        status: 'active',
      }),
    });
    const { workflow } = await createRes.json();

    // Trigger high-value contract -> hits condition branch -> pauses at step_human_approval
    const triggerRes = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(charlieSpecialistCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        idempotencyKey: 'contract-northstar-48000',
        input: {
          documentTitle: 'Northstar MSA',
          vendorName: 'Northstar Logistics',
          topic: 'indemnification SLA compliance',
          contractValueUsd: 48000,
        },
        executionMode: 'sync',
      }),
    });
    assert.equal(triggerRes.status, 201);
    const runPkg = await triggerRes.json();
    assert.equal(runPkg.run.status, 'awaiting_approval');
    assert.ok(runPkg.run.pendingApprovalId);

    // Knowledge step grounded real hits
    const kbStep = runPkg.stepRuns.find((s: any) => s.stepId === 'step_kb_lookup');
    assert.equal(kbStep.status, 'completed');
    assert.ok(kbStep.outputData.hitCount >= 1);

    // Output step has NOT run yet
    assert.ok(!runPkg.stepRuns.some((s: any) => s.stepId === 'step_output_done'));

    // Cannot bypass approval gate by calling /resume directly
    const bypassRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${runPkg.run.id}/resume`,
      {
        method: 'POST',
        headers: jsonHeaders(aliceAdminCookie),
        body: JSON.stringify({ organizationId: acmeOrgId }),
      }
    );
    assert.equal(bypassRes.status, 403);

    // Admin approves in Human Approval Center -> workflow automatically resumes and completes
    const approveRes = await fetch(
      `${baseUrl}/api/v1/approvals/${runPkg.run.pendingApprovalId}/decision`,
      {
        method: 'POST',
        headers: jsonHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
          note: 'Indemnification cap verified.',
        }),
      }
    );
    assert.equal(approveRes.status, 200);
    const approveBody = await approveRes.json();
    assert.equal(approveBody.approval.status, 'executed');

    const completedRunRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${runPkg.run.id}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceAdminCookie } }
    );
    const completedRunBody = await completedRunRes.json();
    assert.equal(completedRunBody.run.status, 'completed');
    assert.ok(completedRunBody.stepRuns.some((s: any) => s.stepId === 'step_output_done'));

    // Now test REJECT path: trigger a second run and reject in Approval Center
    const run2Res = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(charlieSpecialistCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        idempotencyKey: 'contract-northstar-reject-case',
        input: {
          documentTitle: 'Unverified Addendum',
          vendorName: 'Northstar Logistics',
          topic: 'indemnification',
          contractValueUsd: 60000,
        },
        executionMode: 'sync',
      }),
    });
    const run2Pkg = await run2Res.json();
    assert.equal(run2Pkg.run.status, 'awaiting_approval');

    const rejectRes = await fetch(
      `${baseUrl}/api/v1/approvals/${run2Pkg.run.pendingApprovalId}/decision`,
      {
        method: 'POST',
        headers: jsonHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'reject',
          note: 'Missing liability schedule.',
        }),
      }
    );
    assert.equal(rejectRes.status, 200);

    const rejectedRunRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${run2Pkg.run.id}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceAdminCookie } }
    );
    const rejectedRunBody = await rejectedRunRes.json();
    assert.equal(rejectedRunBody.run.status, 'failed');
    assert.ok(!rejectedRunBody.stepRuns.some((s: any) => s.stepId === 'step_output_done'));
    assert.ok(
      rejectedRunBody.auditLogs.some((l: any) => l.eventType === 'approval_rejected')
    );
  });

  it('prevents duplicate execution via idempotencyKey and active-run concurrency limits', async () => {
    setAgentModelClientForTesting(
      createWorkflowMockAgentClient({ requiresApproval: true, delayMs: 120 })
    );

    const createRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'data-extraction-ops-gate',
        name: 'Dedup & Concurrency Flow',
        status: 'active',
        preventDuplicateActiveRuns: true,
        deduplicationWindowSeconds: 120,
        maxConcurrentRuns: 1,
      }),
    });
    const { workflow } = await createRes.json();

    // First run starts async (queued/running slot occupied while agent executes)
    const first = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        idempotencyKey: 'intake-po-8841',
        input: { rawNotes: 'PO #8841 Net 30', priority: 'high' },
        executionMode: 'async',
      }),
    });
    assert.equal(first.status, 201);
    const firstPkg = await first.json();
    assert.ok(firstPkg.run.status === 'queued' || firstPkg.run.status === 'running');

    // Duplicate idempotencyKey blocked with 409
    const dup = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        idempotencyKey: 'intake-po-8841',
        input: { rawNotes: 'PO #8841 Net 30', priority: 'high' },
        executionMode: 'sync',
      }),
    });
    assert.equal(dup.status, 409);

    // Different input hits maxConcurrentRuns = 1 -> stays queued
    const second = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        idempotencyKey: 'intake-po-9902',
        input: { rawNotes: 'PO #9902 Net 45', priority: 'normal' },
        executionMode: 'sync',
      }),
    });
    assert.equal(second.status, 201);
    const secondPkg = await second.json();
    assert.equal(secondPkg.run.status, 'queued');

    // Wait briefly for background run to settle into awaiting_approval
    await new Promise((r) => setTimeout(r, 280));

    // Deleting workflow while active runs remain is blocked (409)
    const delBlocked = await fetch(
      `${baseUrl}/api/v1/workflows/${workflow.id}?organizationId=${acmeOrgId}`,
      { method: 'DELETE', headers: jsonHeaders(aliceAdminCookie) }
    );
    assert.equal(delBlocked.status, 409);
  });

  it('executes orchestrator_task step and recovers from transient failures via automatic & manual retry', async () => {
    setOrchestratorModelClientForTesting(createWorkflowMockOrchestrator());
    setAgentModelClientForTesting(
      createWorkflowMockAgentClient({ failFirstComplianceCall: true, requiresApproval: false })
    );

    // Allow compliance-checking to complete standard low-value path in retry test
    const cfgRes = await fetch(
      `${baseUrl}/api/v1/agents/compliance-checking/config`,
      {
        method: 'PATCH',
        headers: jsonHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          requireHumanApproval: false,
        }),
      }
    );
    assert.equal(cfgRes.status, 200);

    // 1. Test AI Orchestrator step template
    const orchWfRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'operations-research-orchestrator',
        name: 'Research & Orchestrator Flow',
        status: 'active',
      }),
    });
    const { workflow: orchWf } = await orchWfRes.json();

    const orchRunRes = await fetch(`${baseUrl}/api/v1/workflows/${orchWf.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        input: {
          objective: 'Consolidate vendor intake checks',
          department: 'Procurement',
        },
        executionMode: 'sync',
      }),
    });
    assert.equal(orchRunRes.status, 201);
    const orchRunPkg = await orchRunRes.json();
    assert.equal(orchRunPkg.run.status, 'completed');
    const orchStepRun = orchRunPkg.stepRuns.find((s: any) => s.stepId === 'step_orchestrator');
    assert.equal(orchStepRun.status, 'completed');
    assert.ok(orchStepRun.outputSummary.includes('Orchestrator action brief finalized'));

    // 2. Test automatic step retry recovery (compliance fails attempt 1, succeeds attempt 2)
    const retryWfRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'compliance-intake-escalation',
        name: 'Auto Retry Recovery Flow',
        status: 'active',
        failurePolicy: 'retry_then_fail',
        defaultMaxRetries: 1,
      }),
    });
    const { workflow: retryWf } = await retryWfRes.json();

    const retryRunRes = await fetch(`${baseUrl}/api/v1/workflows/${retryWf.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        input: {
          documentTitle: 'Low Value SOW',
          vendorName: 'Acme Supplies',
          topic: 'SLA clauses',
          contractValueUsd: 3000,
        },
        executionMode: 'sync',
      }),
    });
    const retryPkg = await retryRunRes.json();
    assert.equal(retryPkg.run.status, 'completed');
    assert.ok(retryPkg.run.retryCount >= 1);
    assert.ok(retryPkg.auditLogs.some((l: any) => l.eventType === 'step_retried'));

    // 3. Test fail_fast failure -> manual retry recovery
    setAgentModelClientForTesting(createWorkflowMockAgentClient({ alwaysFailAgent: true }));
    const failWfRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'compliance-intake-escalation',
        name: 'Manual Retry Recovery Flow',
        status: 'active',
        failurePolicy: 'fail_fast',
        defaultMaxRetries: 0,
      }),
    });
    const { workflow: failWf } = await failWfRes.json();

    const failedRunRes = await fetch(`${baseUrl}/api/v1/workflows/${failWf.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        input: {
          documentTitle: 'Vendor Audit',
          vendorName: 'Northstar',
          topic: 'audit terms',
          contractValueUsd: 1000,
        },
        executionMode: 'sync',
      }),
    });
    const failedPkg = await failedRunRes.json();
    assert.equal(failedPkg.run.status, 'failed');

    // Recover agent and manually retry failed run
    setAgentModelClientForTesting(createWorkflowMockAgentClient({ requiresApproval: false }));
    const manualRetryRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${failedPkg.run.id}/retry`,
      {
        method: 'POST',
        headers: jsonHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          note: 'Recovered agent service, retrying failed step.',
          executionMode: 'sync',
        }),
      }
    );
    assert.equal(manualRetryRes.status, 200);
    const manualRetryPkg = await manualRetryRes.json();
    assert.equal(manualRetryPkg.run.status, 'completed');
  });

  it('supports pause, resume, and cancel run controls cleanly', async () => {
    setAgentModelClientForTesting(
      createWorkflowMockAgentClient({ requiresApproval: true, delayMs: 120 })
    );

    const createRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        templateId: 'compliance-intake-escalation',
        name: 'Pause Resume Cancel Flow',
        status: 'active',
      }),
    });
    const { workflow } = await createRes.json();

    // Trigger in async mode while agent has a brief simulated processing window -> pause -> resume -> cancel
    const queuedRes = await fetch(`${baseUrl}/api/v1/workflows/${workflow.id}/trigger`, {
      method: 'POST',
      headers: jsonHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        input: {
          documentTitle: 'Queued Contract',
          vendorName: 'Northstar',
          topic: 'indemnification',
          contractValueUsd: 55000,
        },
        executionMode: 'async',
      }),
    });
    assert.equal(queuedRes.status, 201);
    const queuedPkg = await queuedRes.json();
    assert.equal(queuedPkg.run.status, 'queued');

    const pauseRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${queuedPkg.run.id}/pause`,
      {
        method: 'POST',
        headers: jsonHeaders(charlieSpecialistCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          note: 'Hold temporarily for operator check',
        }),
      }
    );
    assert.equal(pauseRes.status, 200);
    const pausedPkg = await pauseRes.json();
    assert.equal(pausedPkg.run.status, 'paused');

    // Wait briefly so any prior in-flight step delay completes and yields cleanly to paused status
    await new Promise((r) => setTimeout(r, 150));

    const resumeRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${queuedPkg.run.id}/resume`,
      {
        method: 'POST',
        headers: jsonHeaders(charlieSpecialistCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          note: 'Cleared to continue',
          executionMode: 'sync',
        }),
      }
    );
    assert.equal(resumeRes.status, 200);
    const resumedPkg = await resumeRes.json();
    assert.equal(resumedPkg.run.status, 'awaiting_approval');
    const linkedApprovalId = resumedPkg.run.pendingApprovalId;
    assert.ok(linkedApprovalId);

    const cancelRes = await fetch(
      `${baseUrl}/api/v1/workflows/runs/${queuedPkg.run.id}/cancel`,
      {
        method: 'POST',
        headers: jsonHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          note: 'Cancelled by operator',
        }),
      }
    );
    assert.equal(cancelRes.status, 200);
    const cancelledPkg = await cancelRes.json();
    assert.equal(cancelledPkg.run.status, 'cancelled');

    // Linked approval request is also cancelled so it cannot linger as pending
    const approvalAfterCancel = approvalStore.getRequest(acmeOrgId, linkedApprovalId);
    assert.equal(approvalAfterCancel.status, 'cancelled');
  });
});
