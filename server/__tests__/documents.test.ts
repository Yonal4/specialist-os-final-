import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import type { AgentModelClient } from '../lib/agents/types.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import {
  applyReliabilityAndValidationGuard,
  setDocumentAnalyzerClientForTesting,
} from '../lib/documents/geminiAnalyzer.ts';
import type { DocumentAnalyzerClient, DocumentModelOutput } from '../lib/documents/types.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { setAgentModelClientForTesting } from '../services/agentExecutor.ts';
import { agentStore } from '../services/agentStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { documentStore } from '../services/documentStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import { knowledgeStore, resolveConfinedStoragePath } from '../services/knowledgeStore.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';

function createCleanModelOutput(overrides: Partial<DocumentModelOutput> = {}): DocumentModelOutput {
  return {
    ocrTranscript: '',
    documentType: 'Vendor Service Agreement',
    summary: 'Vendor MSA specifying Net-30 payment terms and annual SLA commitments.',
    overallConfidence: 92,
    uncertaintyScore: 12,
    uncertaintyNotes: 'Terms clearly stated on page 1.',
    extractedFacts: [
      {
        key: 'Payment Terms',
        value: 'Net 30 days',
        category: 'Financial',
        pageOrSection: 'Section 3.1',
        verbatimQuote: 'Invoices are payable Net 30 days from receipt.',
        confidence: 'high',
      },
    ],
    tables: [
      {
        title: 'Fee Schedule',
        headers: ['Service Tier', 'Monthly Fee'],
        rows: [['Enterprise Support', '$2,500']],
        pageOrSection: 'Schedule A',
      },
    ],
    missingInformation: [],
    unreadableSections: [],
    interpretations: [
      {
        claim: 'Payment window aligns with standard procurement terms.',
        basis: 'Net 30 matches company payment cycle.',
        uncertaintyLevel: 'low',
      },
    ],
    keyRisks: ['Late fee interest accrues after 30 days.'],
    validationChecks: [
      {
        rule: 'Net-30 Payment Cycle Requirement',
        status: 'passed',
        detail: 'Document requires Net 30 payment matching Procurement Policy.',
        evidenceQuote: 'Invoices are payable Net 30 days from receipt.',
      },
    ],
    validationSummary: 'Checked against procurement policy.',
    proposedComplianceStatus: 'verified_with_evidence',
    warnings: [],
    ...overrides,
  };
}

