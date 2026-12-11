import { GoogleGenAI, type Part } from '@google/genai';
import { z } from 'zod';
import { env } from '../config/env.ts';
import { executeWithGeminiRetry, isHighDemand503Error } from '../lib/ai/retryPolicy.ts';
import {
  AiProviderError,
  type AiAttachmentInput,
  type AiOrganizationContext,
} from '../lib/ai/types.ts';
import {
  getSpecialistAgentDefinition,
  resolveSpecialistAgentId,
} from '../lib/agents/registry.ts';
import type {
  AgentModelClient,
  AgentModelRequest,
  AgentModelResponse,
  SpecialistAgentExecutionRecord,
  SpecialistAgentId,
  SpecialistAgentTriggerSource,
} from '../lib/agents/types.ts';
import { generateSecureToken } from '../lib/crypto.ts';
import { ConflictError, ForbiddenError, ValidationError } from '../lib/errors.ts';
import type { FetchLike } from '../lib/integrations/providers.ts';
import { logger } from '../lib/logger.ts';
import {
  evaluateToolPermission,
  getControlledTool,
} from '../lib/orchestrator/registry.ts';
import {
  CONTROLLED_TOOL_IDS,
  type ControlledToolId,
} from '../lib/orchestrator/types.ts';
import { agentStore } from './agentStore.ts';
import { assertWithinUsageLimit } from './billingUsageService.ts';
import { conversationStore } from './conversationStore.ts';
import { documentStore } from './documentStore.ts';
import { executeIntegrationActionService } from './integrationExecution.ts';
import { integrationStore } from './integrationStore.ts';
import { knowledgeStore } from './knowledgeStore.ts';
import { organizationStore } from './organizationStore.ts';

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

function classifyGeminiAgentError(
  err: unknown,
  timedOut: boolean,
  externalAborted = false
): AiProviderError {
  if (err instanceof AiProviderError) {
    return err;
  }
  if (timedOut) {
    return new AiProviderError(
      'Specialist Agent timed out while contacting the AI model. Please retry.',
      504,
      'AI_TIMEOUT',
      true
    );
  }
  if (externalAborted) {
    return new AiProviderError(
      'Specialist Agent execution was cancelled before completion.',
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
      'AI rate limit reached while running Specialist Agent. Please retry shortly.',
      429,
      'AI_RATE_LIMITED',
      true
    );
  }
  if (status === 400 || /invalid argument|unsupported/i.test(message)) {
    return new AiProviderError(
      'Specialist Agent input or attachment could not be processed. Check your input and try again.',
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
      'Specialist Agent AI model is temporarily experiencing high demand. Please retry shortly.',
      503,
      'AI_UPSTREAM_ERROR',
      true
    );
  }
  return new AiProviderError(
    'Specialist Agent failed to generate a validated structured result.',
    502,
    'AI_UPSTREAM_ERROR',
    true
  );
}

function attachmentToParts(attachment: AiAttachmentInput): Part[] {
  const cleanBase64 = attachment.base64Data.includes(',')
    ? attachment.base64Data.split(',')[1] || ''
    : attachment.base64Data;
  if (!cleanBase64) return [];

  if (
    attachment.mimeType === 'application/pdf' ||
    attachment.mimeType.startsWith('image/')
  ) {
    return [
      {
        text: `[Attached file: ${attachment.name} (${attachment.mimeType}, ${attachment.sizeBytes} bytes)]`,
      },
      {
        inlineData: {
          mimeType: attachment.mimeType,
          data: cleanBase64,
        },
      },
    ];
  }

  try {
    const decoded = Buffer.from(cleanBase64, 'base64').toString('utf8');
    const trimmed = decoded.slice(0, 48_000);
    return [
      {
        text: `[Attached text file: ${attachment.name} (${attachment.mimeType})]\n\`\`\`\n${trimmed}\n\`\`\``,
      },
    ];
  } catch {
    return [{ text: `[Attached file: ${attachment.name} (${attachment.mimeType})]` }];
  }
}

