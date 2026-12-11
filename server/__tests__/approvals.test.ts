import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import type { AgentModelClient } from '../lib/agents/types.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { setDocumentAnalyzerClientForTesting } from '../lib/documents/geminiAnalyzer.ts';
import type { DocumentAnalyzerClient } from '../lib/documents/types.ts';
import { setOrchestratorModelClientForTesting } from '../lib/orchestrator/planner.ts';
import type {
  OrchestratorModelClient,
  OrchestratorPlanOutput,
} from '../lib/orchestrator/types.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { setAgentModelClientForTesting } from '../services/agentExecutor.ts';
import { agentStore } from '../services/agentStore.ts';
import { approvalStore } from '../services/approvalStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { documentStore } from '../services/documentStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { knowledgeStore } from '../services/knowledgeStore.ts';
import { runOrchestrationTask } from '../services/orchestratorEngine.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';

function jsonPostHeaders(cookie: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Cookie: cookie,
    'X-Requested-With': 'XMLHttpRequest',
  };
}

function createMockAgentClientForApprovals(): AgentModelClient {
  return {
    id: 'mock-approval-agent',
    model: 'mock-agent-1',
    isConfigured: () => true,
    async executeAgent(req) {
      if (req.definition.id === 'compliance-checking') {
        return {
          structuredOutput: {
            summary: 'Compliance check requires human confirmation before proceeding.',
            riskLevel: 'medium',
            checks: [
              {
                rule: 'Dual control policy',
                status: 'warning',
                detail: 'Sensitive outbound release requires human sign-off.',
              },
            ],
            violationsOrGaps: ['Pending reviewer sign-off'],
            recommendedMitigations: ['Approve in Human Approval Center'],
            confidenceScore: 84,
            requiresHumanApproval: true,
            approvalReason: 'Dual-control sign-off required before continuing.',
          },
          usage: { promptTokens: 10, completionTokens: 15, totalTokens: 25 },
          latencyMs: 5,
        };
      }

      return {
        structuredOutput: {
          summary: 'Vendor onboarding checklist completed.',
          operationalDomain: 'Procurement',
          actionPlan: [
            {
              step: 'Confirm signed MSA',
              ownerRole: 'Operations Lead',
              requiresApproval: false,
            },
          ],
          dependencies: [],
          draftArtifacts: [],
          confidenceScore: 91,
          requiresHumanApproval: false,
          approvalReason: '',
        },
        usage: { promptTokens: 10, completionTokens: 15, totalTokens: 25 },
        latencyMs: 5,
      };
    },
  };
}

function createEscalatingOrchestratorClient(): OrchestratorModelClient {
  return {
    id: 'mock-orch-approvals',
    model: 'mock-orch-1',
    isConfigured: () => true,
    async planTask() {
      return {
        plan: {
          taskTitle: 'Verify supplier compliance release',
          taskUnderstanding: 'Run compliance checking and hold release for human approval.',
          intentCategory: 'approval_escalation',
          intentSummary: 'Verify supplier compliance policy before final release.',
          selectedAgentId: 'compliance-checking',
          routingRationale: 'Compliance Checking Agent handles policy sign-off.',
          confidenceScore: 86,
          uncertaintyLevel: 'low',
          uncertaintyReason: '',
          requiresHumanEscalation: true,
          escalationReason: 'Policy gate requires human reviewer sign-off.',
          sensitiveActionDetected: true,
          steps: [
            {
              title: 'Run compliance check',
              description: 'Evaluate supplier compliance against policy.',
              targetAgentId: 'compliance-checking',
              toolId: 'specialist:invoke_agent',
            },
          ],
        },
        usage: { promptTokens: 15, completionTokens: 25, totalTokens: 40 },
        latencyMs: 6,
        plannerAttempts: 1,
      };
    },
    async aggregateResult(_input, onDelta) {
      const summary = 'Compliance sign-off verified and workflow completed.';
      onDelta(summary);
      return {
        summary,
        usage: { promptTokens: 10, completionTokens: 15, totalTokens: 25 },
        latencyMs: 4,
      };
    },
  };
}