describe('Step 08 — Document Intelligence System', () => {
  let server: http.Server;
  let baseUrl: string;
  let aliceCookie: string;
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
    setDocumentAnalyzerClientForTesting(null);
    setAgentModelClientForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setDocumentAnalyzerClientForTesting(null);
    setAgentModelClientForTesting(null);
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    agentStore.clearAllForTesting();
    knowledgeStore.clearAllForTesting();
    documentStore.clearAllForTesting();

    const sAlice = sessionStore.createSession({
      userId: 'user_alice',
      email: 'alice@acme.test',
      emailVerified: true,
      displayName: 'Alice Admin',
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    aliceCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sAlice.rawToken)}`;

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

    acmeOrgId = organizationStore.createOrganization('user_alice', {
      name: 'Acme Logistics',
      industry: 'Supply Chain',
      companySize: '51-200',
    }).organization.id;

    rivalOrgId = organizationStore.createOrganization('user_outsider', {
      name: 'Rival Corp',
      industry: 'Freight',
      companySize: '11-50',
    }).organization.id;
  });

  it('requires authentication, verified email, and company workspace scope', async () => {
    const unauthRes = await fetch(
      `${baseUrl}/api/v1/documents/overview?organizationId=${acmeOrgId}`
    );
    assert.equal(unauthRes.status, 401);

    const unverifiedRes = await fetch(
      `${baseUrl}/api/v1/documents/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: unverifiedCookie } }
    );
    assert.equal(unverifiedRes.status, 403);

    const personalRes = await fetch(
      `${baseUrl}/api/v1/documents/overview?organizationId=personal`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(personalRes.status, 400);
  });

  it('rejects unsupported file types, empty uploads, and path traversal in confined storage', async () => {
    const badTypeRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: aliceCookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        fileName: 'script.exe',
        mimeType: 'application/x-msdownload',
        base64Data: Buffer.from('MZ90').toString('base64'),
      }),
    });
    assert.equal(badTypeRes.status, 400);

    const emptyRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: aliceCookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        fileName: 'empty.txt',
        mimeType: 'text/plain',
        textContent: '   ',
      }),
    });
    assert.equal(emptyRes.status, 400);

    assert.throws(() =>
      resolveConfinedStoragePath('/tmp/doc_root', '../../etc/passwd')
    );
  });

  it('reliability guard NEVER allows compliance verified_with_evidence without real Knowledge Hub evidence & quotes', () => {
    const fakeCitationId = 'ksrc_invented_by_model';
    const guardedWithoutKb = applyReliabilityAndValidationGuard({
      rawOutput: createCleanModelOutput({
        validationChecks: [
          {
            rule: 'Net-30 Check',
            status: 'passed',
            detail: 'Looks fine.',
            evidenceQuote: '',
            knowledgeCitationId: fakeCitationId,
          },
        ],
        proposedComplianceStatus: 'verified_with_evidence',
      }),
      knowledgeCitations: [],
    });

    assert.notEqual(
      guardedWithoutKb.validationResult.complianceStatus,
      'verified_with_evidence'
    );
    assert.equal(guardedWithoutKb.validationResult.checks[0]?.status, 'unverified');
    assert.equal(guardedWithoutKb.recommendedStatus, 'needs_review');
    assert.ok(guardedWithoutKb.validationResult.warnings.length > 0);
  });

  it('verifies compliance_with_evidence when grounded in a real indexed Knowledge Hub policy and verbatim document quotes', async () => {
    const col = knowledgeStore.createCollection({
      organizationId: acmeOrgId,
      userId: 'user_alice',
      name: 'Procurement Policies',
      description: 'Official vendor contract standards',
    });

    const kbRes = await knowledgeStore.uploadSource({
      organizationId: acmeOrgId,
      userId: 'user_alice',
      collectionId: col.id,
      title: 'Vendor Payment Policy 2026',
      description: 'Standard Net-30 vendor terms',
      fileName: 'payment-policy.md',
      mimeType: 'text/markdown',
      contentBuffer: Buffer.from(
        '# Vendor Payment Policy\nAll vendor agreements must specify Net 30 days payment terms and SLA metrics.',
        'utf8'
      ),
      processImmediately: true,
    });

    const mockAnalyzer: DocumentAnalyzerClient = {
      id: 'mock-gemini',
      model: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async analyzeDocument(req) {
        assert.ok(req.knowledgeCitations.length > 0);
        return {
          output: createCleanModelOutput({
            validationChecks: [
              {
                rule: 'Net-30 Payment Policy Check',
                status: 'passed',
                detail: 'Agreement specifies Net 30 days as required by company policy.',
                evidenceQuote: 'Invoices are payable Net 30 days from receipt.',
                knowledgeCitationId: kbRes.source.id,
              },
            ],
            proposedComplianceStatus: 'verified_with_evidence',
          }),
          usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
          latencyMs: 25,
          provider: 'mock-gemini',
          model: 'gemini-4-hydrogen',
        };
      },
    };
    setDocumentAnalyzerClientForTesting(mockAnalyzer);

    const uploadRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: aliceCookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        title: 'Apex Vendor Agreement',
        category: 'contract',
        validationFocus: 'Verify Net-30 vendor payment policy',
        fileName: 'apex-contract.txt',
        mimeType: 'text/plain',
        textContent:
          'Master Services Agreement. Invoices are payable Net 30 days from receipt. Enterprise Support $2,500/month.',
        processMode: 'sync',
      }),
    });

    assert.equal(uploadRes.status, 201);
    const body = await uploadRes.json();
    assert.equal(body.document.status, 'completed');
    assert.equal(
      body.document.validationResult.complianceStatus,
      'verified_with_evidence'
    );
    assert.equal(
      body.document.validationResult.checks[0].knowledgeCitationId,
      kbRes.source.id
    );
    assert.equal(body.document.extractedFacts.length, 1);
    assert.equal(body.document.tables.length, 1);

    // Multi-tenant isolation: outsider from Rival Corp cannot read, download, export, update, or delete
    const rivalGetRes = await fetch(
      `${baseUrl}/api/v1/documents/${body.document.id}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(rivalGetRes.status, 403);

    const rivalWrongOrgRes = await fetch(
      `${baseUrl}/api/v1/documents/${body.document.id}?organizationId=${rivalOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(rivalWrongOrgRes.status, 404);

    // Download original raw document
    const downloadRes = await fetch(
      `${baseUrl}/api/v1/documents/${body.document.id}/download?organizationId=${acmeOrgId}`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(downloadRes.status, 200);
    const downloadedText = await downloadRes.text();
    assert.ok(downloadedText.includes('Net 30 days'));

    // Export JSON and Markdown reports
    const exportJsonRes = await fetch(
      `${baseUrl}/api/v1/documents/${body.document.id}/export?organizationId=${acmeOrgId}&format=json`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(exportJsonRes.status, 200);
    const exportedJson = await exportJsonRes.json();
    assert.equal(exportedJson.document.id, body.document.id);
    assert.equal(exportedJson.extractedFacts.length, 1);

    const exportMdRes = await fetch(
      `${baseUrl}/api/v1/documents/${body.document.id}/export?organizationId=${acmeOrgId}&format=markdown`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(exportMdRes.status, 200);
    const exportedMd = await exportMdRes.text();
    assert.ok(exportedMd.includes('# Document Intelligence Report:'));
    assert.ok(exportedMd.includes('Extracted Facts (Grounded Verbatim)'));
  });

  it('handles processing failure and succeeds on retry, flags missing/unreadable info as needs_review, and publishes to Knowledge Hub', async () => {
    let shouldFail = true;
    const toggleAnalyzer: DocumentAnalyzerClient = {
      id: 'mock-gemini',
      model: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async analyzeDocument() {
        if (shouldFail) {
          throw new Error('Upstream model temporarily unavailable');
        }
        return {
          output: createCleanModelOutput({
            missingInformation: [
              {
                field: 'Tax Registration ID',
                reason: 'Vendor invoice is missing VAT/EIN number.',
                severity: 'high',
              },
            ],
            unreadableSections: [
              {
                location: 'Page 2 footer',
                reason: 'Signature block cut off.',
              },
            ],
            proposedComplianceStatus: 'verified_with_evidence',
          }),
          usage: { promptTokens: 90, completionTokens: 60, totalTokens: 150 },
          latencyMs: 18,
          provider: 'mock-gemini',
          model: 'gemini-4-hydrogen',
        };
      },
    };
    setDocumentAnalyzerClientForTesting(toggleAnalyzer);

    const uploadRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: aliceCookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        title: 'Invoice 8841',
        category: 'invoice',
        fileName: 'inv-8841.txt',
        mimeType: 'text/plain',
        textContent: 'Invoice #8841 Amount $4,100 due Net 30 days.',
        processMode: 'sync',
      }),
    });
    assert.equal(uploadRes.status, 201);
    const failedBody = await uploadRes.json();
    assert.equal(failedBody.document.status, 'failed');
    assert.ok(failedBody.document.errorMessage.includes('unavailable'));

    // Retry and succeed -> lands in needs_review because of missing tax ID + unreadable footer
    shouldFail = false;
    const retryRes = await fetch(
      `${baseUrl}/api/v1/documents/${failedBody.document.id}/reprocess`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: aliceCookie,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          processMode: 'sync',
        }),
      }
    );
    assert.equal(retryRes.status, 200);
    const retried = await retryRes.json();
    assert.equal(retried.document.status, 'needs_review');
    assert.notEqual(
      retried.document.validationResult.complianceStatus,
      'verified_with_evidence'
    );
    assert.equal(retried.document.missingInformation.length, 1);
    assert.equal(retried.document.unreadableSections.length, 1);

    // Publish processed document into Knowledge Hub
    const kbCollection = knowledgeStore.createCollection({
      organizationId: acmeOrgId,
      userId: 'user_alice',
      name: 'Processed Invoices',
      description: 'Audited vendor invoices',
    });

    const publishRes = await fetch(
      `${baseUrl}/api/v1/documents/${failedBody.document.id}/publish-to-knowledge`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: aliceCookie,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          collectionId: kbCollection.id,
        }),
      }
    );
    assert.equal(publishRes.status, 201);
    const pubBody = await publishRes.json();
    assert.ok(pubBody.document.linkedKnowledgeSourceId);
    assert.equal(pubBody.knowledgeResult.source.processingStatus, 'indexed');

    // Update metadata & archive
    const patchRes = await fetch(
      `${baseUrl}/api/v1/documents/${failedBody.document.id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: aliceCookie,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          title: 'Invoice 8841 Audited',
          archived: true,
        }),
      }
    );
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.document.title, 'Invoice 8841 Audited');
    assert.equal(patched.document.status, 'archived');

    // Delete permanently
    const deleteRes = await fetch(
      `${baseUrl}/api/v1/documents/${failedBody.document.id}?organizationId=${acmeOrgId}`,
      {
        method: 'DELETE',
        headers: {
          Cookie: aliceCookie,
          'X-Requested-With': 'XMLHttpRequest',
        },
      }
    );
    assert.equal(deleteRes.status, 200);
  });

  it('integrates read-only documents:search tool with Document Analysis Specialist Agent inside tenant boundary', async () => {
    setDocumentAnalyzerClientForTesting({
      id: 'mock-gemini',
      model: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async analyzeDocument() {
        return {
          output: createCleanModelOutput(),
          usage: { promptTokens: 50, completionTokens: 40, totalTokens: 90 },
          latencyMs: 10,
          provider: 'mock-gemini',
          model: 'gemini-4-hydrogen',
        };
      },
    });

    await documentStore.uploadDocument({
      organizationId: acmeOrgId,
      userId: 'user_alice',
      title: 'Nordic Shipping Addendum',
      category: 'contract',
      fileName: 'nordic-addendum.txt',
      mimeType: 'text/plain',
      contentBuffer: Buffer.from(
        'Nordic Shipping Addendum. Invoices are payable Net 30 days from receipt.',
        'utf8'
      ),
      processMode: 'sync',
    });

    let observedToolContext = '';
    const mockAgentClient: AgentModelClient = {
      id: 'mock-agent',
      model: 'mock-agent-1',
      isConfigured: () => true,
      async executeAgent(req) {
        observedToolContext = req.toolContextNotes.join('\n');
        return {
          structuredOutput: {
            summary: 'Found Nordic Shipping Addendum with Net 30 payment terms.',
            documentType: 'Contract Addendum',
            keyFindings: ['Invoices are payable Net 30 days from receipt.'],
            risksAndGaps: [],
            recommendedActions: ['Proceed per standard cycle.'],
            confidenceScore: 91,
            requiresHumanApproval: false,
            approvalReason: '',
          },
          usage: { promptTokens: 40, completionTokens: 30, totalTokens: 70 },
          latencyMs: 8,
        };
      },
    };
    setAgentModelClientForTesting(mockAgentClient);

    const execRes = await fetch(
      `${baseUrl}/api/v1/agents/document-analysis/execute`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: aliceCookie,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          organizationId: acmeOrgId,
          prompt: 'Check Nordic Shipping payment terms in our analyzed documents.',
          requestedTools: ['documents:search'],
        }),
      }
    );

    assert.equal(execRes.status, 200);
    const execBody = await execRes.json();
    assert.ok(execBody.execution.toolsUsed.includes('documents:search'));
    assert.ok(observedToolContext.includes('Nordic Shipping Addendum'));
    assert.ok(observedToolContext.includes('Net 30 days'));
  });

  it('recovers Document Intelligence processing on gemini-3.5-flash-lite when primary model returns 503 high demand', async () => {
    const { executeWithGeminiRetry, isHighDemand503Error, resetModelCooldownsForTesting } =
      await import('../lib/ai/retryPolicy.ts');
    const { AiProviderError } = await import('../lib/ai/types.ts');

    resetModelCooldownsForTesting();
    const modelsTried: string[] = [];

    setDocumentAnalyzerClientForTesting({
      id: 'gemini',
      model: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async analyzeDocument() {
        const res = await executeWithGeminiRetry({
          operationName: 'documents.analyzeDocument',
          primaryModel: 'gemini-4-hydrogen',
          maxAttempts: 4,
          baseDelayMs: 5,
          classifyError: (err) => {
            if (isHighDemand503Error(err)) {
              return new AiProviderError(
                'Document analysis AI model is temporarily experiencing high demand. Please retry shortly.',
                503,
                'AI_UPSTREAM_ERROR',
                true
              );
            }
            return new AiProviderError('Upstream error', 502, 'AI_UPSTREAM_ERROR', true);
          },
          runAttempt: async ({ attempt, model }) => {
            modelsTried.push(model);
            if (attempt <= 2) {
              throw Object.assign(
                new Error('This model is currently experiencing high demand.'),
                { status: 503 }
              );
            }
            return createCleanModelOutput();
          },
        });

        return {
          output: res.value,
          usage: { promptTokens: 100, completionTokens: 60, totalTokens: 160 },
          latencyMs: 15,
          provider: 'gemini',
          model: res.modelUsed,
        };
      },
    });

    const uploadRes = await fetch(`${baseUrl}/api/v1/documents/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: aliceCookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        organizationId: acmeOrgId,
        title: 'High Demand Fallback Test',
        category: 'contract',
        fileName: 'fallback-contract.txt',
        mimeType: 'text/plain',
        textContent: 'Agreement payable Net 30 days from receipt.',
        processMode: 'sync',
      }),
    });

    assert.equal(uploadRes.status, 201);
    const body = await uploadRes.json();
    assert.notEqual(body.document.status, 'failed');
    assert.equal(body.processingJob.status, 'completed');
    assert.equal(body.processingJob.model, 'gemini-3.5-flash-lite');
    assert.deepEqual(modelsTried, [
      'gemini-4-hydrogen',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
  });
});