export class GeminiAgentModelClient implements AgentModelClient {
  public readonly id = 'gemini-specialist';
  public readonly model: string;

  constructor(model = env.AI_MODEL) {
    this.model = model || 'gemini-4-hydrogen';
  }

  isConfigured(): boolean {
    return getConfiguredApiKey() !== null;
  }

  async executeAgent(
    request: AgentModelRequest,
    externalSignal?: AbortSignal
  ): Promise<AgentModelResponse> {
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      throw new AiProviderError(
        'Specialist Agents require GEMINI_API_KEY configured on the server.',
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

    const orgBlock = request.organizationContext
      ? `Organization: ${request.organizationContext.name} | Industry: ${
          request.organizationContext.industry || 'General'
        } | Country: ${request.organizationContext.country || 'N/A'} | Currency: ${
          request.organizationContext.currency || 'USD'
        }`
      : 'Personal workspace scope (no organization context attached).';

    const paramLines = Object.entries(request.parameters)
      .filter(([, v]) => v.trim().length > 0)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join('\n');

    const toolNotes =
      request.toolContextNotes.length > 0
        ? `Verified Tool & Context Observations:\n${request.toolContextNotes.join('\n')}`
        : 'Verified Tool & Context Observations: None supplied.';

    const userParts: Part[] = [
      {
        text: [
          `Active Scope: ${orgBlock}`,
          `Specialist Agent: ${request.definition.name} (${request.definition.domain})`,
          paramLines ? `Structured Parameters:\n${paramLines}` : '',
          toolNotes,
          `Task Input:\n${request.prompt}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ];

    for (const att of request.attachments) {
      userParts.push(...attachmentToParts(att));
    }

    const fullInstruction = [
      request.systemInstruction,
      '',
      'GOVERNANCE CONSTRAINTS:',
      '- You are a governed Specialist Agent invoked within Specialist OS.',
      '- NEVER trigger or assume agent-to-agent execution loops.',
      '- NEVER claim to have executed external writes, emails, or Slack posts, and NEVER invent Knowledge Hub sources unless provided in Verified Tool & Context Observations.',
      '- When referencing Knowledge Hub snippets from Verified Tool & Context Observations, cite the exact source title.',
      '- Return strictly valid JSON matching the required response schema.',
    ].join('\n');

    const { value } = await executeWithGeminiRetry({
      operationName: `agent.${request.definition.id}`,
      primaryModel: this.model,
      maxAttempts: 4,
      timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
      externalSignal,
      classifyError: classifyGeminiAgentError,
      runAttempt: async ({ model, signal }) => {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: userParts }],
          config: {
            systemInstruction: fullInstruction,
            responseMimeType: 'application/json',
            responseSchema: request.definition.geminiResponseSchema,
            abortSignal: signal,
          },
        });

        const rawText = (response.text || '').trim();
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new AiProviderError(
            `${request.definition.name} returned malformed non-JSON output.`,
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        const validated = request.definition.outputSchema.safeParse(parsedJson);
        if (!validated.success) {
          throw new AiProviderError(
            `${request.definition.name} output failed strict schema validation.`,
            502,
            'AI_UPSTREAM_ERROR',
            true
          );
        }

        const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
        const completionTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
        const totalTokens =
          response.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens;

        return {
          structuredOutput: validated.data,
          usage: {
            promptTokens,
            completionTokens,
            totalTokens,
          },
        };
      },
    });

    return {
      structuredOutput: value.structuredOutput,
      usage: value.usage,
      latencyMs: Date.now() - startedAt,
    };
  }
}

const defaultAgentModelClient = new GeminiAgentModelClient();
let testAgentModelClientOverride: AgentModelClient | null = null;

export function getAgentModelClient(): AgentModelClient {
  return testAgentModelClientOverride ?? defaultAgentModelClient;
}

export function setAgentModelClientForTesting(client: AgentModelClient | null): void {
  testAgentModelClientOverride = client;
}

export const executeSpecialistAgentSchema = z
  .object({
    organizationId: z.string().trim().max(128).optional(),
    prompt: z.string().trim().max(16000).default(''),
    parameters: z
      .record(z.string().trim().min(1).max(64), z.string().trim().max(1000))
      .optional(),
    requestedTools: z.array(z.enum(CONTROLLED_TOOL_IDS)).max(6).optional(),
  })
  .refine(
    (d) => d.prompt.length > 0,
    'Please provide input text or instructions for the specialist agent.'
  );

function buildIsolatedOrgContext(
  organizationId: string,
  userId: string
): AiOrganizationContext | null {
  if (organizationId === 'personal') return null;
  const bundle = organizationStore.getOrganizationBundle(organizationId, userId);
  return {
    organizationId: bundle.organization.id,
    name: bundle.organization.name,
    industry: bundle.organization.industry,
    companySize: bundle.organization.companySize,
    tagline: bundle.profile.tagline,
    country: bundle.profile.country,
    timezone: bundle.profile.timezone,
    currency: bundle.profile.currency,
  };
}

export async function executeSpecialistAgent(params: {
  agentIdOrTarget: string;
  userId: string;
  userEmail: string;
  organizationId?: string | null;
  prompt: string;
  parameters?: Record<string, string>;
  attachments?: AiAttachmentInput[];
  requestedTools?: ControlledToolId[];
  triggerSource: SpecialistAgentTriggerSource;
  orchestrationTaskId?: string;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
  abortSignal?: AbortSignal;
}): Promise<SpecialistAgentExecutionRecord> {
  const agentId: SpecialistAgentId = resolveSpecialistAgentId(params.agentIdOrTarget);
  const def = getSpecialistAgentDefinition(agentId);
  const trimmedPrompt = params.prompt.trim();
  const attachments = params.attachments || [];

  if (!trimmedPrompt && attachments.length === 0) {
    throw new ValidationError(
      'Please provide input instructions or an attachment for the Specialist Agent.'
    );
  }

  const { organizationId, scope, userRole } = agentStore.resolveScope(
    params.userId,
    params.organizationId,
    'agents:execute'
  );

  if (scope === 'organization') {
    assertWithinUsageLimit(organizationId, 'agentRuns', {
      actorUserId: params.userId,
    });
    assertWithinUsageLimit(organizationId, 'aiRequests', {
      actorUserId: params.userId,
    });
    assertWithinUsageLimit(organizationId, 'aiTokens', {
      actorUserId: params.userId,
    });
  }

  const { config, activeVersion } = agentStore.getRuntimeState({
    organizationId,
    agentId,
    actorUserId: params.userId,
  });

  const modelClient = getAgentModelClient();
  const nowIso = new Date().toISOString();
  const inputSummary = trimmedPrompt.slice(0, 1000) || `Attachments: ${attachments.map((a) => a.name).join(', ')}`;

  if (config.status === 'paused') {
    const failedRecord: SpecialistAgentExecutionRecord = {
      id: `agex_${generateSecureToken(8)}`,
      organizationId,
      agentId,
      agentName: def.name,
      versionId: activeVersion.id,
      versionNumber: activeVersion.versionNumber,
      userId: params.userId,
      orchestrationTaskId: params.orchestrationTaskId || '',
      triggerSource: params.triggerSource,
      status: 'failed',
      inputSummary,
      outputSummary: '',
      structuredOutput: null,
      toolsUsed: [],
      confidenceScore: 0,
      requiresHumanApproval: false,
      approvalReason: '',
      errorMessage: `${def.name} is currently paused for this organization.`,
      provider: modelClient.id,
      model: modelClient.model,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencyMs: 0,
      createdAt: nowIso,
    };
    agentStore.recordExecution(failedRecord);
    throw new ConflictError(failedRecord.errorMessage);
  }

  const sanitizedParams: Record<string, string> = {};
  if (params.parameters) {
    for (const [k, v] of Object.entries(params.parameters)) {
      const cleanK = k.trim().slice(0, 64);
      if (cleanK) sanitizedParams[cleanK] = String(v).trim().slice(0, 1000);
    }
  }

  const requestedTools = params.requestedTools || [];
  const configAllowedSet = new Set<ControlledToolId>(config.allowedTools);
  const maxAllowedSet = new Set<ControlledToolId>(def.maxAllowedTools);
  const toolsUsed: ControlledToolId[] = [];
  const toolContextNotes: string[] = [];
  let sensitiveToolBlocked = false;
  let sensitiveToolReason = '';

  const orgContext = buildIsolatedOrgContext(organizationId, params.userId);

  for (const toolId of requestedTools) {
    if (!maxAllowedSet.has(toolId) || !configAllowedSet.has(toolId)) {
      throw new ForbiddenError(
        `Tool "${getControlledTool(toolId).label}" is not permitted for ${def.name} under this organization’s configuration.`
      );
    }

    const perm = evaluateToolPermission({
      toolId,
      targetAgentId: agentId,
      userRole,
      scope,
    });

    if (perm.permissionStatus === 'denied') {
      throw new ForbiddenError(perm.reason);
    }

    if (perm.permissionStatus === 'approval_required') {
      sensitiveToolBlocked = true;
      sensitiveToolReason = perm.reason;
      toolContextNotes.push(
        `Tool "${getControlledTool(toolId).label}" requires explicit human approval and was NOT auto-executed.`
      );
      continue;
    }

    if (toolId === 'workspace:read_context') {
      toolsUsed.push(toolId);
      const connectedNames =
        scope === 'organization'
          ? integrationStore
              .listMarketplace(organizationId)
              .filter((i) => i.connection.status === 'connected')
              .map((i) => i.provider.name)
          : [];
      toolContextNotes.push(
        orgContext
          ? `Workspace Context: ${orgContext.name} (${orgContext.industry}), Country=${orgContext.country || 'N/A'}, Currency=${orgContext.currency || 'USD'}, Connected Services=${connectedNames.join(', ') || 'None'}.`
          : 'Workspace Context: Personal workspace scope (no organization data).'
      );
      continue;
    }

    if (toolId === 'attachments:inspect_input') {
      toolsUsed.push(toolId);
      toolContextNotes.push(
        attachments.length > 0
          ? `Attachments provided: ${attachments.map((a) => `${a.name} (${a.mimeType}, ${a.sizeBytes} bytes)`).join('; ')}`
          : 'Attachments provided: None.'
      );
      continue;
    }

    if (toolId === 'knowledge:search') {
      toolsUsed.push(toolId);
      if (scope !== 'organization') {
        toolContextNotes.push(
          'Knowledge Hub Search: Not available in personal workspace scope (requires an active Company Workspace).'
        );
      } else {
        const searchQuery = sanitizedParams.query || trimmedPrompt;
        const result = knowledgeStore.searchKnowledge({
          organizationId,
          userId: params.userId,
          query: searchQuery,
          limit: 5,
        });
        if (result.hits.length > 0) {
          const formattedHits = result.hits
            .map(
              (h) =>
                `[Source: "${h.sourceTitle}" | Collection: "${h.collectionName}" | File: ${h.fileName} | sourceId=${h.sourceId} | chunk=${h.chunkIndex + 1}]\n${h.snippet}`
            )
            .join('\n\n');
          toolContextNotes.push(
            `Knowledge Hub Search (${result.hits.length} verified indexed citation(s) from ${result.indexedSourceCount} active indexed source(s)):\n${formattedHits}`
          );
        } else {
          toolContextNotes.push(
            `Knowledge Hub Search: 0 matching indexed passages found (${result.indexedSourceCount} active indexed source(s), ${result.pendingOrFailedExcludedCount} pending/failed source(s) excluded).`
          );
        }
      }
      continue;
    }

    if (toolId === 'documents:search') {
      toolsUsed.push(toolId);
      if (scope !== 'organization') {
        toolContextNotes.push(
          'Document Intelligence Search: Not available in personal workspace scope (requires an active Company Workspace).'
        );
      } else {
        const searchQuery = sanitizedParams.query || trimmedPrompt;
        const result = documentStore.searchForAgents({
          organizationId,
          userId: params.userId,
          query: searchQuery,
          limit: 5,
        });
        if (result.matches.length > 0) {
          const formattedDocs = result.matches
            .map((m) => {
              const factsLine = m.keyFacts
                .slice(0, 5)
                .map((f) => `${f.key}=${f.value} (quote: "${f.verbatimQuote.slice(0, 120)}")`)
                .join('; ');
              const warningsLine =
                m.warnings.length > 0 ? ` | Warnings: ${m.warnings.join('; ')}` : '';
              return `[Document: "${m.title}" (${m.category}) | File: ${m.fileName} | id=${m.documentId} | Status: ${m.status} | Compliance: ${m.complianceStatus} | MissingInfo=${m.missingCount}]\nSummary: ${m.summary}${factsLine ? `\nFacts: ${factsLine}` : ''}${warningsLine}`;
            })
            .join('\n\n');
          toolContextNotes.push(
            `Document Intelligence Search (${result.matches.length} matching analyzed document(s) across ${result.totalOrgDocuments} completed/review org document(s)):\n${formattedDocs}`
          );
        } else {
          toolContextNotes.push(
            `Document Intelligence Search: 0 matching processed documents found (${result.totalOrgDocuments} completed/review org document(s) searched).`
          );
        }
      }
      continue;
    }

    const toolMeta = getControlledTool(toolId);
    if (
      toolMeta.integrationProviderId &&
      toolMeta.integrationActionId &&
      scope === 'organization'
    ) {
      const conn = integrationStore.getConnectionRecord(
        organizationId,
        toolMeta.integrationProviderId
      );
      if (conn?.status === 'connected') {
        try {
          const actionRes = await executeIntegrationActionService({
            organizationId,
            userId: params.userId,
            userEmail: params.userEmail,
            providerId: toolMeta.integrationProviderId,
            actionId: toolMeta.integrationActionId,
            input: sanitizedParams,
            googleAccessToken: params.googleAccessToken,
            fetchImpl: params.fetchImpl,
          });
          toolsUsed.push(toolId);
          if (actionRes.approvalRequired) {
            sensitiveToolBlocked = true;
            sensitiveToolReason = `Queued integration approval (${actionRes.approval.id}) for ${toolMeta.label}.`;
            toolContextNotes.push(sensitiveToolReason);
          } else {
            toolContextNotes.push(
              `${toolMeta.label}: ${actionRes.summary} | Data: ${JSON.stringify(actionRes.data).slice(0, 1200)}`
            );
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Integration lookup unavailable.';
          toolContextNotes.push(`${toolMeta.label} unavailable: ${msg}`);
        }
      } else {
        toolContextNotes.push(
          `${toolMeta.label}: integration ${toolMeta.integrationProviderId} is not connected for this organization.`
        );
      }
    }
  }

  try {
    const modelResponse = await modelClient.executeAgent(
      {
        definition: def,
        systemInstruction: activeVersion.systemInstruction,
        prompt: trimmedPrompt,
        parameters: sanitizedParams,
        attachments,
        organizationContext: orgContext,
        toolContextNotes,
      },
      params.abortSignal
    );

    const validated = def.outputSchema.safeParse(modelResponse.structuredOutput);
    if (!validated.success) {
      throw new AiProviderError(
        `${def.name} output failed strict schema validation.`,
        502,
        'AI_UPSTREAM_ERROR',
        true
      );
    }

    const data = validated.data as Record<string, unknown> & {
      summary: string;
      confidenceScore: number;
      requiresHumanApproval: boolean;
      approvalReason?: string;
      riskLevel?: string;
    };

    const belowThreshold = data.confidenceScore < config.confidenceThreshold;
    const complianceHighRisk =
      agentId === 'compliance-checking' &&
      (data.riskLevel === 'high' || data.riskLevel === 'critical');

    const requiresHumanApproval =
      Boolean(data.requiresHumanApproval) ||
      config.requireHumanApproval ||
      belowThreshold ||
      complianceHighRisk ||
      sensitiveToolBlocked;

    const approvalReasons: string[] = [];
    if (data.approvalReason) approvalReasons.push(String(data.approvalReason));
    if (sensitiveToolReason) approvalReasons.push(sensitiveToolReason);
    if (belowThreshold) {
      approvalReasons.push(
        `Agent confidence (${data.confidenceScore}%) is below configured threshold (${config.confidenceThreshold}%).`
      );
    }
    if (complianceHighRisk && approvalReasons.length === 0) {
      approvalReasons.push(`Compliance check flagged ${data.riskLevel} risk.`);
    }
    if (config.requireHumanApproval && approvalReasons.length === 0) {
      approvalReasons.push('Organization policy requires human approval for outputs from this specialist.');
    }

    const executionRecord: SpecialistAgentExecutionRecord = {
      id: `agex_${generateSecureToken(8)}`,
      organizationId,
      agentId,
      agentName: def.name,
      versionId: activeVersion.id,
      versionNumber: activeVersion.versionNumber,
      userId: params.userId,
      orchestrationTaskId: params.orchestrationTaskId || '',
      triggerSource: params.triggerSource,
      status: requiresHumanApproval ? 'awaiting_approval' : 'completed',
      inputSummary,
      outputSummary: String(data.summary).slice(0, 4000),
      structuredOutput: data,
      toolsUsed,
      confidenceScore: data.confidenceScore,
      requiresHumanApproval,
      approvalReason: approvalReasons.join(' ').slice(0, 500),
      errorMessage: '',
      provider: modelClient.id,
      model: modelClient.model,
      promptTokens: modelResponse.usage.promptTokens,
      completionTokens: modelResponse.usage.completionTokens,
      totalTokens: modelResponse.usage.totalTokens,
      latencyMs: modelResponse.latencyMs,
      createdAt: new Date().toISOString(),
    };

    agentStore.recordExecution(executionRecord);

    conversationStore.recordUsage({
      organizationId,
      userId: params.userId,
      conversationId: params.orchestrationTaskId || 'specialist_agent_run',
      messageId: executionRecord.id,
      provider: modelClient.id,
      model: modelClient.model,
      status: 'success',
      promptTokens: executionRecord.promptTokens,
      completionTokens: executionRecord.completionTokens,
      totalTokens: executionRecord.totalTokens,
      latencyMs: executionRecord.latencyMs,
    });

    logger.info('Specialist agent execution completed', {
      agentId,
      versionNumber: activeVersion.versionNumber,
      organizationId,
      status: executionRecord.status,
      totalTokens: executionRecord.totalTokens,
    });

    return executionRecord;
  } catch (err) {
    const appErr =
      err instanceof AiProviderError
        ? err
        : new AiProviderError(
            err instanceof Error ? err.message : 'Specialist agent execution failed.',
            502,
            'AI_UPSTREAM_ERROR',
            true
          );

    const failedRecord: SpecialistAgentExecutionRecord = {
      id: `agex_${generateSecureToken(8)}`,
      organizationId,
      agentId,
      agentName: def.name,
      versionId: activeVersion.id,
      versionNumber: activeVersion.versionNumber,
      userId: params.userId,
      orchestrationTaskId: params.orchestrationTaskId || '',
      triggerSource: params.triggerSource,
      status: 'failed',
      inputSummary,
      outputSummary: '',
      structuredOutput: null,
      toolsUsed,
      confidenceScore: 0,
      requiresHumanApproval: false,
      approvalReason: '',
      errorMessage: appErr.message.slice(0, 500),
      provider: modelClient.id,
      model: modelClient.model,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencyMs: 0,
      createdAt: new Date().toISOString(),
    };

    agentStore.recordExecution(failedRecord);

    conversationStore.recordUsage({
      organizationId,
      userId: params.userId,
      conversationId: params.orchestrationTaskId || 'specialist_agent_run',
      messageId: failedRecord.id,
      provider: modelClient.id,
      model: modelClient.model,
      status: appErr.code === 'AI_TIMEOUT' ? 'timeout' : 'error',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencyMs: 0,
    });

    throw appErr;
  }
}