function createMockDocumentAnalyzer(): DocumentAnalyzerClient {
  return {
    id: 'mock-doc-analyzer',
    model: 'gemini-4-hydrogen',
    isConfigured: () => true,
    async analyzeDocument() {
      return {
        output: {
          ocrTranscript: '',
          documentType: 'Vendor Contract',
          summary: 'Standard Net 30 contract with $100,000 liability cap.',
          overallConfidence: 91,
          uncertaintyScore: 10,
          uncertaintyNotes: 'Clear contract terms.',
          extractedFacts: [
            {
              key: 'Payment Terms',
              value: 'Net 30 days',
              category: 'Financial',
              pageOrSection: 'Section 3',
              verbatimQuote: 'Payment Terms: Net 30 days.',
              confidence: 'high',
            },
          ],
          tables: [],
          missingInformation: [],
          unreadableSections: [],
          interpretations: [],
          keyRisks: [],
          validationChecks: [],
          validationSummary: 'No policy violations found.',
          proposedComplianceStatus: 'not_applicable',
          warnings: [],
        },
        usage: { promptTokens: 40, completionTokens: 30, totalTokens: 70 },
        latencyMs: 10,
        provider: 'mock-gemini',
        model: 'gemini-4-hydrogen',
      };
    },
  };
}

