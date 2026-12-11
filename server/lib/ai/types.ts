import { AppError } from '../errors.ts';
import type { KnowledgeCitation } from '../knowledge/types.ts';

export type AiProviderErrorCode =
  | 'AI_PROVIDER_UNCONFIGURED'
  | 'AI_TIMEOUT'
  | 'AI_REQUEST_ABORTED'
  | 'AI_RATE_LIMITED'
  | 'AI_INVALID_REQUEST'
  | 'AI_UPSTREAM_ERROR';

export class AiProviderError extends AppError {
  public readonly retryable: boolean;

  constructor(
    message: string,
    statusCode: number,
    code: AiProviderErrorCode,
    retryable = false,
    details?: unknown
  ) {
    super(message, statusCode, code, details);
    this.retryable = retryable;
  }
}

export interface AiAttachmentInput {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  base64Data: string;
}

export interface AiHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  attachmentSummary?: string;
}

export interface AiOrganizationContext {
  organizationId: string;
  name: string;
  industry?: string;
  companySize?: string;
  tagline?: string;
  country?: string;
  timezone?: string;
  currency?: string;
}

export interface AiChatRequest {
  history: AiHistoryTurn[];
  userMessage: string;
  attachments?: AiAttachmentInput[];
  knowledgeContext?: KnowledgeCitation[];
  businessContext?: string;
  organizationContext?: AiOrganizationContext | null;
  userDisplayName?: string;
  model?: string;
  timeoutMs?: number;
  onStreamReset?: (info: { previousModel: string; nextModel: string }) => void;
}

export interface AiUsageMetrics {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AiChatCompletionResult {
  provider: string;
  model: string;
  text: string;
  usage: AiUsageMetrics;
  latencyMs: number;
}

export interface AiProvider {
  readonly id: string;
  readonly defaultModel: string;
  isConfigured(): boolean;
  streamChat(
    input: AiChatRequest,
    onDelta: (deltaText: string) => void,
    signal?: AbortSignal
  ): Promise<AiChatCompletionResult>;
}
