import { GoogleGenAI, type Content, type Part } from '@google/genai';
import { env } from '../../config/env.ts';
import { executeWithGeminiRetry, isHighDemand503Error } from './retryPolicy.ts';
import {
  AiProviderError,
  type AiAttachmentInput,
  type AiChatCompletionResult,
  type AiChatRequest,
  type AiOrganizationContext,
  type AiProvider,
  type AiUsageMetrics,
} from './types.ts';

const PLACEHOLDER_KEYS = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'YOUR_API_KEY',
  'REPLACE_ME',
]);

const TEXT_ATTACHMENT_MIME_TYPES = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/xml',
  'text/xml',
]);

const BINARY_INLINE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

function getConfiguredApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY ?? env.GEMINI_API_KEY ?? '').trim();
  if (!raw || PLACEHOLDER_KEYS.has(raw)) {
    return null;
  }
  return raw;
}

function buildSystemInstruction(
  orgContext?: AiOrganizationContext | null,
  userDisplayName?: string,
  businessContext?: string
): string {
  const lines: string[] = [
    'You are the central AI assistant in Specialist OS, an AI-powered business operations platform.',
    'Help employees analyze business tasks, structure workflows, draft operational documents, review uploaded files, and identify risks or decisions that require human specialist review.',
    '',
    'CRITICAL OPERATIONAL & TRUTHFULNESS RULES:',
    '1. You are currently operating in the central AI Workspace in conversational analysis mode with NO live external tool execution, database mutation, email sending, approval routing, or third-party integration actions.',
    '2. NEVER claim, imply, or pretend that you have executed a business action, updated records, created a workflow in the database, sent an email/notification, or routed an approval when you have only generated text.',
    '3. If the user asks you to perform a real operational action (such as sending an invoice, updating CRM data, approving a payout, or notifying teammates), clearly explain what you can prepare right now (for example, drafting the message, checklist, or analysis) and explicitly state what action still needs to be taken by a human or specialist.',
    '4. When files or documents are attached, base your analysis strictly on their actual contents and clearly state if anything is unreadable, incomplete, or ambiguous.',
    '5. When verified Knowledge Hub passages are supplied below, cite the exact source title (e.g. [Source: Title]) when using facts from them. Never fabricate Knowledge Hub references or claim an unindexed/pending file was read.',
  ];

  if (orgContext) {
    const contextParts = [
      `Active organization: ${orgContext.name}`,
      orgContext.industry ? `Industry: ${orgContext.industry}` : null,
      orgContext.companySize ? `Team size: ${orgContext.companySize}` : null,
      orgContext.tagline ? `Tagline: ${orgContext.tagline}` : null,
      orgContext.country ? `Country: ${orgContext.country}` : null,
      orgContext.currency ? `Currency: ${orgContext.currency}` : null,
      orgContext.timezone ? `Timezone: ${orgContext.timezone}` : null,
    ].filter(Boolean);
    lines.push('', `Active Workspace Context: ${contextParts.join(' | ')}`);
  }

  if (businessContext?.trim()) {
    lines.push('', '[Verified Marketing Brand and Business Context]', businessContext.trim());
  }

  if (userDisplayName) {
    lines.push(`Employee name: ${userDisplayName}`);
  }

  return lines.join('\n');
}

function attachmentToParts(attachment: AiAttachmentInput): Part[] {
  if (TEXT_ATTACHMENT_MIME_TYPES.has(attachment.mimeType)) {
    const decoded = Buffer.from(attachment.base64Data, 'base64').toString('utf8');
    const bounded =
      decoded.length > 24000
        ? `${decoded.slice(0, 24000)}\n\n[Truncated after 24,000 characters]`
        : decoded;
    return [
      {
        text: `[Attached file: ${attachment.name} (${attachment.mimeType})]\n${bounded}`,
      },
    ];
  }

  if (BINARY_INLINE_MIME_TYPES.has(attachment.mimeType)) {
    return [
      {
        text: `[Attached file: ${attachment.name} (${attachment.mimeType})]`,
      },
      {
        inlineData: {
          mimeType: attachment.mimeType,
          data: attachment.base64Data,
        },
      },
    ];
  }

  return [
    {
      text: `[Attached file: ${attachment.name} (${attachment.mimeType}, ${attachment.sizeBytes} bytes) — binary format not directly inspectable]`,
    },
  ];
}

