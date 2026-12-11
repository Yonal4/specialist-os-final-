import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import { estimateModelCostUsd, roundUsd } from '../lib/analytics/pricing.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { setDocumentAnalyzerClientForTesting } from '../lib/documents/geminiAnalyzer.ts';
import type { DocumentAnalyzerClient, DocumentModelOutput } from '../lib/documents/types.ts';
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
import { sessionStore } from '../services/sessionStore.ts';
import { teamStore } from '../services/teamStore.ts';
import { workflowStore } from '../services/workflowStore.ts';

function getHeaders(cookie: string): Record<string, string> {
  return { Cookie: cookie };
}

function jsonHeaders(cookie: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Cookie: cookie,
    'X-Requested-With': 'XMLHttpRequest',
  };
}

function createCleanDocOutput(): DocumentModelOutput {
  return {
    ocrTranscript: '',
    documentType: 'Vendor Service Agreement',
    summary: 'MSA with Net-30 terms verified against procurement rules.',
    overallConfidence: 94,
    uncertaintyScore: 6,
    uncertaintyNotes: 'Clear contractual text.',
    extractedFacts: [
      {
        key: 'Payment Terms',
        value: 'Net 30 days',
        category: 'Financial',
        pageOrSection: 'Section 3.1',
        verbatimQuote: 'Invoices are payable Net 30 days from receipt.',
        confidence: 'high',
      },
      {
        key: 'Annual Cap',
        value: '$24,000',
        category: 'Commercial',
        pageOrSection: 'Schedule A',
        verbatimQuote: 'Total annual commitment shall not exceed $24,000.',
        confidence: 'high',
      },
    ],
    tables: [],
    missingInformation: [],
    unreadableSections: [],
    interpretations: [],
    keyRisks: [],
    validationChecks: [
      {
        rule: 'Net-30 Payment Policy',
        status: 'passed',
        detail: 'Matches corporate standard.',
        evidenceQuote: 'Invoices are payable Net 30 days from receipt.',
      },
    ],
    validationSummary: 'Compliant.',
    proposedComplianceStatus: 'verified_with_evidence',
    warnings: [],
  };
}

