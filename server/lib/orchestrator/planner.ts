import { GoogleGenAI, Type, type Schema } from '@google/genai';
import { env } from '../../config/env.ts';
import { executeWithGeminiRetry, isHighDemand503Error } from '../ai/retryPolicy.ts';
import { AiProviderError, type AiUsageMetrics } from '../ai/types.ts';
import {
  CONTROLLED_TOOL_CATALOG,
  SPECIALIST_TARGET_CATALOG,
} from './registry.ts';
import {
  CONTROLLED_TOOL_IDS,
  ORCHESTRATOR_INTENT_CATEGORIES,
  SPECIALIST_TARGET_IDS,
  orchestratorPlanSchema,
  type OrchestratorAggregationInput,
  type OrchestratorModelClient,
  type OrchestratorPlanOutput,
  type OrchestratorPlanRequest,
} from './types.ts';

const PLACEHOLDER_KEYS = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'YOUR_API_KEY',
  'REPLACE_ME',
]);

function getConfiguredApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY ?? env.GEMINI_API_KEY ?? '').trim();
  if (!raw || PLACEHOLDER_KEYS.has(raw)) {
    return null;
  }
  return raw;
}

const PLANNER_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    taskTitle: {
      type: Type.STRING,
      description: 'Short clear task title under 80 characters.',
    },
    taskUnderstanding: {
      type: Type.STRING,
      description: 'Concise 1-2 sentence interpretation of what the employee wants.',
    },
    intentCategory: {
      type: Type.STRING,
      enum: [...ORCHESTRATOR_INTENT_CATEGORIES],
    },
    intentSummary: {
      type: Type.STRING,
      description: 'Brief classification summary explaining intent and operational domain.',
    },
    selectedAgentId: {
      type: Type.STRING,
      enum: [...SPECIALIST_TARGET_IDS],
    },
    routingRationale: {
      type: Type.STRING,
      description: 'Why this primary specialist routing target was selected.',
    },
    confidenceScore: {
      type: Type.INTEGER,
      description: '0-100 confidence score in understanding and safe routing.',
    },
    uncertaintyLevel: {
      type: Type.STRING,
      enum: ['low', 'medium', 'high'],
    },
    uncertaintyReason: {
      type: Type.STRING,
      description: 'Any ambiguity, missing parameters, or gaps causing uncertainty.',
    },
    requiresHumanEscalation: {
      type: Type.BOOLEAN,
      description:
        'True if sensitive/irreversible action, missing approval, legal/financial risk, high uncertainty, or confidence < 65.',
    },
    escalationReason: {
      type: Type.STRING,
      description: 'Plain-language reason human review or approval is needed.',
    },
    sensitiveActionDetected: {
      type: Type.BOOLEAN,
      description:
        'True if the request asks for outbound email, Slack broadcast, deletion, purchase/payment, or external write.',
    },
    steps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          targetAgentId: {
            type: Type.STRING,
            enum: [...SPECIALIST_TARGET_IDS],
          },
          toolId: {
            type: Type.STRING,
            enum: [...CONTROLLED_TOOL_IDS],
          },
          toolInput: {
            type: Type.OBJECT,
            properties: {
              to: { type: Type.STRING },
              subject: { type: Type.STRING },
              body: { type: Type.STRING },
              channel: { type: Type.STRING },
              text: { type: Type.STRING },
              query: { type: Type.STRING },
              trackingNumber: { type: Type.STRING },
            },
          },
        },
        required: ['title', 'description', 'targetAgentId', 'toolId'],
      },
    },
  },
  required: [
    'taskTitle',
    'taskUnderstanding',
    'intentCategory',
    'intentSummary',
    'selectedAgentId',
    'routingRationale',
    'confidenceScore',
    'uncertaintyLevel',
    'uncertaintyReason',
    'requiresHumanEscalation',
    'escalationReason',
    'sensitiveActionDetected',
    'steps',
  ],
};