describe('Step 09 — Human Approval Center', () => {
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
    setDocumentAnalyzerClientForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setOrchestratorModelClientForTesting(null);
    setAgentModelClientForTesting(null);
    setDocumentAnalyzerClientForTesting(null);
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    agentStore.clearAllForTesting();
    knowledgeStore.clearAllForTesting();
    documentStore.clearAllForTesting();
    approvalStore.clearAllForTesting();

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
      displayName: 'Rival User',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    outsiderCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sOutsider.rawToken)}`;

    const sUnverified = sessionStore.createSession({
      userId: 'user_unverified',
      email: 'pending@acme.test',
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

  it('enforces authentication, verified email, and cross-organization isolation', async () => {
    const noAuth = await fetch(
      `${baseUrl}/api/v1/approvals/overview?organizationId=${acmeOrgId}`
    );
    assert.equal(noAuth.status, 401);

    const unverified = await fetch(
      `${baseUrl}/api/v1/approvals/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: unverifiedCookie } }
    );
    assert.equal(unverified.status, 403);

    const createRes = await fetch(`${baseUrl}/api/v1/approvals`, {
      method: 'POST',
      headers: jsonPostHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        sourceType: 'manual',
        title: 'Release vendor payout batch',
        actionSummary: 'Approve payout batch #204 for Q4 suppliers.',
        riskLevel: 'high',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = await createRes.json();

    const crossOrgOverview = await fetch(
      `${baseUrl}/api/v1/approvals/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(crossOrgOverview.status, 403);

    const crossOrgDetail = await fetch(
      `${baseUrl}/api/v1/approvals/${createdBody.approval.id}?organizationId=${rivalOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(crossOrgDetail.status, 403);

    const crossOrgDecision = await fetch(
      `${baseUrl}/api/v1/approvals/${createdBody.approval.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(outsiderCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
        }),
      }
    );
    assert.equal(crossOrgDecision.status, 403);
  });

  it('enforces reviewer RBAC and assignment locks across member, specialist, and admin roles', async () => {
    // 1. Bob (member) submits a medium-risk request
    const mediumCreate = await fetch(`${baseUrl}/api/v1/approvals`, {
      method: 'POST',
      headers: jsonPostHeaders(bobMemberCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        sourceType: 'manual',
        title: 'Update vendor payment window',
        actionSummary: 'Change payment window from Net-30 to Net-45.',
        riskLevel: 'medium',
        originalPreview: 'Payment Terms: Net 30',
        proposedPreview: 'Payment Terms: Net 45',
      }),
    });
    assert.equal(mediumCreate.status, 201);
    const mediumApprovalId = (await mediumCreate.json()).approval.id;

    // Member cannot self-approve or review
    const memberApprove = await fetch(
      `${baseUrl}/api/v1/approvals/${mediumApprovalId}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(bobMemberCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
        }),
      }
    );
    assert.equal(memberApprove.status, 403);

    // Assign specifically to Alice Admin
    const assignRes = await fetch(
      `${baseUrl}/api/v1/approvals/${mediumApprovalId}/assign`,
      {
        method: 'POST',
        headers: jsonPostHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          assignedReviewerId: 'user_alice',
        }),
      }
    );
    assert.equal(assignRes.status, 200);
    const assignedBody = await assignRes.json();
    assert.equal(assignedBody.approval.status, 'in_review');

    // Charlie (specialist) cannot approve while assigned specifically to Alice
    const charlieBlockedByAssignment = await fetch(
      `${baseUrl}/api/v1/approvals/${mediumApprovalId}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(charlieSpecialistCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
        }),
      }
    );
    assert.equal(charlieBlockedByAssignment.status, 403);

    // 2. Critical risk request requires Admin role even when unassigned
    const criticalCreate = await fetch(`${baseUrl}/api/v1/approvals`, {
      method: 'POST',
      headers: jsonPostHeaders(bobMemberCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        sourceType: 'integration',
        title: 'Send external contract notice',
        actionSummary: 'Transmit external compliance termination notice.',
        riskLevel: 'critical',
      }),
    });
    assert.equal(criticalCreate.status, 201);
    const criticalApproval = (await criticalCreate.json()).approval;
    assert.equal(criticalApproval.requiredReviewerRole, 'admin');

    const charlieCriticalApprove = await fetch(
      `${baseUrl}/api/v1/approvals/${criticalApproval.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(charlieSpecialistCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
        }),
      }
    );
    assert.equal(charlieCriticalApprove.status, 403);

    // Alice (Admin) approves critical request
    const aliceApprove = await fetch(
      `${baseUrl}/api/v1/approvals/${criticalApproval.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
          note: 'Legal verified notice.',
        }),
      }
    );
    assert.equal(aliceApprove.status, 200);
    const aliceApprovedBody = await aliceApprove.json();
    assert.equal(aliceApprovedBody.approval.status, 'approved');
  });

  it('supports request-changes -> resubmit -> approve workflow with comparison updates and audit trail', async () => {
    setDocumentAnalyzerClientForTesting(createMockDocumentAnalyzer());

    const uploadRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: jsonPostHeaders(bobMemberCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        title: 'Supplier MSA 2026',
        description: 'Annual supplier agreement',
        category: 'contract',
        fileName: 'supplier-msa.txt',
        mimeType: 'text/plain',
        textContent: 'Payment Terms: Net 30 days. Liability cap: $100,000.',
        processMode: 'sync',
      }),
    });
    assert.equal(uploadRes.status, 201);
    const uploadedDoc = (await uploadRes.json()).document;

    const createRes = await fetch(`${baseUrl}/api/v1/approvals`, {
      method: 'POST',
      headers: jsonPostHeaders(bobMemberCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        sourceType: 'document_intelligence',
        sourceDocumentId: uploadedDoc.id,
        title: 'Sign-off Supplier MSA 2026',
        actionSummary: 'Approve Net 60 exception on Supplier MSA.',
        riskLevel: 'high',
        proposedPreview: 'Payment Terms: Net 60 days',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.approval.comparison.originalFacts.length >= 1);
    assert.ok(created.approval.supportingReferences.length >= 1);

    // Reviewer requests changes (requires note)
    const emptyChangeNote = await fetch(
      `${baseUrl}/api/v1/approvals/${created.approval.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(charlieSpecialistCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'request_changes',
          note: '',
        }),
      }
    );
    assert.equal(emptyChangeNote.status, 400);

    const requestChangesRes = await fetch(
      `${baseUrl}/api/v1/approvals/${created.approval.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(charlieSpecialistCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'request_changes',
          note: 'Revert payment terms back to Net 30 before sign-off.',
        }),
      }
    );
    assert.equal(requestChangesRes.status, 200);
    const changesBody = await requestChangesRes.json();
    assert.equal(changesBody.approval.status, 'changes_requested');

    // Bob (requester) resubmits with updated proposal
    const resubmitRes = await fetch(
      `${baseUrl}/api/v1/approvals/${created.approval.id}/resubmit`,
      {
        method: 'POST',
        headers: jsonPostHeaders(bobMemberCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          actionSummary: 'Approve standard Net 30 terms on Supplier MSA.',
          proposedPreview: 'Payment Terms: Net 30 days',
          note: 'Updated terms back to Net 30 per procurement policy.',
        }),
      }
    );
    assert.equal(resubmitRes.status, 200);
    const resubmitted = await resubmitRes.json();
    assert.equal(resubmitted.approval.status, 'pending');
    assert.equal(resubmitted.approval.proposedPreview, 'Payment Terms: Net 30 days');

    // Reviewer approves
    const approveRes = await fetch(
      `${baseUrl}/api/v1/approvals/${created.approval.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(charlieSpecialistCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
          note: 'Confirmed Net 30 alignment.',
        }),
      }
    );
    assert.equal(approveRes.status, 200);
    const approved = await approveRes.json();
    assert.equal(approved.approval.status, 'approved');

    // Verify full audit sequence and comments
    const detailRes = await fetch(
      `${baseUrl}/api/v1/approvals/${created.approval.id}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceAdminCookie } }
    );
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    const eventTypes = detail.auditHistory.map(
      (a: { eventType: string }) => a.eventType
    );
    assert.deepEqual(eventTypes, [
      'created',
      'changes_requested',
      'resubmitted',
      'approved',
    ]);
    assert.ok(detail.comments.length >= 3);
  });

  it('mirrors AI Orchestrator escalations into Approval Center and executes only after human approval', async () => {
    setAgentModelClientForTesting(createMockAgentClientForApprovals());
    setOrchestratorModelClientForTesting(createEscalatingOrchestratorClient());

    const conv = conversationStore.createConversation({
      organizationId: acmeOrgId,
      userId: 'user_bob',
      title: 'Supplier compliance check',
    });

    const { bundle } = await runOrchestrationTask({
      organizationId: acmeOrgId,
      userId: 'user_bob',
      userEmail: 'bob@acme.test',
      conversationId: conv.id,
      prompt: 'Verify supplier compliance policy before final release.',
    });

    assert.equal(bundle.task.status, 'awaiting_approval');
    assert.equal(bundle.task.escalationStatus, 'pending');

    // Mirrored approval must exist in Approval Center
    const overviewRes = await fetch(
      `${baseUrl}/api/v1/approvals/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceAdminCookie } }
    );
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();
    const mirrored = overview.requests.find(
      (r: { sourceTaskId: string }) => r.sourceTaskId === bundle.task.id
    );
    assert.ok(mirrored, 'Expected orchestrator escalation to appear in Approval Center');
    assert.equal(mirrored.status, 'pending');
    assert.equal(mirrored.canExecuteOnApprove, true);

    // Approve via Approval Center -> executes gated orchestrator step & marks executed
    const approveRes = await fetch(
      `${baseUrl}/api/v1/approvals/${mirrored.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
          note: 'Cleared for completion.',
        }),
      }
    );
    assert.equal(approveRes.status, 200);
    const approveBody = await approveRes.json();
    assert.equal(approveBody.approval.status, 'executed');

    const updatedTask = orchestratorStore.getTaskBundle(bundle.task.id, 'user_bob', {
      allowReviewer: true,
      expectedOrganizationId: acmeOrgId,
    });
    assert.equal(updatedTask.task.status, 'completed');
    assert.equal(updatedTask.task.escalationStatus, 'approved');
  });

  it('blocks gated actions permanently when rejected and enforces terminal immutability', async () => {
    setAgentModelClientForTesting(createMockAgentClientForApprovals());
    setOrchestratorModelClientForTesting(createEscalatingOrchestratorClient());

    const conv = conversationStore.createConversation({
      organizationId: acmeOrgId,
      userId: 'user_bob',
      title: 'Blocked escalation',
    });

    const { bundle } = await runOrchestrationTask({
      organizationId: acmeOrgId,
      userId: 'user_bob',
      userEmail: 'bob@acme.test',
      conversationId: conv.id,
      prompt: 'Verify supplier compliance policy before final release.',
    });

    const mirrored = approvalStore.findByTaskId(acmeOrgId, bundle.task.id);
    assert.ok(mirrored);

    const rejectRes = await fetch(
      `${baseUrl}/api/v1/approvals/${mirrored.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'reject',
          note: 'Missing vendor certificate.',
        }),
      }
    );
    assert.equal(rejectRes.status, 200);
    const rejectBody = await rejectRes.json();
    assert.equal(rejectBody.approval.status, 'rejected');

    // Downstream task must be declined / failed rather than completed
    const updatedTask = orchestratorStore.getTaskBundle(bundle.task.id, 'user_bob', {
      allowReviewer: true,
      expectedOrganizationId: acmeOrgId,
    });
    assert.equal(updatedTask.task.escalationStatus, 'declined');
    assert.equal(updatedTask.task.status, 'failed');

    // Subsequent approval attempt must return 409 Conflict
    const secondAttempt = await fetch(
      `${baseUrl}/api/v1/approvals/${mirrored.id}/decision`,
      {
        method: 'POST',
        headers: jsonPostHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
        }),
      }
    );
    assert.equal(secondAttempt.status, 409);
  });

  it('supports comments, user-scoped notifications, and mark-read isolation', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/approvals`, {
      method: 'POST',
      headers: jsonPostHeaders(bobMemberCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        sourceType: 'manual',
        title: 'Approve Q4 marketing budget override',
        actionSummary: 'Increase regional ad spend cap by $5,000.',
        riskLevel: 'medium',
      }),
    });
    assert.equal(createRes.status, 201);
    const approvalId = (await createRes.json()).approval.id;

    // Alice Admin receives reviewer notification
    const aliceNotifRes = await fetch(
      `${baseUrl}/api/v1/approvals/notifications/list?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceAdminCookie } }
    );
    assert.equal(aliceNotifRes.status, 200);
    const aliceNotifs = await aliceNotifRes.json();
    assert.ok(aliceNotifs.unreadCount >= 1);
    const targetNotifId = aliceNotifs.notifications[0].id;

    // Bob Member cannot mark Alice's notification read
    const crossUserMark = await fetch(
      `${baseUrl}/api/v1/approvals/notifications/read`,
      {
        method: 'POST',
        headers: jsonPostHeaders(bobMemberCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          notificationId: targetNotifId,
        }),
      }
    );
    assert.equal(crossUserMark.status, 403);

    // Comment on approval notifies requester
    const commentRes = await fetch(
      `${baseUrl}/api/v1/approvals/${approvalId}/comments`,
      {
        method: 'POST',
        headers: jsonPostHeaders(aliceAdminCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          body: 'Please attach campaign ROI sheet.',
        }),
      }
    );
    assert.equal(commentRes.status, 201);

    const bobNotifsRes = await fetch(
      `${baseUrl}/api/v1/approvals/notifications/list?organizationId=${acmeOrgId}`,
      { headers: { Cookie: bobMemberCookie } }
    );
    assert.equal(bobNotifsRes.status, 200);
    const bobNotifs = await bobNotifsRes.json();
    assert.ok(bobNotifs.unreadCount >= 1);

    // Alice marks all her notifications read
    const markAllRes = await fetch(`${baseUrl}/api/v1/approvals/notifications/read`, {
      method: 'POST',
      headers: jsonPostHeaders(aliceAdminCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        markAll: true,
      }),
    });
    assert.equal(markAllRes.status, 200);
    const markAllBody = await markAllRes.json();
    assert.equal(markAllBody.unreadCount, 0);
  });
});