function buildContents(input: AiChatRequest): Content[] {
  const contents: Content[] = [];

  for (const turn of input.history) {
    const turnText =
      turn.attachmentSummary && turn.role === 'user'
        ? `${turn.content}\n\n[Previously attached: ${turn.attachmentSummary}]`
        : turn.content;
    if (!turnText.trim()) continue;
    contents.push({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turnText }],
    });
  }

  const currentParts: Part[] = [];
  if (input.knowledgeContext && input.knowledgeContext.length > 0) {
    const contextText = input.knowledgeContext
      .map(
        (c, i) =>
          `[${i + 1}] Source: "${c.sourceTitle}" | Collection: "${c.collectionName}" | File: ${c.fileName} | sourceId=${c.sourceId} | chunk=${c.chunkIndex + 1}\n${c.snippet}`
      )
      .join('\n\n');
    currentParts.push({
      text: `[Company Knowledge Hub — Verified Indexed Reference Passages]\n${contextText}`,
    });
  }
  if (input.userMessage.trim()) {
    currentParts.push({ text: input.userMessage.trim() });
  }
  for (const attachment of input.attachments || []) {
    currentParts.push(...attachmentToParts(attachment));
  }
  if (currentParts.length === 0) {
    currentParts.push({ text: 'Please assist with this request.' });
  }

  contents.push({
    role: 'user',
    parts: currentParts,
  });

  return contents;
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
      'The AI model took too long to respond and timed out. Please retry.',
      504,
      'AI_TIMEOUT',
      true
    );
  }

  if (externalAborted) {
    return new AiProviderError(
      'Generation stopped before completion.',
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
      'AI provider rate limit or quota exceeded. Please wait briefly and retry.',
      429,
      'AI_RATE_LIMITED',
      true
    );
  }

  if (status === 400 || /invalid argument|unsupported/i.test(message)) {
    return new AiProviderError(
      'The AI request or attachment could not be processed. Check your input and try again.',
      400,
      'AI_INVALID_REQUEST',
      false
    );
  }

  if (status === 401 || status === 403 || /api key not valid|unauthorized/i.test(message)) {
    return new AiProviderError(
      'Server AI provider credentials are invalid or not authorized.',
      503,
      'AI_PROVIDER_UNCONFIGURED',
      false
    );
  }

  if (isHighDemand503Error(err)) {
    return new AiProviderError(
      'The AI model is temporarily experiencing high demand. Please try again shortly.',
      503,
      'AI_UPSTREAM_ERROR',
      true
    );
  }

  return new AiProviderError(
    'Unable to reach the AI provider right now. Please try again.',
    502,
    'AI_UPSTREAM_ERROR',
    true
  );
}

export class GeminiAiProvider implements AiProvider {
  public readonly id = 'gemini';
  public readonly defaultModel: string;

  constructor(defaultModel = env.AI_MODEL) {
    this.defaultModel = defaultModel || 'gemini-4-hydrogen';
  }

  isConfigured(): boolean {
    return getConfiguredApiKey() !== null;
  }

  async streamChat(
    input: AiChatRequest,
    onDelta: (deltaText: string) => void,
    externalSignal?: AbortSignal
  ): Promise<AiChatCompletionResult> {
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      throw new AiProviderError(
        'AI provider is not configured on the server. Set GEMINI_API_KEY in the server environment to enable live AI responses.',
        503,
        'AI_PROVIDER_UNCONFIGURED',
        false
      );
    }

    const startedAt = Date.now();
    const primaryModel = input.model || this.defaultModel;
    const timeoutMs = input.timeoutMs ?? env.AI_REQUEST_TIMEOUT_MS;
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    let emittedAnyDeltaWithoutReset = false;
    let emittedInCurrentAttempt = false;

    const { value, modelUsed } = await executeWithGeminiRetry({
      operationName: 'chat.streamChat',
      primaryModel,
      maxAttempts: 4,
      timeoutMs,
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
        const responseStream = await ai.models.generateContentStream({
          model,
          contents: buildContents(input),
          config: {
            systemInstruction: buildSystemInstruction(
              input.organizationContext,
              input.userDisplayName,
              input.businessContext
            ),
            abortSignal: signal,
          },
        });

        let fullText = '';
        const usage: AiUsageMetrics = {
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
        };

        for await (const chunk of responseStream) {
          if (signal.aborted) {
            break;
          }
          const delta = chunk.text || '';
          if (delta) {
            emittedInCurrentAttempt = true;
            emittedAnyDeltaWithoutReset = true;
            fullText += delta;
            onDelta(delta);
          }
          if (chunk.usageMetadata) {
            usage.promptTokens =
              chunk.usageMetadata.promptTokenCount ?? usage.promptTokens;
            usage.completionTokens =
              chunk.usageMetadata.candidatesTokenCount ?? usage.completionTokens;
            usage.totalTokens =
              chunk.usageMetadata.totalTokenCount ??
              usage.promptTokens + usage.completionTokens;
          }
        }

        if (!fullText.trim() && !externalSignal?.aborted) {
          throw new AiProviderError(
            'The AI provider returned an empty response. Please retry.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        return { text: fullText, usage };
      },
    });

    return {
      provider: this.id,
      model: modelUsed,
      text: value.text,
      usage: value.usage,
      latencyMs: Date.now() - startedAt,
    };
  }
}