function buildPlannerSystemInstruction(input: OrchestratorPlanRequest): string {
  const primaryAgents = SPECIALIST_TARGET_CATALOG.filter((s) =>
    [
      'document-analysis',
      'business-research',
      'data-extraction',
      'compliance-checking',
      'business-operations',
    ].includes(s.id)
  );
  const specialistCatalogText = primaryAgents
    .map(
      (s) =>
        `- ${s.id} (${s.label}): ${s.description} [Allowed tools: ${s.allowedTools.join(', ')}] [implemented=true]`
    )
    .join('\n');

  const toolCatalogText = CONTROLLED_TOOL_CATALOG.map(
    (t) => `- ${t.id} [risk=${t.riskLevel}, approval=${t.requiresApproval}]: ${t.description}`
  ).join('\n');

  const connectedText =
    input.connectedIntegrations.length > 0
      ? input.connectedIntegrations
          .map((c) => `- ${c.providerId} (${c.name}): status=${c.status}`)
          .join('\n')
      : 'None connected or personal workspace scope.';

  const orgText = input.organizationContext
    ? `Organization: ${input.organizationContext.name} | Industry: ${input.organizationContext.industry || 'General'} | Country: ${input.organizationContext.country || 'N/A'} | Currency: ${input.organizationContext.currency || 'USD'}`
    : 'Personal workspace scope (no organization selected).';

  return [
    'You are the Central AI Orchestrator of Specialist OS.',
    'Your role is strictly limited to: task understanding, intent classification, task decomposition (1 to 5 steps), specialist agent selection & routing, controlled tool selection, uncertainty/confidence estimation, and human escalation detection.',
    '',
    'CRITICAL GOVERNANCE RULES:',
    '1. NEVER invent or claim completed actions. You only produce a structured execution plan.',
    '2. Specialist Agents ARE active (`document-analysis`, `business-research`, `data-extraction`, `compliance-checking`, `business-operations`). Route domain work to the matching primary Specialist Agent and schedule `specialist:invoke_agent` when specialist execution is needed (prefer the 5 primary IDs over legacy aliases).',
    '3. Hub-and-spoke only: do NOT plan agent-to-agent delegation loops.',
    '4. Only assign a tool to a `targetAgentId` if that tool is in that target’s Allowed tools list.',
    '5. If an employee asks to send an email (`integration:gmail:send_email`), post a Slack message (`integration:slack:post_message`), delete records, approve payouts/transfers, or execute any irreversible action, you MUST set `sensitiveActionDetected: true` and `requiresHumanEscalation: true` with a clear `escalationReason`.',
    '6. If the request is ambiguous, lacks key parameters (such as a DHL tracking number or email recipient), or requires specialist human judgment, lower `confidenceScore` below 65, set `uncertaintyLevel` to `high`, and set `requiresHumanEscalation: true`.',
    '7. Keep context strictly scoped to the active tenant context below.',
    '',
    `ACTIVE TENANT CONTEXT: ${orgText} | User role: ${input.userRole}`,
    '',
    'CONNECTED INTEGRATIONS:',
    connectedText,
    '',
    'GOVERNED SPECIALIST AGENTS:',
    specialistCatalogText,
    '',
    'CONTROLLED TOOL CATALOG:',
    toolCatalogText,
  ].join('\n');
}

function buildAggregationSystemInstruction(input: OrchestratorAggregationInput): string {
  const orgName = input.organizationContext?.name || 'Personal Workspace';
  return [
    'You are Specialist OS, an AI assistant helping an employee with their business request.',
    `Active workspace: ${orgName}.`,
    '',
    'STRICT TRUTHFULNESS & COMMUNICATION RULES:',
    '1. Base your response ONLY on the verified findings, tool outputs, and completed analyses provided below.',
    '2. NEVER claim, imply, or pretend that any external action succeeded if its step status is `awaiting_approval`, `failed`, or `skipped`.',
    '3. Combine all verified specialist findings into one cohesive, clear, actionable answer rather than listing raw system steps.',
    '4. When Knowledge Hub citations (`[Source: ...]`) appear in verified step outputs, preserve and cite the exact source title cleanly; never fabricate Knowledge Hub sources or claim unindexed files were read.',
    '5. If human approval or review is needed (`awaiting_approval` or `escalated`), explain clearly in plain language why the action is paused for authorization and what needs to be reviewed.',
    '6. Do NOT expose internal technical jargon such as "Central AI Orchestrator", raw tool IDs, internal step statuses, or routing confidence percentages. Write naturally for a business user in clean markdown.',
  ].join('\n');
}