describe('Step 13 — Analytics & Activity System', () => {
  let server: http.Server;
  let baseUrl: string;

  let ownerCookie: string;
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
    setDocumentAnalyzerClientForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setDocumentAnalyzerClientForTesting(null);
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

    const sEmp = sessionStore.createSession({
      userId: 'user_emp',
      email: 'maya@acme.test',
      displayName: 'Maya Operator',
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

    teamStore.recordUserIdentity({
      userId: 'user_owner',
      email: 'owner@acme.test',
      displayName: 'Olivia Owner',
    });
    teamStore.recordUserIdentity({
      userId: 'user_emp',
      email: 'maya@acme.test',
      displayName: 'Maya Operator',
    });

    const acme = organizationStore.createOrganization('user_owner', {
      name: 'Acme Operations',
      industry: 'Technology & SaaS',
      companySize: '51-200',
    });
    acmeOrgId = acme.organization.id;

    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_emp',
      role: 'employee',
      status: 'active',
    });

    const rival = organizationStore.createOrganization('user_rival', {
      name: 'Rival Corp',
      industry: 'Finance & Accounting',
      companySize: '11-50',
    });
    rivalOrgId = rival.organization.id;
  });

  it('rejects unauthenticated and unverified users across all analytics and activity endpoints', async () => {
    const endpoints = [
      `/api/v1/analytics/overview?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/usage?organizationId=${acmeOrgId}`,
      `/api/v1/activity?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/audit?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/export?organizationId=${acmeOrgId}&format=json&scope=summary`,
    ];

    for (const ep of endpoints) {
      const unauth = await fetch(`${baseUrl}${ep}`);
      assert.equal(unauth.status, 401, `Expected 401 unauthenticated for ${ep}`);

      const unverified = await fetch(`${baseUrl}${ep}`, {
        headers: getHeaders(unverifiedCookie),
      });
      assert.equal(unverified.status, 403, `Expected 403 unverified for ${ep}`);
    }
  });

  it('enforces multi-tenant organization isolation across organizations', async () => {
    conversationStore.recordUsage({
      organizationId: acmeOrgId,
      userId: 'user_owner',
      conversationId: 'conv_acme_1',
      messageId: 'msg_acme_1',
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      status: 'success',
      promptTokens: 500,
      completionTokens: 250,
      totalTokens: 750,
      latencyMs: 420,
      module: 'ai_chat',
    });

    // Rival user cannot read Acme analytics or activity
    for (const ep of [
      `/api/v1/analytics/overview?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/usage?organizationId=${acmeOrgId}`,
      `/api/v1/activity?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/audit?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/export?organizationId=${acmeOrgId}&format=csv&scope=summary`,
    ]) {
      const res = await fetch(`${baseUrl}${ep}`, { headers: getHeaders(rivalCookie) });
      assert.equal(res.status, 403, `Rival should be denied on ${ep}`);
    }

    // Rival's own organization must report pure zeros (zero leakage from Acme)
    const rivalOverviewRes = await fetch(
      `${baseUrl}/api/v1/analytics/overview?organizationId=${rivalOrgId}`,
      { headers: getHeaders(rivalCookie) }
    );
    assert.equal(rivalOverviewRes.status, 200);
    const rivalOverview = await rivalOverviewRes.json();
    assert.equal(rivalOverview.summary.totalAiRequests, 0);
    assert.equal(rivalOverview.summary.totalTokens, 0);
    assert.equal(rivalOverview.summary.estimatedCostUsd, 0);
  });

  it('returns honest zero baselines on an empty workspace without fabricated metrics', async () => {
    const res = await fetch(
      `${baseUrl}/api/v1/analytics/overview?organizationId=${acmeOrgId}&preset=30d`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.summary.totalAiRequests, 0);
    assert.equal(body.summary.totalTokens, 0);
    assert.equal(body.summary.estimatedCostUsd, 0);
    assert.equal(body.summary.totalTasks, 0);
    assert.equal(body.summary.taskCompletionRatePct, 0);
    assert.equal(body.summary.totalAgentExecutions, 0);
    assert.equal(body.summary.agentSuccessRatePct, 0);
    assert.equal(body.summary.totalWorkflowRuns, 0);
    assert.equal(body.summary.workflowSuccessRatePct, 0);
    assert.equal(body.summary.totalDocumentsProcessed, 0);
    assert.equal(body.summary.documentCompliancePassRatePct, 0);
    assert.equal(body.summary.totalApprovals, 0);
    assert.equal(body.summary.pendingApprovals, 0);
    assert.equal(body.summary.approvalRatePct, 0);
    assert.equal(body.summary.activeTeamMembers, 2);
    assert.equal(body.aiUsage.byModel.length, 0);
    assert.equal(body.aiUsage.byModule.length, 0);
    assert.equal(body.agents.byAgent.length, 5);
    assert.ok(body.agents.byAgent.every((a: { totalExecutions: number }) => a.totalExecutions === 0));
    assert.equal(body.approvals.avgResolutionMinutes, 0);
    assert.equal(body.approvals.medianResolutionMinutes, 0);
    assert.equal(body.timeSeries.length, 30);
    assert.ok(
      body.timeSeries.every(
        (b: { aiRequests: number; aiTokens: number; workflowRuns: number }) =>
          b.aiRequests === 0 && b.aiTokens === 0 && b.workflowRuns === 0
      )
    );

    // Preset=all on empty org has no activity points
    const allRes = await fetch(
      `${baseUrl}/api/v1/analytics/overview?organizationId=${acmeOrgId}&preset=all`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.equal(allBody.timeSeries.length, 0);
  });

  it('enforces RBAC separation between analytics:view and audit:view, and respects revocation', async () => {
    // Employee defaults: analytics:view = true, audit:view = false
    const empOverviewRes = await fetch(
      `${baseUrl}/api/v1/analytics/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(employeeCookie) }
    );
    assert.equal(empOverviewRes.status, 200);
    const empOverview = await empOverviewRes.json();
    assert.equal(empOverview.canViewAudit, false);

    const empActivityRes = await fetch(
      `${baseUrl}/api/v1/activity?organizationId=${acmeOrgId}`,
      { headers: getHeaders(employeeCookie) }
    );
    assert.equal(empActivityRes.status, 200);

    const empExportSummaryRes = await fetch(
      `${baseUrl}/api/v1/analytics/export?organizationId=${acmeOrgId}&scope=summary&format=csv`,
      { headers: getHeaders(employeeCookie) }
    );
    assert.equal(empExportSummaryRes.status, 200);

    // Employee must be denied Security Audit & audit-containing exports
    for (const deniedEp of [
      `/api/v1/analytics/audit?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/export?organizationId=${acmeOrgId}&scope=audit&format=csv`,
      `/api/v1/analytics/export?organizationId=${acmeOrgId}&scope=full&format=json`,
    ]) {
      const r = await fetch(`${baseUrl}${deniedEp}`, {
        headers: getHeaders(employeeCookie),
      });
      assert.equal(r.status, 403, `Expected 403 without audit:view for ${deniedEp}`);
    }

    // Owner revokes analytics:view from employee
    const revokeRes = await fetch(
      `${baseUrl}/api/v1/team/members/user_emp/permissions`,
      {
        method: 'PUT',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          grantedPermissions: [],
          revokedPermissions: ['analytics:view'],
          note: 'Testing analytics revocation',
        }),
      }
    );
    assert.equal(revokeRes.status, 200);

    for (const blockedEp of [
      `/api/v1/analytics/overview?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/usage?organizationId=${acmeOrgId}`,
      `/api/v1/activity?organizationId=${acmeOrgId}`,
      `/api/v1/analytics/export?organizationId=${acmeOrgId}&scope=summary&format=csv`,
    ]) {
      const r = await fetch(`${baseUrl}${blockedEp}`, {
        headers: getHeaders(employeeCookie),
      });
      assert.equal(r.status, 403, `Expected 403 after analytics:view revoke on ${blockedEp}`);
    }
  });

  it('aggregates real domain metrics accurately without double counting tokens and separates activity vs security audit logs', async () => {
    const nowIso = new Date().toISOString();

    // 1) AI Chat usage event
    conversationStore.recordUsage({
      organizationId: acmeOrgId,
      userId: 'user_emp',
      conversationId: 'conv_ops_1',
      messageId: 'msg_chat_1',
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      status: 'success',
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500,
      latencyMs: 600,
      module: 'ai_chat',
    });

    // 2) Standalone Orchestrator task + usage (no conversationId)
    const taskId = 'task_orch_1';
    orchestratorStore.createTask({
      id: taskId,
      organizationId: acmeOrgId,
      userId: 'user_emp',
      conversationId: '',
      scope: 'organization',
      title: 'Supplier SLA Compliance Audit',
      userPrompt: 'Analyze supplier SLA compliance',
      attachmentsSummary: '',
      status: 'completed',
      intentCategory: 'operations_analysis',
      intentSummary: 'Audit SLA compliance across active suppliers',
      selectedAgentId: 'business-operations',
      selectedAgentLabel: 'Business Operations Agent',
      routingRationale: 'Operations SLA review',
      confidenceScore: 91,
      uncertaintyLevel: 'low',
      uncertaintyReason: '',
      requiresHumanEscalation: false,
      escalationReason: '',
      escalationStatus: 'none',
      totalSteps: 2,
      completedSteps: 2,
      retryCount: 0,
      maxRetries: 2,
      finalSummary: 'Supplier compliance verified.',
      errorMessage: '',
      reviewedBy: '',
      decisionNote: '',
      provider: 'gemini-orchestrator',
      model: 'gemini-4-hydrogen',
      totalTokens: 600,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    conversationStore.recordUsage({
      organizationId: acmeOrgId,
      userId: 'user_emp',
      conversationId: 'orchestrator_task',
      messageId: taskId,
      provider: 'gemini-orchestrator',
      model: 'gemini-4-hydrogen',
      status: 'success',
      promptTokens: 400,
      completionTokens: 200,
      totalTokens: 600,
      latencyMs: 900,
      module: 'orchestrator',
    });

    // 3) Specialist Agent execution recorded in BOTH agentStore and conversationStore (must deduplicate!)
    const agentExecId = 'agex_fin_01';
    agentStore.recordExecution({
      id: agentExecId,
      organizationId: acmeOrgId,
      agentId: 'business-operations',
      agentName: 'Business Operations Agent',
      versionId: 'agv_test_1',
      versionNumber: 1,
      userId: 'user_owner',
      orchestrationTaskId: '',
      triggerSource: 'direct_test',
      status: 'completed',
      inputSummary: 'Audit Q4 freight spend',
      outputSummary: 'Freight variance within 1.5%.',
      structuredOutput: null,
      toolsUsed: [],
      confidenceScore: 88,
      requiresHumanApproval: false,
      approvalReason: '',
      errorMessage: '',
      provider: 'gemini',
      model: 'gemini-2.5-pro',
      promptTokens: 800,
      completionTokens: 300,
      totalTokens: 1100,
      latencyMs: 1200,
      createdAt: nowIso,
    });
    conversationStore.recordUsage({
      organizationId: acmeOrgId,
      userId: 'user_owner',
      conversationId: 'agent_execution',
      messageId: agentExecId,
      provider: 'gemini',
      model: 'gemini-2.5-pro',
      status: 'success',
      promptTokens: 800,
      completionTokens: 300,
      totalTokens: 1100,
      latencyMs: 1200,
      module: 'specialist_agent',
    });

    // 4) Document Intelligence sync upload using mock analyzer (records usage + document metrics)
    const mockAnalyzer: DocumentAnalyzerClient = {
      id: 'gemini-doc-mock',
      model: 'gemini-4-hydrogen',
      isConfigured: () => true,
      analyzeDocument: async () => ({
        output: createCleanDocOutput(),
        usage: { promptTokens: 600, completionTokens: 250, totalTokens: 850 },
        latencyMs: 500,
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
      }),
    };
    setDocumentAnalyzerClientForTesting(mockAnalyzer);

    const uploadResult = await documentStore.uploadDocument({
      organizationId: acmeOrgId,
      userId: 'user_emp',
      title: 'Vendor MSA 2026',
      category: 'contract',
      fileName: 'vendor-msa.txt',
      mimeType: 'text/plain',
      contentBuffer: Buffer.from(
        'Invoices are payable Net 30 days from receipt. Total annual commitment shall not exceed $24,000.'
      ),
      processMode: 'sync',
    });
    assert.equal(uploadResult.document.status, 'needs_review');

    // 5) Workflow definition, completed run with 1 step retry, and workflow audit entry
    const { workflow, version } = workflowStore.createWorkflow({
      organizationId: acmeOrgId,
      actorUserId: 'user_owner',
      name: 'Vendor Onboarding Flow',
      description: 'Validates vendor MSA and triggers finance sign-off.',
      category: 'operations',
      status: 'active',
      triggerType: 'manual',
      failurePolicy: 'retry_then_fail',
      defaultMaxRetries: 2,
      preventDuplicateActiveRuns: true,
      deduplicationWindowSeconds: 60,
      maxConcurrentRuns: 3,
      changeNote: 'Initial release',
      steps: [
        {
          id: 'step_trigger',
          title: 'Manual Trigger',
          description: 'Starts vendor onboarding run',
          type: 'trigger',
          config: {},
          position: { x: 0, y: 0 },
        },
        {
          id: 'step_1',
          title: 'Finalize Output',
          description: 'Emits validated summary',
          type: 'output',
          config: { outputTemplate: '{{input}}' },
          position: { x: 240, y: 0 },
        },
      ],
      edges: [
        {
          id: 'edge_1',
          sourceStepId: 'step_trigger',
          targetStepId: 'step_1',
          label: 'Next',
          isDefault: true,
          matchMode: 'all',
          rules: [],
        },
      ],
    });
    const wfRun = workflowStore.createRun({
      organizationId: acmeOrgId,
      workflow,
      version,
      triggerSource: 'manual',
      triggeredBy: 'user_emp',
      idempotencyKey: 'idem_1',
      inputPayload: { vendor: 'Northstar' },
      initialStepId: 'step_trigger',
    });
    workflowStore.upsertStepRun({
      organizationId: acmeOrgId,
      workflowId: workflow.id,
      runId: wfRun.id,
      step: version.steps[1]!,
      status: 'completed',
      attemptCount: 2,
      maxRetries: 2,
      outputSummary: 'Validated after retry.',
    });
    workflowStore.updateRun(acmeOrgId, wfRun.id, {
      status: 'completed',
      completedStepCount: 1,
      retryCount: 1,
      finalSummary: 'Completed cleanly.',
    });
    workflowStore.appendAuditLog({
      organizationId: acmeOrgId,
      workflowId: workflow.id,
      runId: wfRun.id,
      stepId: 'step_1',
      actorId: 'user_emp',
      actorRole: 'employee',
      eventType: 'run_completed',
      message: 'Vendor Onboarding Flow completed.',
    });

    // 6) Approvals: create & approve a HIGH-risk approval via HTTP so SLA + governance audit both trigger
    const createApprRes = await fetch(`${baseUrl}/api/v1/approvals`, {
      method: 'POST',
      headers: jsonHeaders(employeeCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        sourceType: 'manual',
        title: 'Approve Wire Release ($25k)',
        actionSummary: 'Release wire payment to Northstar Freight',
        riskLevel: 'high',
        requiredReviewerRole: 'admin',
      }),
    });
    assert.equal(createApprRes.status, 201);
    const createdAppr = await createApprRes.json();

    const decideApprRes = await fetch(
      `${baseUrl}/api/v1/approvals/${createdAppr.approval.id}/decision`,
      {
        method: 'POST',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          decision: 'approve',
          note: 'MSA terms verified',
        }),
      }
    );
    assert.equal(decideApprRes.status, 200);

    // 7) Integration connection + action log + security audit auth event
    integrationStore.saveConnection({
      organizationId: acmeOrgId,
      providerId: 'google-drive',
      userId: 'user_owner',
      accountLabel: 'Acme Google Drive',
      scopes: ['https://www.googleapis.com/auth/drive.readonly'],
      consentAccepted: true,
    });
    integrationStore.appendLog({
      organizationId: acmeOrgId,
      providerId: 'google-drive',
      actorUserId: 'user_emp',
      eventType: 'action_executed',
      status: 'success',
      message: 'Searched vendor MSA folder in Drive',
    });
    analyticsStore.recordSecurityAudit({
      organizationId: acmeOrgId,
      dedupeKey: 'test_session_1',
      category: 'auth',
      eventType: 'session_created',
      severity: 'low',
      actorUserId: 'user_owner',
      actorEmail: 'owner@acme.test',
      actorRole: 'owner',
      targetId: 'sess_test_1',
      summary: 'Owner signed in for governance verification',
    });

    // Verify Overview Metrics (zero double counting)
    const overviewRes = await fetch(
      `${baseUrl}/api/v1/analytics/overview?organizationId=${acmeOrgId}&preset=30d`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();

    // 4 distinct AI usage events: ai_chat (1500) + orchestrator (600) + specialist_agent (1100) + document (850) = 4050
    const expectedTotalTokens = 1500 + 600 + 1100 + 850;
    const expectedCost = roundUsd(
      estimateModelCostUsd({ model: 'gemini-4-hydrogen', promptTokens: 1000, completionTokens: 500 }) +
        estimateModelCostUsd({ model: 'gemini-4-hydrogen', promptTokens: 400, completionTokens: 200 }) +
        estimateModelCostUsd({ model: 'gemini-2.5-pro', promptTokens: 800, completionTokens: 300 }) +
        estimateModelCostUsd({ model: 'gemini-4-hydrogen', promptTokens: 600, completionTokens: 250 })
    );

    assert.equal(overview.aiUsage.totalRequests, 4);
    assert.equal(overview.aiUsage.totalTokens, expectedTotalTokens);
    assert.equal(overview.aiUsage.estimatedCostUsd, expectedCost);
    assert.equal(overview.aiUsage.byModel.length, 3);
    assert.equal(overview.aiUsage.byModule.length, 4);

    assert.equal(overview.tasks.totalTasks, 1);
    assert.equal(overview.tasks.completedTasks, 1);
    assert.equal(overview.tasks.completionRatePct, 100);

    assert.equal(overview.agents.totalExecutions, 1);
    assert.equal(overview.agents.totalTokens, 1100);
    assert.equal(overview.agents.successRatePct, 100);

    assert.equal(overview.workflows.totalWorkflows, 1);
    assert.equal(overview.workflows.totalRuns, 1);
    assert.equal(overview.workflows.completedRuns, 1);
    assert.equal(overview.workflows.totalRetries, 1);

    assert.equal(overview.documents.totalDocuments, 1);
    assert.equal(overview.documents.needsReviewDocuments, 1);
    assert.equal(overview.summary.totalDocumentsProcessed, 1);
    assert.equal(overview.documents.totalExtractedFacts, 2);
    assert.ok(overview.documents.totalSizeBytes > 0);
    assert.equal(overview.documents.avgConfidenceScore, 94);

    assert.equal(overview.approvals.totalRequests, 1);
    assert.equal(overview.approvals.approvedCount, 1);
    assert.equal(overview.approvals.approvalRatePct, 100);

    assert.equal(overview.integrations.connectedCount, 1);
    assert.equal(overview.integrations.successfulActions, 1);

    // Verify usage ledger pagination & module filter
    const usagePage1Res = await fetch(
      `${baseUrl}/api/v1/analytics/usage?organizationId=${acmeOrgId}&page=1&limit=2`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(usagePage1Res.status, 200);
    const usagePage1 = await usagePage1Res.json();
    assert.equal(usagePage1.items.length, 2);
    assert.equal(usagePage1.pagination.total, 4);
    assert.equal(usagePage1.pagination.hasMore, true);
    assert.equal(usagePage1.totals.totalTokens, expectedTotalTokens);

    // Strict separation: Operational Activity MUST NOT contain auth/session/rbac security audit logs
    const actRes = await fetch(
      `${baseUrl}/api/v1/activity?organizationId=${acmeOrgId}&limit=100`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(actRes.status, 200);
    const actBody = await actRes.json();
    assert.ok(actBody.items.length >= 4);
    assert.equal(
      actBody.items.some(
        (ev: { eventType: string }) =>
          ev.eventType === 'session_created' || ev.eventType === 'role_assigned'
      ),
      false
    );

    // Security Audit Log contains auth session event, integration connected, and high-risk approval governance
    const auditRes = await fetch(
      `${baseUrl}/api/v1/analytics/audit?organizationId=${acmeOrgId}&limit=100`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(auditRes.status, 200);
    const auditBody = await auditRes.json();
    const auditTypes = new Set(auditBody.items.map((i: { eventType: string }) => i.eventType));
    assert.ok(auditTypes.has('session_created'));
    assert.ok(auditTypes.has('integration_connected'));
    assert.ok(auditTypes.has('high_risk_approval_approved'));
    // Must not contain plain AI chat operational messages
    assert.equal(auditTypes.has('ai_chat_completed'), false);
  });

  it('validates custom date ranges, supports search/filtering, and neutralizes CSV formula injection on export', async () => {
    const today = new Date().toISOString().slice(0, 10);

    // Custom date validation: startDate > endDate -> 400
    const invalidDateRes = await fetch(
      `${baseUrl}/api/v1/analytics/overview?organizationId=${acmeOrgId}&preset=custom&startDate=2026-12-10&endDate=2026-12-01`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(invalidDateRes.status, 400);

    const validCustomRes = await fetch(
      `${baseUrl}/api/v1/analytics/overview?organizationId=${acmeOrgId}&preset=custom&startDate=${today}&endDate=${today}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(validCustomRes.status, 200);

    // Record operational activity with formula-like payload to test CSV neutralization
    analyticsStore.recordActivityEvent({
      organizationId: acmeOrgId,
      dedupeKey: 'csv_inj_test',
      category: 'ai',
      eventType: 'ai_chat_completed',
      status: 'info',
      actorUserId: 'user_owner',
      actorEmail: 'owner@acme.test',
      title: '=SUM(A1:A2)',
      summary: '+cmd|calc!A0',
      resourceType: 'conversation',
      resourceId: 'conv_csv_1',
    });

    // Search + category filter
    const filteredActRes = await fetch(
      `${baseUrl}/api/v1/activity?organizationId=${acmeOrgId}&category=ai&q=SUM`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(filteredActRes.status, 200);
    const filteredAct = await filteredActRes.json();
    assert.equal(filteredAct.items.length, 1);

    // CSV export must neutralize leading = and + with leading single-quote inside quotes
    const csvRes = await fetch(
      `${baseUrl}/api/v1/analytics/export?organizationId=${acmeOrgId}&scope=activity&format=csv`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((csvRes.headers.get('content-disposition') || '').includes('.csv'));
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('"\'=SUM(A1:A2)"'), 'Expected CSV formula =SUM to be neutralized');
    assert.ok(csvText.includes('"\'+cmd|calc!A0"'), 'Expected CSV formula +cmd to be neutralized');

    // JSON export
    const jsonRes = await fetch(
      `${baseUrl}/api/v1/analytics/export?organizationId=${acmeOrgId}&scope=full&format=json`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(jsonRes.status, 200);
    const jsonPayload = await jsonRes.json();
    assert.equal(jsonPayload.organizationId, acmeOrgId);
    assert.ok(jsonPayload.overview);
    assert.ok(Array.isArray(jsonPayload.operationalActivity));
    assert.ok(Array.isArray(jsonPayload.securityAuditLogs));

    // Markdown export
    const mdRes = await fetch(
      `${baseUrl}/api/v1/analytics/export?organizationId=${acmeOrgId}&scope=full&format=markdown`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(mdRes.status, 200);
    const mdText = await mdRes.text();
    assert.ok(mdText.includes('# Specialist OS — Analytics & Activity Report'));
    assert.ok(mdText.includes('## Executive Summary'));
    assert.ok(mdText.includes('## Operational Activity Log'));
    assert.ok(mdText.includes('## Security Audit Log'));
  });
});
