import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import zlib from 'node:zlib';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import type { AgentModelClient } from '../lib/agents/types.ts';
import { setAiProviderForTesting } from '../lib/ai/providerRegistry.ts';
import type { AiChatRequest, AiProvider } from '../lib/ai/types.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { extractKnowledgeText } from '../lib/knowledge/extractor.ts';
import { setOrchestratorModelClientForTesting } from '../lib/orchestrator/planner.ts';
import type { OrchestratorModelClient } from '../lib/orchestrator/types.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { setAgentModelClientForTesting } from '../services/agentExecutor.ts';
import { agentStore } from '../services/agentStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { integrationStore } from '../services/integrationStore.ts';
import {
  knowledgeStore,
  resolveConfinedStoragePath,
} from '../services/knowledgeStore.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';

interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

function parseSseBody(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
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

function authedHeaders(cookie: string, includeJson = true): Record<string, string> {
  return includeJson
    ? {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'X-Requested-With': 'XMLHttpRequest',
      }
    : {
        Cookie: cookie,
        'X-Requested-With': 'XMLHttpRequest',
      };
}

function buildFlatePdfBuffer(textLine: string): Buffer {
  const safeText = textLine.replace(/[()\\]/g, '');
  const streamData = zlib.deflateSync(
    Buffer.from(`BT\n/F1 12 Tf\n72 720 Td\n(${safeText}) Tj\nET\n`, 'latin1')
  );
  const parts: Buffer[] = [];
  const offsets: number[] = [0];
  let len = 0;

  const pushStr = (s: string) => {
    const b = Buffer.from(s, 'latin1');
    parts.push(b);
    len += b.length;
  };
  const pushBuf = (b: Buffer) => {
    parts.push(b);
    len += b.length;
  };

  pushStr('%PDF-1.4\n');
  offsets.push(len);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets.push(len);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  offsets.push(len);
  pushStr(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n'
  );
  offsets.push(len);
  pushStr(
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  );
  offsets.push(len);
  pushStr(
    `5 0 obj\n<< /Length ${streamData.length} /Filter /FlateDecode >>\nstream\n`
  );
  pushBuf(streamData);
  pushStr('\nendstream\nendobj\n');

  const xrefPos = len;
  pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  );

  return Buffer.concat(parts);
}

