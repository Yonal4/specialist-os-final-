import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import { GeminiAiProvider } from '../lib/ai/geminiProvider.ts';
import { setAiProviderForTesting } from '../lib/ai/providerRegistry.ts';
import { AiProviderError, type AiChatRequest, type AiProvider } from '../lib/ai/types.ts';
import { setIdTokenVerifierForTesting } from '../lib/firebase-admin.ts';
import { setOrchestratorModelClientForTesting } from '../lib/orchestrator/planner.ts';
import type { OrchestratorModelClient } from '../lib/orchestrator/types.ts';
import { conversationStore } from '../services/conversationStore.ts';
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

describe('Specialist OS AI Workspace (Step 04)', () => {
  let server: http.Server;
  let baseUrl: string;

  const userAlice = {
    uid: 'user_alice',
    email: 'alice@acme.test',
    email_verified: true,
    name: 'Alice Admin',
    firebase: { sign_in_provider: 'password' },
  };

  const userBob = {
    uid: 'user_bob',
    email: 'bob@acme.test',
    email_verified: true,
    name: 'Bob Member',
    firebase: { sign_in_provider: 'google.com' },
  };

  const unverifiedUser = {
    uid: 'user_unverified',
    email: 'pending@acme.test',
    email_verified: false,
    name: 'Pending User',
    firebase: { sign_in_provider: 'password' },
  };

  before(async () => {
    setIdTokenVerifierForTesting(async (token) => {
      if (token === 'token_alice') return userAlice as never;
      if (token === 'token_bob') return userBob as never;
      if (token === 'token_unverified') return unverifiedUser as never;
      throw new Error('Invalid test token');
    });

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

  beforeEach(() => {
    conversationStore.clearAllForTesting();
    orchestratorStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    sessionStore.clearAllForTesting();
    setAiProviderForTesting(null);
    setOrchestratorModelClientForTesting(null);
  });

  after(async () => {
    setAiProviderForTesting(null);
    setOrchestratorModelClientForTesting(null);
    setIdTokenVerifierForTesting(null);
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('blocks unauthenticated and unverified users from AI Workspace routes', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/ai/conversations`);
    assert.equal(unauthRes.status, 401);

    const unverifiedRes = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
      headers: { Authorization: 'Bearer token_unverified' },
    });
    assert.equal(unverifiedRes.status, 403);

    const usageUnauth = await fetch(`${baseUrl}/api/v1/ai/usage`);
    assert.equal(usageUnauth.status, 401);
  });

  it('enforces user and organization ownership, search, rename, and deletion on conversations', async () => {
    const orgRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Acme Ops',
        industry: 'Logistics',
        companySize: '51-200',
      }),
    });
    const { organization } = await orgRes.json();

    // Add Bob to the same organization; Bob still must NOT see Alice's private conversations
    organizationStore.addMembershipForTesting({
      organizationId: organization.id,
      userId: 'user_bob',
      role: 'member',
      status: 'active',
    });

    const c1Res = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        organizationId: organization.id,
        title: 'Q3 Freight Audit',
      }),
    });
    assert.equal(c1Res.status, 201);
    const { conversation: c1 } = await c1Res.json();

    const c2Res = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        organizationId: organization.id,
        title: 'Vendor Renewal Checklist',
      }),
    });
    assert.equal(c2Res.status, 201);

    // Search filters matching conversation
    const searchRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations?organizationId=${encodeURIComponent(organization.id)}&q=Freight`,
      { headers: { Authorization: 'Bearer token_alice' } }
    );
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.conversations.length, 1);
    assert.equal(searchBody.conversations[0].id, c1.id);

    // Bob cannot read, rename, or delete Alice's conversation even inside same org
    const bobGet = await fetch(`${baseUrl}/api/v1/ai/conversations/${c1.id}`, {
      headers: { Authorization: 'Bearer token_bob' },
    });
    assert.equal(bobGet.status, 403);

    const bobPatch = await fetch(`${baseUrl}/api/v1/ai/conversations/${c1.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer token_bob',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Hijacked' }),
    });
    assert.equal(bobPatch.status, 403);

    const bobDelete = await fetch(`${baseUrl}/api/v1/ai/conversations/${c1.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token_bob' },
    });
    assert.equal(bobDelete.status, 403);

    // Alice renames and deletes conversation
    const renameRes = await fetch(`${baseUrl}/api/v1/ai/conversations/${c1.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Q4 Freight Audit' }),
    });
    assert.equal(renameRes.status, 200);
    assert.equal((await renameRes.json()).conversation.title, 'Q4 Freight Audit');

    const delRes = await fetch(`${baseUrl}/api/v1/ai/conversations/${c1.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(delRes.status, 200);

    const afterGet = await fetch(`${baseUrl}/api/v1/ai/conversations/${c1.id}`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(afterGet.status, 404);
  });

  it('streams AI responses with attachments, tracks usage, supports retry and feedback', async () => {
    let capturedRequest: AiChatRequest | null = null;
    let callCount = 0;

    const testProvider: AiProvider = {
      id: 'test-ai',
      defaultModel: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async streamChat(input, onDelta) {
        callCount += 1;
        capturedRequest = input;
        const chunks =
          callCount === 1
            ? ['Reviewing ', 'attached CSV ', 'for Acme Ops.']
            : ['Regenerated ', 'operational breakdown.'];
        for (const chunk of chunks) {
          onDelta(chunk);
        }
        return {
          provider: 'test-ai',
          model: 'gemini-4-hydrogen',
          text: chunks.join(''),
          usage: {
            promptTokens: 40,
            completionTokens: 25,
            totalTokens: 65,
          },
          latencyMs: 120,
        };
      },
    };
    setAiProviderForTesting(testProvider);

    const orgRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Acme Ops',
        industry: 'Supply Chain',
        companySize: '51-200',
      }),
    });
    const { organization } = await orgRes.json();

    const createConvRes = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ organizationId: organization.id }),
    });
    const { conversation } = await createConvRes.json();
    assert.equal(conversation.title, 'New conversation');

    const csvBase64 = Buffer.from('vendor,amount\nApex,1200', 'utf8').toString('base64');
    const msgRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: 'Summarize vendor spend from this CSV.',
          attachments: [
            {
              name: 'vendors.csv',
              mimeType: 'text/csv',
              sizeBytes: 23,
              base64Data: csvBase64,
            },
          ],
        }),
      }
    );

    assert.equal(msgRes.status, 200);
    assert.match(msgRes.headers.get('content-type') || '', /text\/event-stream/);
    const rawSse = await msgRes.text();
    const events = parseSseBody(rawSse);

    assert.equal(events[0]?.event, 'user_message');
    const deltas = events.filter((e) => e.event === 'delta');
    assert.equal(deltas.length, 3);
    const doneEvent = events.find((e) => e.event === 'done');
    assert.ok(doneEvent);

    const doneData = doneEvent.data as {
      conversation: { title: string; messageCount: number };
      assistantMessage: { id: string; content: string; totalTokens: number };
    };
    assert.equal(
      doneData.conversation.title,
      'Summarize vendor spend from this CSV.'
    );
    assert.equal(doneData.conversation.messageCount, 2);
    assert.equal(
      doneData.assistantMessage.content,
      'Reviewing attached CSV for Acme Ops.'
    );
    assert.equal(doneData.assistantMessage.totalTokens, 65);
    const reqSnapshot = capturedRequest as AiChatRequest | null;
    assert.equal(reqSnapshot?.organizationContext?.name, 'Acme Ops');
    assert.equal(reqSnapshot?.attachments?.[0]?.name, 'vendors.csv');

    // Submit positive feedback
    const feedbackRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages/${doneData.assistantMessage.id}/feedback`,
      {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ feedback: 'up' }),
      }
    );
    assert.equal(feedbackRes.status, 200);
    assert.equal((await feedbackRes.json()).message.feedback, 'up');

    // Retry the assistant response
    const retryRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages/${doneData.assistantMessage.id}/retry`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer token_alice' },
      }
    );
    assert.equal(retryRes.status, 200);
    const retryEvents = parseSseBody(await retryRes.text());
    const retryDone = retryEvents.find((e) => e.event === 'done');
    assert.ok(retryDone);
    const retryDoneData = retryDone.data as {
      assistantMessage: { id: string; content: string };
    };
    assert.equal(
      retryDoneData.assistantMessage.content,
      'Regenerated operational breakdown.'
    );

    // Check usage summary
    const usageRes = await fetch(
      `${baseUrl}/api/v1/ai/usage?organizationId=${encodeURIComponent(organization.id)}`,
      { headers: { Authorization: 'Bearer token_alice' } }
    );
    assert.equal(usageRes.status, 200);
    const { usage } = await usageRes.json();
    assert.equal(usage.totalRequests, 2);
    assert.equal(usage.successfulRequests, 2);
    assert.equal(usage.totalTokens, 130);
    assert.equal(usage.requestsThisMonth, 2);
  });

  it('handles unconfigured API keys and AI timeouts honestly without fake fallback responses', async () => {
    const previousKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'MY_GEMINI_API_KEY';
    try {
      const realProvider = new GeminiAiProvider('gemini-4-hydrogen');
      assert.equal(realProvider.isConfigured(), false);
      setAiProviderForTesting(realProvider);

      const convRes = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Config Check' }),
      });
      const { conversation } = await convRes.json();

      const unconfiguredRes = await fetch(
        `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token_alice',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ content: 'Hello Specialist OS' }),
        }
      );
      const unconfiguredEvents = parseSseBody(await unconfiguredRes.text());
      const errEvent = unconfiguredEvents.find((e) => e.event === 'error');
      assert.ok(errEvent);
      assert.equal(errEvent.data.code, 'AI_PROVIDER_UNCONFIGURED');

      // Now test timeout tracking
      const timeoutProvider: AiProvider = {
        id: 'gemini',
        defaultModel: 'gemini-4-hydrogen',
        isConfigured: () => true,
        async streamChat() {
          throw new AiProviderError(
            'The AI model timed out.',
            504,
            'AI_TIMEOUT',
            true
          );
        },
      };
      setAiProviderForTesting(timeoutProvider);

      const timeoutRes = await fetch(
        `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token_alice',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ content: 'Trigger timeout' }),
        }
      );
      const timeoutEvents = parseSseBody(await timeoutRes.text());
      const timeoutErr = timeoutEvents.find((e) => e.event === 'error');
      assert.ok(timeoutErr);
      assert.equal(timeoutErr.data.code, 'AI_TIMEOUT');

      const usageRes = await fetch(`${baseUrl}/api/v1/ai/usage`, {
        headers: { Authorization: 'Bearer token_alice' },
      });
      const { usage } = await usageRes.json();
      assert.equal(usage.failedRequests, 2);
      assert.equal(usage.successfulRequests, 0);
    } finally {
      if (previousKey === undefined) {
        delete process.env.GEMINI_API_KEY;
      } else {
        process.env.GEMINI_API_KEY = previousKey;
      }
    }
  });

  it('emits stream_reset and completes cleanly when onStreamReset recovers a partial stream interruption', async () => {
    const { executeWithGeminiRetry, isHighDemand503Error, resetModelCooldownsForTesting } =
      await import('../lib/ai/retryPolicy.ts');
    resetModelCooldownsForTesting();

    const recoveringProvider: AiProvider = {
      id: 'gemini',
      defaultModel: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async streamChat(input, onDelta) {
        let emitted = false;
        const res = await executeWithGeminiRetry({
          operationName: 'chat.streamChat',
          primaryModel: 'gemini-4-hydrogen',
          baseDelayMs: 5,
          canRetry: () => Boolean(input.onStreamReset) || !emitted,
          preferFallbackOnRetry: () => emitted,
          onBeforeRetry: ({ previousModel, nextModel }) => {
            if (emitted) {
              emitted = false;
              input.onStreamReset?.({ previousModel, nextModel });
            }
          },
          classifyError: (err) => {
            if (isHighDemand503Error(err)) {
              return new AiProviderError('High demand', 503, 'AI_UPSTREAM_ERROR', true);
            }
            return new AiProviderError('Upstream', 502, 'AI_UPSTREAM_ERROR', true);
          },
          runAttempt: async ({ attempt }) => {
            if (attempt === 1) {
              emitted = true;
              onDelta('Partial checklist...');
              throw Object.assign(new Error('High demand'), { status: 503 });
            }
            emitted = true;
            onDelta('Complete vendor onboarding checklist.');
            return 'Complete vendor onboarding checklist.';
          },
        });

        return {
          provider: 'gemini',
          model: res.modelUsed,
          text: res.value,
          usage: { promptTokens: 20, completionTokens: 15, totalTokens: 35 },
          latencyMs: 25,
        };
      },
    };
    setAiProviderForTesting(recoveringProvider);

    const convRes = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Mid-Stream Recovery Check' }),
    });
    const { conversation } = await convRes.json();

    const msgRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ content: 'Draft a checklist' }),
      }
    );

    assert.equal(msgRes.status, 200);
    const events = parseSseBody(await msgRes.text());
    const resetEvent = events.find((e) => e.event === 'stream_reset');
    const doneEvent = events.find((e) => e.event === 'done');
    const errorEvent = events.find((e) => e.event === 'error');

    assert.ok(resetEvent, 'Expected stream_reset SSE event on mid-stream fallback');
    assert.equal(resetEvent.data.model, 'gemini-3.5-flash-lite');
    assert.equal(errorEvent, undefined);
    assert.ok(doneEvent);
    assert.equal(
      (doneEvent.data.assistantMessage as { content: string; model: string; status: string }).content,
      'Complete vendor onboarding checklist.'
    );
    assert.equal(
      (doneEvent.data.assistantMessage as { model: string }).model,
      'gemini-3.5-flash-lite'
    );
    assert.equal(
      (doneEvent.data.assistantMessage as { status: string }).status,
      'completed'
    );
  });

  it('auto-routes simple questions directly and delegates complex or sensitive tasks to background orchestration', async () => {
    let directCalls = 0;
    let orchestratorPlanCalls = 0;

    setAiProviderForTesting({
      id: 'test-direct',
      defaultModel: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async streamChat(_input, onDelta) {
        directCalls += 1;
        const reply = 'Hello! 2 + 2 equals 4.';
        onDelta(reply);
        return {
          provider: 'test-direct',
          model: 'gemini-4-hydrogen',
          text: reply,
          usage: { promptTokens: 10, completionTokens: 8, totalTokens: 18 },
          latencyMs: 15,
        };
      },
    });

    const mockOrchestratorClient: OrchestratorModelClient = {
      id: 'gemini-orchestrator',
      model: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async planTask() {
        orchestratorPlanCalls += 1;
        return {
          plan: {
            taskTitle: 'Send supplier update email',
            taskUnderstanding: 'Prepare outbound email requiring approval.',
            intentCategory: 'communication_draft',
            intentSummary: 'Draft outbound email for human approval.',
            selectedAgentId: 'business-operations',
            routingRationale: 'Operations handles supplier communications.',
            confidenceScore: 92,
            uncertaintyLevel: 'low',
            uncertaintyReason: '',
            requiresHumanEscalation: true,
            escalationReason: 'Sending an external email requires approval first.',
            sensitiveActionDetected: true,
            steps: [
              {
                title: 'Prepare email for approval',
                description: 'Queue Gmail message for human sign-off.',
                targetAgentId: 'business-operations',
                toolId: 'integration:gmail:send_email',
                toolInput: {
                  to: 'supplier@acme.test',
                  subject: 'Order Update',
                  body: 'Please confirm delivery window.',
                },
              },
            ],
          },
          usage: { promptTokens: 15, completionTokens: 20, totalTokens: 35 },
          latencyMs: 10,
          plannerAttempts: 1,
        };
      },
      async aggregateResult(_input, onDelta) {
        const msg = 'Your email draft is ready and paused for approval before sending.';
        onDelta(msg);
        return {
          summary: msg,
          usage: { promptTokens: 8, completionTokens: 12, totalTokens: 20 },
          latencyMs: 8,
        };
      },
    };
    setOrchestratorModelClientForTesting(mockOrchestratorClient);

    const orgRes = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Acme Ops',
        industry: 'Supply Chain',
        companySize: '51-200',
      }),
    });
    const { organization } = await orgRes.json();

    const convRes = await fetch(`${baseUrl}/api/v1/ai/conversations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ organizationId: organization.id }),
    });
    const { conversation } = await convRes.json();

    // 1. Simple prompt takes fast direct path
    const simpleRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: 'Hi! What is 2 + 2?',
          mode: 'auto',
        }),
      }
    );
    assert.equal(simpleRes.status, 200);
    const simpleEvents = parseSseBody(await simpleRes.text());
    assert.equal(directCalls, 1);
    assert.equal(orchestratorPlanCalls, 0);
    assert.equal(simpleEvents[0]?.data.executionMode, 'direct');
    const simpleDone = simpleEvents.find((e) => e.event === 'done');
    assert.equal(
      (simpleDone?.data.assistantMessage as { content: string }).content,
      'Hello! 2 + 2 equals 4.'
    );

    // 2. Sensitive/complex prompt automatically runs background orchestration with approval gate
    const complexRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conversation.id}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_alice',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: 'Send an email to supplier@acme.test about Order Update.',
          mode: 'auto',
        }),
      }
    );
    assert.equal(complexRes.status, 200);
    const complexEvents = parseSseBody(await complexRes.text());
    assert.equal(directCalls, 1);
    assert.equal(orchestratorPlanCalls, 1);
    assert.equal(complexEvents[0]?.data.executionMode, 'orchestrator');
    const complexDone = complexEvents.find((e) => e.event === 'done');
    assert.ok(complexDone);
    const bundle = complexDone?.data.bundle as {
      task: { status: string; requiresHumanEscalation: boolean; escalationStatus: string };
    };
    assert.equal(bundle.task.status, 'awaiting_approval');
    assert.equal(bundle.task.requiresHumanEscalation, true);
    assert.equal(bundle.task.escalationStatus, 'pending');
  });
});