function classifyGeminiError(
  err: unknown,
  timedOut: boolean,
  externalAborted = false
): AiProviderError {
  if (err instanceof AiProviderError) {
    return err;
  }
  if (timedOut) {
    return new AiProviderError(
      'The AI Orchestrator timed out while contacting the model. Please retry.',
      504,
      'AI_TIMEOUT',
      true
    );
  }
  if (externalAborted) {
    return new AiProviderError(
      'Orchestration request was cancelled before completion.',
      499,
      'AI_REQUEST_ABORTED',
      false
    );
  }
  const message = err instanceof Error ? err.message : String(err);
  const status =
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;

  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(message)) {
    return new AiProviderError(
      'AI Orchestrator rate limit reached. Please retry shortly.',
      429,
      'AI_RATE_LIMITED',
      true
    );
  }
  if (status === 400 || /invalid argument|unsupported/i.test(message)) {
    return new AiProviderError(
      'The orchestration request or attachment could not be processed. Check your input and try again.',
      400,
      'AI_INVALID_REQUEST',
      false
    );
  }
  if (status === 401 || status === 403 || /api key not valid|unauthorized/i.test(message)) {
    return new AiProviderError(
      'Server AI credentials are invalid or unauthorized.',
      503,
      'AI_PROVIDER_UNCONFIGURED',
      false
    );
  }
  if (isHighDemand503Error(err)) {
    return new AiProviderError(
      'The AI Orchestrator model is temporarily experiencing high demand. Please retry shortly.',
      503,
      'AI_UPSTREAM_ERROR',
      true
    );
  }
  return new AiProviderError(
    'AI Orchestrator could not generate a valid response. Please retry.',
    502,
    'AI_UPSTREAM_ERROR',
    true
  );
}

export class GeminiOrchestratorModelClient implements OrchestratorModelClient {
  public readonly id = 'gemini-orchestrator';
  public readonly model: string;

  constructor(model = env.AI_MODEL) {
    this.model = model || 'gemini-4-hydrogen';
  }

  isConfigured(): boolean {
    return getConfiguredApiKey() !== null;
  }

  async planTask(
    input: OrchestratorPlanRequest,
    externalSignal?: AbortSignal
  ): Promise<{
    plan: OrchestratorPlanOutput;
    usage: AiUsageMetrics;
    latencyMs: number;
    plannerAttempts: number;
  }> {
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      throw new AiProviderError(
        'AI Orchestrator requires GEMINI_API_KEY on the server to analyze and route requests.',
        503,
        'AI_PROVIDER_UNCONFIGURED',
        false
      );
    }