describe('Step 07 — Knowledge Hub', () => {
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
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    setAiProviderForTesting(null);
    setAgentModelClientForTesting(null);
    setOrchestratorModelClientForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setAiProviderForTesting(null);
    setAgentModelClientForTesting(null);
    setOrchestratorModelClientForTesting(null);
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    integrationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    agentStore.clearAllForTesting();
    knowledgeStore.clearAllForTesting();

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
      email: 'olivia@rival.test',
      emailVerified: true,
      displayName: 'Olivia Rival',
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

    const acme = organizationStore.createOrganization('user_alice', {
      name: 'Acme Logistics',
      industry: 'Supply Chain',
      companySize: '51-200',
    });
    acmeOrgId = acme.organization.id;

    const rival = organizationStore.createOrganization('user_outsider', {
      name: 'Rival Freight',
      industry: 'Logistics',
      companySize: '11-50',
    });
    rivalOrgId = rival.organization.id;
  });

  it('enforces auth, email verification, personal-scope rejection, and path confinement', async () => {
    const unauth = await fetch(
      `${baseUrl}/api/v1/knowledge/overview?organizationId=${acmeOrgId}`
    );
    assert.equal(unauth.status, 401);

    const unverified = await fetch(
      `${baseUrl}/api/v1/knowledge/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: unverifiedCookie } }
    );
    assert.equal(unverified.status, 403);

    const personalScope = await fetch(
      `${baseUrl}/api/v1/knowledge/overview?organizationId=personal`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(personalScope.status, 400);

    const storageRoot = path.resolve('/tmp/sos-knowledge-test');
    assert.ok(
      resolveConfinedStoragePath(storageRoot, 'org_1/ksrc_1_policy.md').startsWith(
        storageRoot
      )
    );
    assert.throws(() =>
      resolveConfinedStoragePath(storageRoot, '../etc/passwd')
    );
    assert.throws(() =>
      resolveConfinedStoragePath(storageRoot, '/etc/passwd')
    );
    assert.throws(() =>
      resolveConfinedStoragePath(storageRoot, 'org_1/file\0.txt')
    );
  });

  it('handles collections CRUD, duplicate check, archive/restore, and non-empty delete guard', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/knowledge/collections`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'Vendor SLAs',
        description: 'Approved supplier agreements and escalation timelines',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { collection: { id: string; name: string } };
    const colId = created.collection.id;

    const dupRes = await fetch(`${baseUrl}/api/v1/knowledge/collections`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'vendor slas',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Upload a source inside this collection so non-empty guard can be verified
    const uploadRes = await fetch(`${baseUrl}/api/v1/knowledge/sources/upload`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        collectionId: colId,
        title: 'SLA Escalation Matrix',
        fileName: 'sla-matrix.md',
        mimeType: 'text/markdown',
        textContent: '# SLA Matrix\nTier 1 outages require 15 minute escalation.',
      }),
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as { source: { id: string } };

    // Deleting non-empty collection must fail cleanly with 409
    const blockedDelete = await fetch(
      `${baseUrl}/api/v1/knowledge/collections/${colId}?organizationId=${acmeOrgId}`,
      { method: 'DELETE', headers: authedHeaders(aliceCookie, false) }
    );
    assert.equal(blockedDelete.status, 409);

    // Update name and archive
    const patchRes = await fetch(
      `${baseUrl}/api/v1/knowledge/collections/${colId}`,
      {
        method: 'PATCH',
        headers: authedHeaders(aliceCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          name: 'Supplier SLAs',
          status: 'archived',
        }),
      }
    );
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      collection: { name: string; status: string };
    };
    assert.equal(patched.collection.name, 'Supplier SLAs');
    assert.equal(patched.collection.status, 'archived');

    // Delete source first, then collection deletes cleanly
    const delSrc = await fetch(
      `${baseUrl}/api/v1/knowledge/sources/${uploaded.source.id}?organizationId=${acmeOrgId}`,
      { method: 'DELETE', headers: authedHeaders(aliceCookie, false) }
    );
    assert.equal(delSrc.status, 200);

    const delCol = await fetch(
      `${baseUrl}/api/v1/knowledge/collections/${colId}?organizationId=${acmeOrgId}`,
      { method: 'DELETE', headers: authedHeaders(aliceCookie, false) }
    );
    assert.equal(delCol.status, 200);
  });

  it('never fakes indexing for pending or unparseable binary/PDF files and excludes non-indexed/archived sources from search', async () => {
    const colRes = await fetch(`${baseUrl}/api/v1/knowledge/collections`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'Finance & Compliance',
      }),
    });
    const { collection } = (await colRes.json()) as { collection: { id: string } };

    // 1. Upload indexed markdown guide
    const goodRes = await fetch(`${baseUrl}/api/v1/knowledge/sources/upload`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        collectionId: collection.id,
        title: 'Expense Reimbursement Policy',
        description: 'Travel meal caps and receipt verification rules.',
        tags: ['finance', 'expenses'],
        fileName: 'expense-policy.md',
        mimeType: 'text/markdown',
        textContent:
          'Employees must submit itemized receipts within 14 days. International hotel cap is $280 per night under policy FIN-402.',
        processImmediately: true,
      }),
    });
    assert.equal(goodRes.status, 201);
    const goodPayload = (await goodRes.json()) as {
      source: { id: string; processingStatus: string; chunkCount: number };
      processingJob: { status: string; stage: string };
    };
    assert.equal(goodPayload.source.processingStatus, 'indexed');
    assert.ok(goodPayload.source.chunkCount >= 1);
    assert.equal(goodPayload.processingJob.status, 'completed');

    // 2. Upload compressed/binary PDF with no plain-text operators -> MUST fail honestly
    const fakeCompressedPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Length 24 /Filter /FlateDecode >>\nstream\n\x78\x9c\x01\x02\x03\x04\x05\nendstream\nendobj\n%%EOF',
      'latin1'
    ).toString('base64');

    const pdfRes = await fetch(`${baseUrl}/api/v1/knowledge/sources/upload`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        collectionId: collection.id,
        title: 'Scanned Contract FIN-402',
        fileName: 'scanned-contract.pdf',
        mimeType: 'application/pdf',
        base64Data: fakeCompressedPdf,
        processImmediately: true,
      }),
    });
    assert.equal(pdfRes.status, 201);
    const pdfPayload = (await pdfRes.json()) as {
      source: { processingStatus: string; chunkCount: number; errorMessage: string };
      processingJob: { status: string; stage: string };
      chunks: unknown[];
    };
    assert.equal(pdfPayload.source.processingStatus, 'failed');
    assert.equal(pdfPayload.source.chunkCount, 0);
    assert.equal(pdfPayload.chunks.length, 0);
    assert.equal(pdfPayload.processingJob.status, 'failed');
    assert.match(pdfPayload.source.errorMessage, /Document Intelligence|extract/i);

    // Also verify real FlateDecode PDF extracts cleanly
    const flatePdf = buildFlatePdfBuffer(
      'Approved Supplier Policy SUP-900 requires signed invoice verification.'
    );
    const flateExtract = await extractKnowledgeText({
      buffer: flatePdf,
      mimeType: 'application/pdf',
      fileName: 'supplier-policy.pdf',
    });
    assert.equal(flateExtract.ok, true);
    assert.match(flateExtract.text, /SUP-900/);

    // Also verify PNG binary fails honestly
    const imgExtract = await extractKnowledgeText({
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mimeType: 'image/png',
      fileName: 'diagram.png',
    });
    assert.equal(imgExtract.ok, false);

    // 3. Upload queued source with processImmediately: false -> stays pending & excluded
    const pendingRes = await fetch(`${baseUrl}/api/v1/knowledge/sources/upload`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        collectionId: collection.id,
        title: 'Pending FIN-402 Addendum',
        fileName: 'pending-addendum.txt',
        mimeType: 'text/plain',
        textContent: 'FIN-402 addendum allows $320 hotel rate in Tokyo.',
        processImmediately: false,
      }),
    });
    assert.equal(pendingRes.status, 201);
    const pendingPayload = (await pendingRes.json()) as {
      source: { id: string; processingStatus: string; chunkCount: number };
    };
    assert.equal(pendingPayload.source.processingStatus, 'pending');
    assert.equal(pendingPayload.source.chunkCount, 0);

    // Search for "FIN-402" must return ONLY the indexed Expense Policy, excluding failed PDF and pending addendum
    const search1 = await fetch(
      `${baseUrl}/api/v1/knowledge/search?organizationId=${acmeOrgId}&q=FIN-402`,
      { headers: { Cookie: aliceCookie } }
    );
    assert.equal(search1.status, 200);
    const searchBody1 = (await search1.json()) as {
      hits: Array<{ sourceId: string; sourceTitle: string }>;
      indexedSourceCount: number;
      pendingOrFailedExcludedCount: number;
    };
    assert.equal(searchBody1.indexedSourceCount, 1);
    assert.equal(searchBody1.pendingOrFailedExcludedCount, 2);
    assert.equal(searchBody1.hits.length, 1);
    assert.equal(searchBody1.hits[0]?.sourceId, goodPayload.source.id);

    // Reprocess pending addendum -> now indexed and searchable!
    const reprocessRes = await fetch(
      `${baseUrl}/api/v1/knowledge/sources/${pendingPayload.source.id}/reprocess`,
      {
        method: 'POST',
        headers: authedHeaders(aliceCookie),
        body: JSON.stringify({ organizationId: acmeOrgId }),
      }
    );
    assert.equal(reprocessRes.status, 200);
    const reprocessed = (await reprocessRes.json()) as {
      source: { processingStatus: string; chunkCount: number };
    };
    assert.equal(reprocessed.source.processingStatus, 'indexed');
    assert.ok(reprocessed.source.chunkCount >= 1);

    // Search for "Tokyo" now returns Pending FIN-402 Addendum
    const search2 = await fetch(
      `${baseUrl}/api/v1/knowledge/search?organizationId=${acmeOrgId}&q=Tokyo`,
      { headers: { Cookie: aliceCookie } }
    );
    const searchBody2 = (await search2.json()) as {
      hits: Array<{ sourceId: string }>;
    };
    assert.equal(searchBody2.hits.length, 1);
    assert.equal(searchBody2.hits[0]?.sourceId, pendingPayload.source.id);

    // Archive Expense Policy -> excluded from search immediately
    await fetch(
      `${baseUrl}/api/v1/knowledge/sources/${goodPayload.source.id}`,
      {
        method: 'PATCH',
        headers: authedHeaders(aliceCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          status: 'archived',
        }),
      }
    );

    const search3 = await fetch(
      `${baseUrl}/api/v1/knowledge/search?organizationId=${acmeOrgId}&q=itemized+receipts`,
      { headers: { Cookie: aliceCookie } }
    );
    const searchBody3 = (await search3.json()) as { hits: unknown[] };
    assert.equal(searchBody3.hits.length, 0);
  });

  it('enforces strict cross-organization tenant isolation across REST and retrieval endpoints', async () => {
    const colRes = await fetch(`${baseUrl}/api/v1/knowledge/collections`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        name: 'Acme Secret Pricing',
      }),
    });
    const { collection } = (await colRes.json()) as { collection: { id: string } };

    const upRes = await fetch(`${baseUrl}/api/v1/knowledge/sources/upload`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        collectionId: collection.id,
        title: 'Acme Wholesale Discount Code OMEGA-99',
        fileName: 'omega99.txt',
        mimeType: 'text/plain',
        textContent: 'Wholesale customers receive 22% discount using OMEGA-99.',
      }),
    });
    const { source } = (await upRes.json()) as { source: { id: string } };

    // Outsider querying Acme's organizationId is rejected
    const crossOverview = await fetch(
      `${baseUrl}/api/v1/knowledge/overview?organizationId=${acmeOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(crossOverview.status, 403);

    const crossSource = await fetch(
      `${baseUrl}/api/v1/knowledge/sources/${source.id}?organizationId=${acmeOrgId}`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(crossSource.status, 403);

    // Outsider querying their own Rival org sees zero Acme hits
    const rivalSearch = await fetch(
      `${baseUrl}/api/v1/knowledge/search?organizationId=${rivalOrgId}&q=OMEGA-99`,
      { headers: { Cookie: outsiderCookie } }
    );
    assert.equal(rivalSearch.status, 200);
    const rivalData = (await rivalSearch.json()) as { hits: unknown[] };
    assert.equal(rivalData.hits.length, 0);
  });

  it('injects authorized Knowledge Hub citations into AI Workspace, Orchestrator, and Specialist Agents without cross-tenant leakage', async () => {
    // Seed Acme Knowledge Hub
    const acmeCol = knowledgeStore.createCollection({
      organizationId: acmeOrgId,
      userId: 'user_alice',
      name: 'Operations Playbooks',
      description: 'Core freight SOPs',
    });
    await knowledgeStore.uploadSource({
      organizationId: acmeOrgId,
      userId: 'user_alice',
      collectionId: acmeCol.id,
      title: 'Cold Chain Return SOP',
      fileName: 'cold-chain-sop.md',
      mimeType: 'text/markdown',
      contentBuffer: Buffer.from(
        'Cold Chain Return SOP: Damaged refrigerated shipments over $500 must be quarantined within 4 hours under code COLD-500.',
        'utf8'
      ),
      processImmediately: true,
    });

    // Seed Rival org with a competing secret that must never leak to Alice
    const rivalCol = knowledgeStore.createCollection({
      organizationId: rivalOrgId,
      userId: 'user_outsider',
      name: 'Rival Playbooks',
    });
    await knowledgeStore.uploadSource({
      organizationId: rivalOrgId,
      userId: 'user_outsider',
      collectionId: rivalCol.id,
      title: 'Rival Secret Cold Chain',
      fileName: 'rival.md',
      mimeType: 'text/markdown',
      contentBuffer: Buffer.from(
        'Rival secret quarantine protocol RIVAL-9999 for refrigerated shipments.',
        'utf8'
      ),
      processImmediately: true,
    });

    // 1. Direct AI Workspace chat
    let capturedPromptCitations = 0;
    const mockAiProvider: AiProvider = {
      id: 'mock-gemini',
      defaultModel: 'gemini-test',
      isConfigured: () => true,
      async streamChat(input: AiChatRequest, onDelta) {
        capturedPromptCitations = input.knowledgeContext?.length || 0;
        for (const c of input.knowledgeContext || []) {
          assert.notEqual(c.sourceTitle, 'Rival Secret Cold Chain');
        }
        const text = 'Follow COLD-500: quarantine refrigerated shipments within 4 hours.';
        onDelta(text);
        return {
          provider: 'mock-gemini',
          model: 'gemini-test',
          text,
          usage: {
            promptTokens: 20,
            completionTokens: 12,
            totalTokens: 32,
          },
          latencyMs: 5,
        };
      },
    };
    setAiProviderForTesting(mockAiProvider);

    const convRes = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({ organizationId: acmeOrgId, title: 'Cold Chain Check' }),
    });
    assert.equal(convRes.status, 201);
    const { conversation } = (await convRes.json()) as { conversation: { id: string } };

    const msgRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages`,
      {
        method: 'POST',
        headers: authedHeaders(aliceCookie),
        body: JSON.stringify({
          content: 'What is our cold chain refrigerated quarantine SOP?',
        }),
      }
    );
    assert.equal(msgRes.status, 200);
    const sseRaw = await msgRes.text();
    const sseEvents = parseSseBody(sseRaw);
    const doneEvent = sseEvents.find((e) => e.event === 'done');
    assert.ok(doneEvent);
    assert.equal(capturedPromptCitations, 1);

    const assistantMsg = doneEvent.data.assistantMessage as {
      citations?: Array<{ sourceTitle: string; collectionName: string }>;
    };
    assert.ok(Array.isArray(assistantMsg.citations) && assistantMsg.citations.length === 1);
    assert.equal(assistantMsg.citations[0]?.sourceTitle, 'Cold Chain Return SOP');
    assert.equal(assistantMsg.citations[0]?.collectionName, 'Operations Playbooks');

    // 2. Specialist Agent using controlled knowledge:search tool
    let capturedToolContext = '';
    const mockAgentClient: AgentModelClient = {
      id: 'mock-agent',
      model: 'gemini-test',
      isConfigured: () => true,
      async executeAgent(request) {
        capturedToolContext = request.toolContextNotes.join('\n');
        return {
          structuredOutput: {
            summary: 'Verified Cold Chain Return SOP requires 4-hour quarantine under COLD-500.',
            documentType: 'Operations SOP',
            keyFindings: ['4-hour quarantine threshold above $500 [Source: "Cold Chain Return SOP"]'],
            risksAndGaps: ['Ensure temperature log is attached to quarantine report'],
            recommendedActions: ['Log quarantine event in operations portal.'],
            confidenceScore: 95,
            requiresHumanApproval: false,
            approvalReason: '',
          },
          usage: {
            promptTokens: 30,
            completionTokens: 20,
            totalTokens: 50,
          },
          latencyMs: 6,
        };
      },
    };
    setAgentModelClientForTesting(mockAgentClient);

    const execRes = await fetch(
      `${baseUrl}/api/v1/agents/document-analysis/execute`,
      {
        method: 'POST',
        headers: authedHeaders(aliceCookie),
        body: JSON.stringify({
          organizationId: acmeOrgId,
          prompt: 'Check refrigerated shipment quarantine code COLD-500',
          requestedTools: ['knowledge:search'],
        }),
      }
    );
    assert.equal(execRes.status, 200);
    const execPayload = (await execRes.json()) as {
      execution: { status: string; toolsUsed: string[]; outputSummary: string };
    };
    assert.equal(execPayload.execution.status, 'completed');
    assert.ok(execPayload.execution.toolsUsed.includes('knowledge:search'));
    assert.match(capturedToolContext, /Cold Chain Return SOP/);
    assert.doesNotMatch(capturedToolContext, /RIVAL-9999/);

    // 3. Orchestrator step with knowledge:search
    const mockOrchestratorClient: OrchestratorModelClient = {
      id: 'mock-orch',
      model: 'gemini-test',
      isConfigured: () => true,
      async planTask() {
        return {
          plan: {
            taskTitle: 'Cold Chain Policy Lookup',
            taskUnderstanding: 'Look up company cold chain quarantine SOP in Knowledge Hub.',
            intentCategory: 'document_review',
            intentSummary: 'Look up company cold chain quarantine SOP in Knowledge Hub.',
            selectedAgentId: 'document-analysis',
            routingRationale: 'Needs company policy verification from Knowledge Hub.',
            confidenceScore: 92,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: false,
            escalationReason: '',
            sensitiveActionDetected: false,
            steps: [
              {
                title: 'Search Knowledge Hub for cold chain policy',
                description: 'Retrieve verified SOP passages',
                targetAgentId: 'document-analysis',
                toolId: 'knowledge:search',
                toolInput: { query: 'cold chain quarantine refrigerated' },
              },
            ],
          },
          usage: {
            promptTokens: 15,
            completionTokens: 20,
            totalTokens: 35,
          },
          latencyMs: 5,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(_input, onDelta) {
        const summary = 'Per Cold Chain Return SOP, quarantine within 4 hours.';
        onDelta(summary);
        return {
          summary,
          usage: {
            promptTokens: 25,
            completionTokens: 12,
            totalTokens: 37,
          },
          latencyMs: 5,
        };
      },
    };
    setOrchestratorModelClientForTesting(mockOrchestratorClient);

    const orchRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: authedHeaders(aliceCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        conversationId: conversation.id,
        prompt: 'What does our Cold Chain Return SOP say about refrigerated shipments?',
        stream: false,
      }),
    });
    assert.equal(orchRes.status, 200);
    const orchBody = (await orchRes.json()) as {
      bundle: {
        task: { status: string };
        steps: Array<{ toolId: string; status: string; outputSummary: string }>;
      };
      assistantMessage: { citations?: Array<{ sourceTitle: string }> };
    };
    assert.equal(orchBody.bundle.task.status, 'completed');
    assert.equal(orchBody.bundle.steps[0]?.toolId, 'knowledge:search');
    assert.equal(orchBody.bundle.steps[0]?.status, 'completed');
    assert.match(orchBody.bundle.steps[0]?.outputSummary || '', /Cold Chain Return SOP/);
    assert.ok(
      orchBody.assistantMessage.citations?.some(
        (c) => c.sourceTitle === 'Cold Chain Return SOP'
      )
    );
  });
});