    const startedAt = Date.now();
    let correctiveFeedback = input.correctiveFeedback || '';
    const cumulativeUsage: AiUsageMetrics = {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    };

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const historySummary = (input.conversationHistory || [])
      .slice(-6)
      .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'Employee'}: ${m.content.slice(0, 500)}`)
      .join('\n');

    const attachmentsNote =
      input.attachments && input.attachments.length > 0
        ? `\nAttached files: ${input.attachments
            .map((a) => `${a.name} (${a.mimeType}, ${a.sizeBytes} bytes)`)
            .join(', ')}`
        : '';

    const { value: plan, attempts } = await executeWithGeminiRetry({
      operationName: 'orchestrator.planTask',
      primaryModel: this.model,
      maxAttempts: 4,
      timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
      externalSignal,
      classifyError: classifyGeminiError,
      runAttempt: async ({ model, signal }) => {
        const userBlock = [
          historySummary ? `Recent conversation context:\n${historySummary}\n` : '',
          `Current employee request:\n${input.userPrompt}${attachmentsNote}`,
          correctiveFeedback ? `\nCorrection from validation: ${correctiveFeedback}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: userBlock }] }],
          config: {
            systemInstruction: buildPlannerSystemInstruction(input),
            responseMimeType: 'application/json',
            responseSchema: PLANNER_RESPONSE_SCHEMA,
            abortSignal: signal,
          },
        });

        cumulativeUsage.promptTokens += response.usageMetadata?.promptTokenCount ?? 0;
        cumulativeUsage.completionTokens += response.usageMetadata?.candidatesTokenCount ?? 0;
        cumulativeUsage.totalTokens += response.usageMetadata?.totalTokenCount ?? 0;

        const rawText = (response.text || '').trim();
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          correctiveFeedback = 'Previous output was not valid JSON. Return strictly valid JSON.';
          throw new AiProviderError(
            'Orchestrator model returned non-JSON planning output.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        const validated = orchestratorPlanSchema.safeParse(parsedJson);
        if (!validated.success) {
          const issues = validated.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ');
          correctiveFeedback = `Previous plan failed strict schema validation (${issues}). Return strictly valid fields matching the schema.`;
          throw new AiProviderError(
            'Orchestrator model output failed structural validation.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        return validated.data;
      },
    });

    return {
      plan,
      usage: cumulativeUsage,
      latencyMs: Date.now() - startedAt,
      plannerAttempts: attempts,
    };
  }

  async aggregateResult(
    input: OrchestratorAggregationInput,
    onDelta: (deltaText: string) => void,
    externalSignal?: AbortSignal
  ): Promise<{
    summary: string;
    usage: AiUsageMetrics;
    latencyMs: number;
  }> {
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      throw new AiProviderError(
        'AI Orchestrator requires GEMINI_API_KEY on the server to synthesize results.',
        503,
        'AI_PROVIDER_UNCONFIGURED',
        false
      );
    }

    const startedAt = Date.now();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const verifiedStepsText = input.steps
      .map(
        (s) =>
          `Step ${s.stepIndex + 1}: ${s.title}\n- Target Agent: ${s.targetAgentLabel}\n- Tool: ${s.toolId} (risk=${s.riskLevel}, permission=${s.permissionStatus})\n- Status: ${s.status}\n- Output: ${s.outputSummary || '(none)'}\n- Error: ${s.errorMessage || '(none)'}`
      )
      .join('\n\n');

    const prompt = [
      `Original Employee Request: ${input.task.userPrompt}`,
      `Task Understanding: ${input.task.intentSummary}`,
      `Intent Category: ${input.task.intentCategory}`,
      `Primary Routed Specialist Target: ${input.task.selectedAgentLabel}`,
      `Confidence: ${input.task.confidenceScore}% | Uncertainty: ${input.task.uncertaintyLevel} (${input.task.uncertaintyReason || 'none'})`,
      `Human Escalation Required: ${input.task.requiresHumanEscalation ? `YES (${input.task.escalationReason})` : 'NO'}`,
      `Task Status: ${input.task.status}`,
      '',
      'VERIFIED EXECUTION STEPS:',
      verifiedStepsText,
      '',
      'Write a helpful, accurate summary for the employee based strictly on the verified step outputs above.',
    ].join('\n');

    let emittedAnyDeltaWithoutReset = false;
    let emittedInCurrentAttempt = false;

    const { value } = await executeWithGeminiRetry({
      operationName: 'orchestrator.aggregateResult',
      primaryModel: this.model,
      maxAttempts: 4,
      timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
      externalSignal,
      canRetry: () => Boolean(input.onStreamReset) || !emittedAnyDeltaWithoutReset,
      preferFallbackOnRetry: () => emittedInCurrentAttempt,
      onBeforeRetry: ({ previousModel, nextModel }) => {
        if (emittedAnyDeltaWithoutReset) {
          emittedAnyDeltaWithoutReset = false;
          input.onStreamReset?.({ previousModel, nextModel });
        }
      },
      classifyError: classifyGeminiError,
      runAttempt: async ({ model, signal }) => {
        emittedInCurrentAttempt = false;
        const stream = await ai.models.generateContentStream({
          model,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            systemInstruction: buildAggregationSystemInstruction(input),
            abortSignal: signal,
          },
        });

        let fullText = '';
        const usage: AiUsageMetrics = {
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
        };

        for await (const chunk of stream) {
          if (signal.aborted) break;
          const delta = chunk.text || '';
          if (delta) {
            emittedInCurrentAttempt = true;
            emittedAnyDeltaWithoutReset = true;
            fullText += delta;
            onDelta(delta);
          }
          if (chunk.usageMetadata) {
            usage.promptTokens = chunk.usageMetadata.promptTokenCount ?? usage.promptTokens;
            usage.completionTokens =
              chunk.usageMetadata.candidatesTokenCount ?? usage.completionTokens;
            usage.totalTokens =
              chunk.usageMetadata.totalTokenCount ??
              usage.promptTokens + usage.completionTokens;
          }
        }

        if (!fullText.trim() && !externalSignal?.aborted) {
          throw new AiProviderError(
            'AI Orchestrator returned an empty synthesis response.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        return { summary: fullText, usage };
      },
    });

    return {
      summary: value.summary,
      usage: value.usage,
      latencyMs: Date.now() - startedAt,
    };
  }
}

const defaultClient = new GeminiOrchestratorModelClient();
let testOverrideClient: OrchestratorModelClient | null = null;

export function getOrchestratorModelClient(): OrchestratorModelClient {
  return testOverrideClient ?? defaultClient;
}

export function setOrchestratorModelClientForTesting(
  client: OrchestratorModelClient | null
): void {
  testOverrideClient = client;
}
