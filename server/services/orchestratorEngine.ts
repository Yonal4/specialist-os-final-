import {
  AiProviderError,
  type AiAttachmentInput,
  type AiOrganizationContext,
} from '../lib/ai/types.ts';
import { generateSecureToken } from '../lib/crypto.ts';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../lib/errors.ts';
import {
  IntegrationNotConfiguredError,
  IntegrationTokenExpiredError,
  UpstreamRateLimitError,
  type IntegrationProviderId,
} from '../lib/integrations/types.ts';
import type { FetchLike } from '../lib/integrations/providers.ts';
import { logger } from '../lib/logger.ts';
import { getOrchestratorModelClient } from '../lib/orchestrator/planner.ts';
import {
  ORCHESTRATOR_CONFIDENCE_ESCALATION_THRESHOLD,
  ORCHESTRATOR_DEFAULT_STEP_MAX_ATTEMPTS,
  ORCHESTRATOR_MAX_TASK_RETRIES,
  evaluateToolPermission,
  getControlledTool,
  getSpecialistTarget,
} from '../lib/orchestrator/registry.ts';
import {
  orchestratorPlanSchema,
  type ControlledToolId,
  type OrchestrationExecutionLog,
  type OrchestrationLogLevel,
  type OrchestrationLogPhase,
  type OrchestrationStepRecord,
  type OrchestrationTaskBundle,
  type OrchestrationTaskRecord,
  type OrchestratorConnectedIntegrationSummary,
  type OrchestratorPlanOutput,
} from '../lib/orchestrator/types.ts';
import type { OrganizationRole } from '../lib/tenant.ts';
import { executeSpecialistAgent } from './agentExecutor.ts';
import { analyticsStore } from './analyticsStore.ts';
import { createApprovalRequestRecord } from './approvalFactory.ts';
import { approvalStore } from './approvalStore.ts';
import { assertWithinUsageLimit } from './billingUsageService.ts';
import {
  conversationStore,
  deriveConversationTitle,
  formatAttachmentSummary,
  type AttachmentMetadata,
  type ConversationMessageRecord,
  type ConversationRecord,
} from './conversationStore.ts';
import { documentStore } from './documentStore.ts';
import {
  decideIntegrationApprovalService,
  executeIntegrationActionService,
} from './integrationExecution.ts';
import { integrationStore } from './integrationStore.ts';
import { knowledgeStore } from './knowledgeStore.ts';
import { getMarketingAiContext, isMarketingRelatedPrompt } from './marketingService.ts';
import { orchestratorStore } from './orchestratorStore.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';

export interface OrchestratorStreamCallbacks {
  onTask?: (bundle: OrchestrationTaskBundle) => void;
  onStep?: (step: OrchestrationStepRecord, task: OrchestrationTaskRecord) => void;
  onLog?: (log: OrchestrationExecutionLog) => void;
  onDelta?: (deltaText: string) => void;
  onStreamReset?: (info: { previousModel: string; nextModel: string }) => void;
  onConversationStart?: (payload: {
    conversation: ConversationRecord;
    userMessage: ConversationMessageRecord;
    assistantMessageId: string;
    taskId: string;
  }) => void;
}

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

function listConnectedIntegrationSummaries(
  organizationId: string
): OrchestratorConnectedIntegrationSummary[] {
  if (organizationId === 'personal') return [];
  return integrationStore.listMarketplace(organizationId).map((item) => ({
    providerId: item.provider.id,
    name: item.provider.name,
    status: item.connection.status,
    scopes: item.connection.scopes,
    requiresSessionReconnect: item.connection.requiresSessionReconnect,
  }));
}

function sanitizeToolInputRecord(
  raw?: Record<string, string | number | boolean>
): Record<string, string> {
  if (!raw) return {};
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim().slice(0, 60);
    if (!key) continue;
    cleaned[key] = String(v).trim().slice(0, 2000);
  }
  return cleaned;
}

function isRetryableIntegrationError(err: unknown): boolean {
  if (err instanceof UpstreamRateLimitError) return true;
  if (err instanceof AiProviderError) return err.retryable;
  const status =
    typeof err === 'object' &&
    err !== null &&
    'statusCode' in err &&
    typeof (err as { statusCode?: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 0;
  return status >= 500 || status === 429;
}

function validateSensitiveInputFields(
  toolId: ControlledToolId,
  input: Record<string, string>
): { ok: true } | { ok: false; missing: string[] } {
  if (toolId === 'integration:gmail:send_email') {
    const missing = ['to', 'subject', 'body'].filter((f) => !input[f]?.trim());
    return missing.length === 0 ? { ok: true } : { ok: false, missing };
  }
  if (toolId === 'integration:slack:post_message') {
    const missing = ['channel', 'text'].filter((f) => !input[f]?.trim());
    return missing.length === 0 ? { ok: true } : { ok: false, missing };
  }
  return { ok: true };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function emitTaskUpdate(
  taskId: string,
  userId: string,
  callbacks?: OrchestratorStreamCallbacks
): OrchestrationTaskBundle {
  const bundle = orchestratorStore.getTaskBundle(taskId, userId, { allowReviewer: true });
  callbacks?.onTask?.(bundle);
  return bundle;
}

function logAndEmit(
  params: {
    taskId: string;
    organizationId: string;
    userId: string;
    level: OrchestrationLogLevel;
    phase: OrchestrationLogPhase;
    message: string;
  },
  callbacks?: OrchestratorStreamCallbacks
): OrchestrationExecutionLog {
  const entry = orchestratorStore.appendLog(params);
  callbacks?.onLog?.(entry);
  return entry;
}

async function executeSingleStep(params: {
  task: OrchestrationTaskRecord;
  step: OrchestrationStepRecord;
  previousStepSummaries: string[];
  orgContext: AiOrganizationContext | null;
  connectedIntegrations: OrchestratorConnectedIntegrationSummary[];
  attachments: AiAttachmentInput[];
  userEmail: string;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
  abortSignal?: AbortSignal;
  callbacks?: OrchestratorStreamCallbacks;
}): Promise<OrchestrationStepRecord> {
  const { task, step } = params;
  const tool = getControlledTool(step.toolId);

  if (step.permissionStatus === 'denied') {
    const skipped = orchestratorStore.updateStep(task.id, step.id, {
      status: 'skipped',
      errorMessage:
        step.errorMessage || `Tool "${tool.label}" denied by Orchestrator policy.`,
    });
    logAndEmit(
      {
        taskId: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        level: 'warning',
        phase: 'tool_execution',
        message: `Step ${step.stepIndex + 1} skipped: ${skipped.errorMessage}`,
      },
      params.callbacks
    );
    params.callbacks?.onStep?.(skipped, task);
    return skipped;
  }

  if (step.permissionStatus === 'approval_required') {
    const providerId = tool.integrationProviderId;
    const actionId = tool.integrationActionId;

    if (providerId && actionId && task.scope === 'organization') {
      const conn = integrationStore.getConnectionRecord(task.organizationId, providerId);
      const fieldCheck = validateSensitiveInputFields(step.toolId, step.toolInput);

      if (conn?.status === 'connected' && fieldCheck.ok) {
        try {
          const actionRes = await executeIntegrationActionService({
            organizationId: task.organizationId,
            userId: task.userId,
            userEmail: params.userEmail,
            providerId,
            actionId,
            input: step.toolInput,
            googleAccessToken: params.googleAccessToken,
            fetchImpl: params.fetchImpl,
          });
          if (actionRes.approvalRequired) {
            const waiting = orchestratorStore.updateStep(task.id, step.id, {
              status: 'awaiting_approval',
              attemptCount: 1,
              approvalId: actionRes.approval.id,
              outputSummary: `Queued human approval request (${actionRes.approval.id}): ${actionRes.approval.summary}. Not executed yet.`,
              errorMessage: '',
            });
            logAndEmit(
              {
                taskId: task.id,
                organizationId: task.organizationId,
                userId: task.userId,
                level: 'warning',
                phase: 'escalation',
                message: `Sensitive action "${tool.label}" paused for human approval (${actionRes.approval.id}).`,
              },
              params.callbacks
            );
            params.callbacks?.onStep?.(waiting, task);
            return waiting;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to queue approval.';
          const waiting = orchestratorStore.updateStep(task.id, step.id, {
            status: 'awaiting_approval',
            attemptCount: 1,
            outputSummary: `Sensitive action "${tool.label}" requires human approval and valid integration details before execution.`,
            errorMessage: msg,
          });
          logAndEmit(
            {
              taskId: task.id,
              organizationId: task.organizationId,
              userId: task.userId,
              level: 'warning',
              phase: 'escalation',
              message: `Sensitive step paused for review (${msg}).`,
            },
            params.callbacks
          );
          params.callbacks?.onStep?.(waiting, task);
          return waiting;
        }
      }

      const missingNote = !conn || conn.status !== 'connected'
        ? `${providerId} is not connected for this organization.`
        : !fieldCheck.ok
          ? `Missing required details: ${fieldCheck.missing.join(', ')}.`
          : '';

      const waiting = orchestratorStore.updateStep(task.id, step.id, {
        status: 'awaiting_approval',
        attemptCount: 1,
        outputSummary: `Sensitive action "${tool.label}" held by safety policy — NOT executed. ${missingNote}`.trim(),
        errorMessage: '',
      });
      logAndEmit(
        {
          taskId: task.id,
          organizationId: task.organizationId,
          userId: task.userId,
          level: 'warning',
          phase: 'escalation',
          message: `Sensitive action "${tool.label}" requires human approval before execution.`,
        },
        params.callbacks
      );
      params.callbacks?.onStep?.(waiting, task);
      return waiting;
    }

    const waiting = orchestratorStore.updateStep(task.id, step.id, {
      status: 'awaiting_approval',
      attemptCount: 1,
      outputSummary: `Sensitive action "${tool.label}" paused for human approval — NOT executed.`,
    });
    params.callbacks?.onStep?.(waiting, task);
    return waiting;
  }

  let running = orchestratorStore.updateStep(task.id, step.id, {
    status: 'running',
    attemptCount: step.attemptCount + 1,
    errorMessage: '',
  });
  params.callbacks?.onStep?.(running, task);

  if (step.toolId === 'workspace:read_context') {
    const connectedNames = params.connectedIntegrations
      .filter((i) => i.status === 'connected')
      .map((i) => i.name);

    const summary = params.orgContext
      ? `Organization: ${params.orgContext.name} (${params.orgContext.industry || 'General'}). Country: ${params.orgContext.country || 'N/A'}, Currency: ${params.orgContext.currency || 'USD'}. Connected integrations: ${
          connectedNames.length > 0 ? connectedNames.join(', ') : 'None'
        }.`
      : 'Personal workspace scope (no organization profile attached).';

    const done = orchestratorStore.updateStep(task.id, step.id, {
      status: 'completed',
      outputSummary: summary.slice(0, 2000),
    });
    logAndEmit(
      {
        taskId: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        level: 'info',
        phase: 'tool_execution',
        message: `Workspace context loaded safely (${params.orgContext?.name || 'Personal'}).`,
      },
      params.callbacks
    );
    params.callbacks?.onStep?.(done, task);
    return done;
  }

  if (step.toolId === 'attachments:inspect_input') {
    const summary =
      params.attachments.length > 0
        ? `Inspected ${params.attachments.length} attachment(s): ${params.attachments
            .map((a) => `${a.name} (${a.mimeType}, ${Math.max(1, Math.round(a.sizeBytes / 1024))} KB)`)
            .join('; ')}.`
        : 'No files were attached to this request.';

    const done = orchestratorStore.updateStep(task.id, step.id, {
      status: 'completed',
      outputSummary: summary.slice(0, 2000),
    });
    logAndEmit(
      {
        taskId: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        level: 'info',
        phase: 'tool_execution',
        message: `Attachment inspection completed (${params.attachments.length} file(s)).`,
      },
      params.callbacks
    );
    params.callbacks?.onStep?.(done, task);
    return done;
  }

  if (step.toolId === 'knowledge:search') {
    if (task.scope !== 'organization') {
      const done = orchestratorStore.updateStep(task.id, step.id, {
        status: 'completed',
        outputSummary:
          'Personal workspace scope does not have a Company Knowledge Hub. Create or select a company workspace to search organization knowledge.',
      });
      logAndEmit(
        {
          taskId: task.id,
          organizationId: task.organizationId,
          userId: task.userId,
          level: 'info',
          phase: 'tool_execution',
          message: 'Skipped Knowledge Hub lookup in personal workspace scope.',
        },
        params.callbacks
      );
      params.callbacks?.onStep?.(done, task);
      return done;
    }

    const searchQuery = step.toolInput.query || task.userPrompt;
    const res = knowledgeStore.searchKnowledge({
      organizationId: task.organizationId,
      userId: task.userId,
      query: searchQuery,
      limit: 5,
    });
    const summary =
      res.hits.length > 0
        ? `Retrieved ${res.hits.length} verified Knowledge Hub citation(s) (${res.indexedSourceCount} active indexed source(s)):\n${res.hits
            .map(
              (h) =>
                `[Source: "${h.sourceTitle}" | Collection: "${h.collectionName}" | id=${h.sourceId}] ${h.snippet}`
            )
            .join('\n')}`
        : `Searched Knowledge Hub (${res.indexedSourceCount} active indexed source(s); ${res.pendingOrFailedExcludedCount} pending/failed source(s) excluded) and found no matching passages.`;

    const done = orchestratorStore.updateStep(task.id, step.id, {
      status: 'completed',
      outputSummary: summary.slice(0, 2000),
    });
    logAndEmit(
      {
        taskId: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        level: 'info',
        phase: 'tool_execution',
        message: `Knowledge Hub lookup found ${res.hits.length} cited passage(s) across ${res.indexedSourceCount} indexed source(s).`,
      },
      params.callbacks
    );
    params.callbacks?.onStep?.(done, task);
    return done;
  }

  if (step.toolId === 'documents:search') {
    if (task.scope !== 'organization') {
      const done = orchestratorStore.updateStep(task.id, step.id, {
        status: 'completed',
        outputSummary:
          'Personal workspace scope does not have an organization Document Intelligence library. Create or select a company workspace first.',
      });
      logAndEmit(
        {
          taskId: task.id,
          organizationId: task.organizationId,
          userId: task.userId,
          level: 'info',
          phase: 'tool_execution',
          message: 'Skipped Document Intelligence lookup in personal workspace scope.',
        },
        params.callbacks
      );
      params.callbacks?.onStep?.(done, task);
      return done;
    }

    const searchQuery = step.toolInput.query || task.userPrompt;
    const res = documentStore.searchForAgents({
      organizationId: task.organizationId,
      userId: task.userId,
      query: searchQuery,
      limit: 5,
    });
    const summary =
      res.matches.length > 0
        ? `Retrieved ${res.matches.length} analyzed Document Intelligence record(s) (${res.totalOrgDocuments} total processed org document(s)):\n${res.matches
            .map(
              (m) =>
                `[Document: "${m.title}" (${m.category}) | id=${m.documentId} | Compliance: ${m.complianceStatus} | Missing=${m.missingCount}] ${m.summary}`
            )
            .join('\n')}`
        : `Searched Document Intelligence (${res.totalOrgDocuments} completed/review org document(s)) and found no matching documents.`;

    const done = orchestratorStore.updateStep(task.id, step.id, {
      status: 'completed',
      outputSummary: summary.slice(0, 2000),
    });
    logAndEmit(
      {
        taskId: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        level: 'info',
        phase: 'tool_execution',
        message: `Document Intelligence lookup found ${res.matches.length} matching document(s) across ${res.totalOrgDocuments} processed record(s).`,
      },
      params.callbacks
    );
    params.callbacks?.onStep?.(done, task);
    return done;
  }

  if (
    step.toolId === 'specialist:invoke_agent' ||
    step.toolId === 'specialist:handoff_brief'
  ) {
    const priorContext =
      params.previousStepSummaries.length > 0
        ? `\n\nVerified prior step outputs:\n${params.previousStepSummaries.join('\n')}`
        : '';
    const specialistPrompt = [
      `Employee Request: ${task.userPrompt}`,
      `Assigned Orchestrator Step: ${step.title} — ${step.description}`,
      priorContext,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const execution = await executeSpecialistAgent({
        agentIdOrTarget: step.targetAgentId,
        userId: task.userId,
        userEmail: params.userEmail,
        organizationId: task.organizationId,
        prompt: specialistPrompt,
        parameters: step.toolInput,
        attachments: params.attachments,
        requestedTools: [],
        triggerSource: 'orchestrator',
        orchestrationTaskId: task.id,
        googleAccessToken: params.googleAccessToken,
        fetchImpl: params.fetchImpl,
        abortSignal: params.abortSignal,
      });

      const structuredSnippet = execution.structuredOutput
        ? `\nStructured Output: ${JSON.stringify(execution.structuredOutput).slice(0, 1100)}`
        : '';

      if (execution.requiresHumanApproval) {
        const waiting = orchestratorStore.updateStep(task.id, step.id, {
          status: 'awaiting_approval',
          outputSummary: `[${execution.agentName} v${execution.versionNumber} · Confidence ${execution.confidenceScore}% · Approval Required] ${execution.outputSummary} (${execution.approvalReason || 'Human sign-off required.'})${structuredSnippet}`.slice(
            0,
            2000
          ),
          errorMessage: '',
        });
        logAndEmit(
          {
            taskId: task.id,
            organizationId: task.organizationId,
            userId: task.userId,
            level: 'warning',
            phase: 'escalation',
            message: `${execution.agentName} v${execution.versionNumber} flagged human approval (${execution.approvalReason || 'policy gate'}).`,
          },
          params.callbacks
        );
        params.callbacks?.onStep?.(waiting, task);
        return waiting;
      }

      const done = orchestratorStore.updateStep(task.id, step.id, {
        status: 'completed',
        outputSummary: `[${execution.agentName} v${execution.versionNumber} · Confidence ${execution.confidenceScore}%] ${execution.outputSummary}${structuredSnippet}`.slice(
          0,
          2000
        ),
        errorMessage: '',
      });
      logAndEmit(
        {
          taskId: task.id,
          organizationId: task.organizationId,
          userId: task.userId,
          level: 'info',
          phase: 'tool_execution',
          message: `Executed ${execution.agentName} v${execution.versionNumber} (${execution.totalTokens} tokens, ${execution.confidenceScore}% confidence).`,
        },
        params.callbacks
      );
      params.callbacks?.onStep?.(done, task);
      return done;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Specialist agent execution failed.';
      const failed = orchestratorStore.updateStep(task.id, step.id, {
        status: 'failed',
        errorMessage: msg.slice(0, 500),
        outputSummary: `Specialist Agent could not run: ${msg}`.slice(0, 2000),
      });
      logAndEmit(
        {
          taskId: task.id,
          organizationId: task.organizationId,
          userId: task.userId,
          level: 'error',
          phase: 'failure',
          message: `Step ${step.stepIndex + 1} (${step.targetAgentLabel}) failed: ${msg}`,
        },
        params.callbacks
      );
      params.callbacks?.onStep?.(failed, task);
      return failed;
    }
  }

  if (step.toolId === 'none') {
    const done = orchestratorStore.updateStep(task.id, step.id, {
      status: 'completed',
      outputSummary: `Reasoning step recorded: ${step.description}`,
    });
    params.callbacks?.onStep?.(done, task);
    return done;
  }

  // Real controlled read-only integration lookup with bounded step retry policy
  if (tool.integrationProviderId && tool.integrationActionId) {
    const providerId = tool.integrationProviderId;
    const actionId = tool.integrationActionId;

    for (let attempt = 1; attempt <= step.maxAttempts; attempt += 1) {
      if (attempt > 1) {
        running = orchestratorStore.updateStep(task.id, step.id, {
          status: 'running',
          attemptCount: attempt,
        });
        logAndEmit(
          {
            taskId: task.id,
            organizationId: task.organizationId,
            userId: task.userId,
            level: 'warning',
            phase: 'retry',
            message: `Retrying step ${step.stepIndex + 1} (${tool.label}), attempt ${attempt} of ${step.maxAttempts}.`,
          },
          params.callbacks
        );
        await sleep(150 * attempt);
      }

      try {
        const res = await executeIntegrationActionService({
          organizationId: task.organizationId,
          userId: task.userId,
          userEmail: params.userEmail,
          providerId,
          actionId,
          input: step.toolInput,
          googleAccessToken: params.googleAccessToken,
          fetchImpl: params.fetchImpl,
        });

        if (res.approvalRequired) {
          const waiting = orchestratorStore.updateStep(task.id, step.id, {
            status: 'awaiting_approval',
            approvalId: res.approval.id,
            outputSummary: `Approval required (${res.approval.id}): ${res.approval.summary}`,
          });
          params.callbacks?.onStep?.(waiting, task);
          return waiting;
        }

        const dataPreview = JSON.stringify(res.data).slice(0, 1200);
        const done = orchestratorStore.updateStep(task.id, step.id, {
          status: 'completed',
          outputSummary: `${res.summary}\nVerified data: ${dataPreview}`.slice(0, 2000),
        });
        logAndEmit(
          {
            taskId: task.id,
            organizationId: task.organizationId,
            userId: task.userId,
            level: 'info',
            phase: 'tool_execution',
            message: `Executed ${tool.label}: ${res.summary}`,
          },
          params.callbacks
        );
        params.callbacks?.onStep?.(done, task);
        return done;
      } catch (err) {
        const message =
          err instanceof IntegrationNotConfiguredError ||
          err instanceof IntegrationTokenExpiredError ||
          err instanceof ForbiddenError ||
          err instanceof ValidationError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Integration tool failed.';

        if (isRetryableIntegrationError(err) && attempt < step.maxAttempts) {
          continue;
        }

        const failed = orchestratorStore.updateStep(task.id, step.id, {
          status: 'failed',
          errorMessage: message.slice(0, 500),
          outputSummary: `Tool "${tool.label}" did not execute: ${message}`,
        });
        logAndEmit(
          {
            taskId: task.id,
            organizationId: task.organizationId,
            userId: task.userId,
            level: 'error',
            phase: 'failure',
            message: `Step ${step.stepIndex + 1} (${tool.label}) failed: ${message}`,
          },
          params.callbacks
        );
        params.callbacks?.onStep?.(failed, task);
        return failed;
      }
    }
  }

  const fallbackDone = orchestratorStore.updateStep(task.id, step.id, {
    status: 'skipped',
    errorMessage: 'No executable handler matched this step.',
  });
  params.callbacks?.onStep?.(fallbackDone, task);
  return fallbackDone;
}

async function runPlanAndExecuteForTask(params: {
  task: OrchestrationTaskRecord;
  userRole: OrganizationRole;
  userEmail: string;
  userDisplayName?: string;
  attachments: AiAttachmentInput[];
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
  abortSignal?: AbortSignal;
  callbacks?: OrchestratorStreamCallbacks;
}): Promise<OrchestrationTaskBundle> {
  const { task } = params;
  const orgContext = buildIsolatedOrgContext(task.organizationId, task.userId);
  const connectedIntegrations = listConnectedIntegrationSummaries(task.organizationId);
  const modelClient = getOrchestratorModelClient();

  logAndEmit(
    {
      taskId: task.id,
      organizationId: task.organizationId,
      userId: task.userId,
      level: 'info',
      phase: 'understanding',
      message: `Understanding request inside ${
        orgContext ? `organization "${orgContext.name}"` : 'personal workspace'
      }.`,
    },
    params.callbacks
  );

  orchestratorStore.updateTask(task.id, { status: 'planning' });
  emitTaskUpdate(task.id, task.userId, params.callbacks);

  let rawPlan: OrchestratorPlanOutput;
  let planTokens = 0;
  let planPromptTokens = 0;
  let planCompletionTokens = 0;
  let plannerAttempts = 1;

  try {
    const planRes = await modelClient.planTask(
      {
        userPrompt: task.userPrompt,
        attachments: params.attachments,
        conversationHistory: params.history,
        organizationContext: orgContext,
        connectedIntegrations,
        userRole: params.userRole,
        userDisplayName: params.userDisplayName,
      },
      params.abortSignal
    );

    // Server-side structural validation even if a custom test client returned data
    rawPlan = orchestratorPlanSchema.parse(planRes.plan);
    planTokens = planRes.usage.totalTokens;
    planPromptTokens = planRes.usage.promptTokens;
    planCompletionTokens = planRes.usage.completionTokens;
    plannerAttempts = planRes.plannerAttempts;

    if (plannerAttempts > 1) {
      logAndEmit(
        {
          taskId: task.id,
          organizationId: task.organizationId,
          userId: task.userId,
          level: 'warning',
          phase: 'retry',
          message: `Orchestrator planner recovered on attempt ${plannerAttempts}.`,
        },
        params.callbacks
      );
    }
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Orchestrator planning failed.';
    orchestratorStore.updateTask(task.id, {
      status: 'failed',
      errorMessage: errMsg.slice(0, 500),
      totalTokens: task.totalTokens + planTokens,
    });
    logAndEmit(
      {
        taskId: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        level: 'error',
        phase: 'failure',
        message: `Planning failed: ${errMsg}`,
      },
      params.callbacks
    );

    if (task.conversationId && task.assistantMessageId) {
      conversationStore.saveAssistantMessage({
        conversationId: task.conversationId,
        userId: task.userId,
        messageId: task.assistantMessageId,
        content: '',
        provider: modelClient.id,
        model: modelClient.model,
        status: 'error',
        errorMessage: errMsg,
      });
    }

    if (task.scope === 'organization') {
      analyticsStore.recordActivityEvent({
        organizationId: task.organizationId,
        dedupeKey: `otask_plan_fail:${task.id}:r${task.retryCount}`,
        category: 'orchestrator',
        eventType: 'orchestrator_task_failed',
        status: 'error',
        actorUserId: task.userId,
        actorEmail: params.userEmail,
        title: `Orchestrator failed: ${task.title}`,
        summary: errMsg,
        resourceType: 'orchestration_task',
        resourceId: task.id,
      });
    }

    emitTaskUpdate(task.id, task.userId, params.callbacks);
    throw err instanceof AiProviderError
      ? err
      : new AiProviderError(errMsg, 502, 'AI_UPSTREAM_ERROR', true);
  }

  const selectedAgent = getSpecialistTarget(rawPlan.selectedAgentId);

  logAndEmit(
    {
      taskId: task.id,
      organizationId: task.organizationId,
      userId: task.userId,
      level: 'info',
      phase: 'classification',
      message: `Classified as ${rawPlan.intentCategory.replace(/_/g, ' ')} (confidence ${
        rawPlan.confidenceScore
      }%, uncertainty: ${rawPlan.uncertaintyLevel}).`,
    },
    params.callbacks
  );

  logAndEmit(
    {
      taskId: task.id,
      organizationId: task.organizationId,
      userId: task.userId,
      level: 'info',
      phase: 'routing',
      message: `Selected routing target "${selectedAgent.label}" (hub-and-spoke only; ${rawPlan.steps.length} step(s) planned).`,
    },
    params.callbacks
  );

  // Build steps and evaluate controlled tool permissions
  let hasSensitiveTool = rawPlan.sensitiveActionDetected;
  const builtSteps: OrchestrationStepRecord[] = rawPlan.steps.map((s, index) => {
    const stepTarget = getSpecialistTarget(s.targetAgentId);
    const tool = getControlledTool(s.toolId);
    const perm = evaluateToolPermission({
      toolId: s.toolId,
      targetAgentId: s.targetAgentId,
      userRole: params.userRole,
      scope: task.scope,
    });
    if (perm.permissionStatus === 'approval_required') {
      hasSensitiveTool = true;
    }
    const now = new Date().toISOString();
    return {
      id: `ostep_${generateSecureToken(8)}`,
      taskId: task.id,
      organizationId: task.organizationId,
      userId: task.userId,
      stepIndex: index,
      title: s.title,
      description: s.description,
      targetAgentId: s.targetAgentId,
      targetAgentLabel: stepTarget.label,
      toolId: s.toolId,
      toolInput: sanitizeToolInputRecord(s.toolInput),
      riskLevel: tool.riskLevel,
      permissionStatus: perm.permissionStatus,
      status: 'pending',
      attemptCount: 0,
      maxAttempts: ORCHESTRATOR_DEFAULT_STEP_MAX_ATTEMPTS,
      outputSummary: '',
      errorMessage: perm.permissionStatus === 'denied' ? perm.reason : '',
      createdAt: now,
      updatedAt: now,
    };
  });

  const lowConfidence = rawPlan.confidenceScore < ORCHESTRATOR_CONFIDENCE_ESCALATION_THRESHOLD;
  const highUncertainty = rawPlan.uncertaintyLevel === 'high';
  const requiresEscalation =
    rawPlan.requiresHumanEscalation ||
    hasSensitiveTool ||
    lowConfidence ||
    highUncertainty;

  const escalationReasons: string[] = [];
  if (rawPlan.escalationReason) escalationReasons.push(rawPlan.escalationReason);
  if (hasSensitiveTool && escalationReasons.length === 0) {
    escalationReasons.push('Sensitive or irreversible external action requires human approval.');
  }
  if (lowConfidence) {
    escalationReasons.push(
      `Confidence score (${rawPlan.confidenceScore}%) is below the ${ORCHESTRATOR_CONFIDENCE_ESCALATION_THRESHOLD}% autonomous threshold.`
    );
  }
  if (highUncertainty) {
    escalationReasons.push(
      rawPlan.uncertaintyReason || 'High uncertainty requires human clarification.'
    );
  }

  const combinedEscalationReason = escalationReasons.join(' ').slice(0, 600);

  let updatedTask = orchestratorStore.updateTask(task.id, {
    title: rawPlan.taskTitle.slice(0, 180),
    status: 'executing',
    intentCategory: rawPlan.intentCategory,
    intentSummary: rawPlan.intentSummary.slice(0, 600),
    selectedAgentId: rawPlan.selectedAgentId,
    selectedAgentLabel: selectedAgent.label,
    routingRationale: rawPlan.routingRationale.slice(0, 400),
    confidenceScore: rawPlan.confidenceScore,
    uncertaintyLevel: rawPlan.uncertaintyLevel,
    uncertaintyReason: rawPlan.uncertaintyReason.slice(0, 600),
    requiresHumanEscalation: requiresEscalation,
    escalationReason: combinedEscalationReason,
    escalationStatus: requiresEscalation ? 'pending' : 'none',
    totalSteps: builtSteps.length,
    completedSteps: 0,
    totalTokens: task.totalTokens + planTokens,
  });
  orchestratorStore.replaceSteps(task.id, builtSteps);

  logAndEmit(
    {
      taskId: task.id,
      organizationId: task.organizationId,
      userId: task.userId,
      level: 'info',
      phase: 'decomposition',
      message: `Decomposed task into ${builtSteps.length} governed step(s).`,
    },
    params.callbacks
  );

  if (requiresEscalation) {
    logAndEmit(
      {
        taskId: task.id,
        organizationId: task.organizationId,
        userId: task.userId,
        level: 'warning',
        phase: 'escalation',
        message: `Human escalation triggered: ${combinedEscalationReason}`,
      },
      params.callbacks
    );
  }

  emitTaskUpdate(task.id, task.userId, params.callbacks);

  // Retrieve authorized indexed Knowledge Hub references if task is in organization scope
  const preloadedKnowledgeCitations =
    task.scope === 'organization'
      ? knowledgeStore.retrieveForAiContext({
          organizationId: task.organizationId,
          userId: task.userId,
          query: task.userPrompt,
          limit: 4,
        })
      : [];

  // Execute decomposed steps sequentially (hub-and-spoke only; never agent-to-agent)
  const completedStepsResults: OrchestrationStepRecord[] = [];
  const previousStepSummaries: string[] = [];
  const marketingContextMatch = isMarketingRelatedPrompt(task.userPrompt);
  if (task.scope === 'organization' && marketingContextMatch) {
    const marketingContext = getMarketingAiContext({
      organizationId: task.organizationId,
      userId: task.userId,
    });
    if (marketingContext) previousStepSummaries.push(marketingContext);
  }
  if (
    preloadedKnowledgeCitations.length > 0 &&
    !builtSteps.some((s) => s.toolId === 'knowledge:search')
  ) {
    previousStepSummaries.push(
      `Verified Company Knowledge Hub Citations:\n${preloadedKnowledgeCitations
        .map(
          (c) =>
            `[Source: "${c.sourceTitle}" | Collection: "${c.collectionName}" | id=${c.sourceId}] ${c.snippet}`
        )
        .join('\n')}`
    );
  }
  for (const step of builtSteps) {
    const resultStep = await executeSingleStep({
      task: updatedTask,
      step,
      previousStepSummaries,
      orgContext,
      connectedIntegrations,
      attachments: params.attachments,
      userEmail: params.userEmail,
      googleAccessToken: params.googleAccessToken,
      fetchImpl: params.fetchImpl,
      abortSignal: params.abortSignal,
      callbacks: params.callbacks,
    });
    completedStepsResults.push(resultStep);
    if (resultStep.status === 'completed' && resultStep.outputSummary) {
      previousStepSummaries.push(
        `Step ${resultStep.stepIndex + 1} (${resultStep.title}): ${resultStep.outputSummary.slice(0, 500)}`
      );
    }

    const finishedCount = completedStepsResults.filter(
      (s) => s.status === 'completed'
    ).length;
    updatedTask = orchestratorStore.updateTask(task.id, {
      completedSteps: finishedCount,
    });
  }

  const anyAwaitingApproval = completedStepsResults.some(
    (s) => s.status === 'awaiting_approval'
  );
  const anyCompleted = completedStepsResults.some((s) => s.status === 'completed');
  const anyFailed = completedStepsResults.some((s) => s.status === 'failed');

  let finalTaskStatus: OrchestrationTaskRecord['status'] = 'completed';
  if (anyAwaitingApproval) {
    finalTaskStatus = 'awaiting_approval';
  } else if (requiresEscalation) {
    finalTaskStatus = 'escalated';
  } else if (anyFailed && !anyCompleted) {
    finalTaskStatus = 'failed';
  } else if (anyFailed) {
    finalTaskStatus = 'completed';
  }

  const firstFailureError =
    completedStepsResults.find((s) => s.status === 'failed')?.errorMessage || '';

  const effectiveRequiresEscalation = requiresEscalation || anyAwaitingApproval;
  const effectiveEscalationStatus = effectiveRequiresEscalation
    ? updatedTask.escalationStatus === 'approved' ||
      updatedTask.escalationStatus === 'declined'
      ? updatedTask.escalationStatus
      : 'pending'
    : 'none';
  const effectiveEscalationReason =
    updatedTask.escalationReason ||
    (anyAwaitingApproval
      ? 'A Specialist Agent step requires human approval before proceeding.'
      : '');

  updatedTask = orchestratorStore.updateTask(task.id, {
    status: finalTaskStatus,
    requiresHumanEscalation: effectiveRequiresEscalation,
    escalationStatus: effectiveEscalationStatus,
    escalationReason: effectiveEscalationReason.slice(0, 600),
    errorMessage: finalTaskStatus === 'failed' ? firstFailureError : '',
  });
  emitTaskUpdate(task.id, task.userId, params.callbacks);

  // Aggregate final understandable result grounded strictly in verified step outputs
  const aggregation = await modelClient.aggregateResult(
    {
      task: updatedTask,
      steps: completedStepsResults,
      organizationContext: orgContext,
      userDisplayName: params.userDisplayName,
      onStreamReset: params.callbacks?.onStreamReset,
    },
    (delta) => {
      params.callbacks?.onDelta?.(delta);
    },
    params.abortSignal
  );

  const totalTokens = updatedTask.totalTokens + aggregation.usage.totalTokens;
  updatedTask = orchestratorStore.updateTask(task.id, {
    finalSummary: aggregation.summary.slice(0, 32000),
    totalTokens,
  });

  logAndEmit(
    {
      taskId: task.id,
      organizationId: task.organizationId,
      userId: task.userId,
      level: 'info',
      phase: 'aggregation',
      message: `Task finished with status "${finalTaskStatus}".`,
    },
    params.callbacks
  );

  const combinedPromptTokens = planPromptTokens + aggregation.usage.promptTokens;
  const combinedCompletionTokens = planCompletionTokens + aggregation.usage.completionTokens;

  if (updatedTask.conversationId && updatedTask.assistantMessageId) {
    conversationStore.saveAssistantMessage({
      conversationId: updatedTask.conversationId,
      userId: updatedTask.userId,
      messageId: updatedTask.assistantMessageId,
      content: aggregation.summary,
      provider: modelClient.id,
      model: modelClient.model,
      status: finalTaskStatus === 'failed' ? 'error' : 'completed',
      errorMessage: finalTaskStatus === 'failed' ? firstFailureError : '',
      promptTokens: combinedPromptTokens,
      completionTokens: combinedCompletionTokens,
      totalTokens,
      citations: preloadedKnowledgeCitations,
    });
  }

  conversationStore.recordUsage({
    organizationId: updatedTask.organizationId,
    userId: updatedTask.userId,
    conversationId: updatedTask.conversationId || 'orchestrator_task',
    messageId: updatedTask.assistantMessageId || updatedTask.id,
    provider: modelClient.id,
    model: modelClient.model,
    status: finalTaskStatus === 'failed' ? 'error' : 'success',
    promptTokens: combinedPromptTokens,
    completionTokens: combinedCompletionTokens,
    totalTokens,
    latencyMs: aggregation.latencyMs,
    module: 'orchestrator',
  });

  if (updatedTask.scope === 'organization') {
    analyticsStore.recordActivityEvent({
      organizationId: updatedTask.organizationId,
      dedupeKey: `otask_${finalTaskStatus}:${updatedTask.id}:r${updatedTask.retryCount}`,
      category: 'orchestrator',
      eventType: `orchestrator_task_${finalTaskStatus}`,
      status:
        finalTaskStatus === 'failed'
          ? 'error'
          : finalTaskStatus === 'awaiting_approval' || finalTaskStatus === 'escalated'
            ? 'warning'
            : 'success',
      actorUserId: updatedTask.userId,
      actorEmail: params.userEmail,
      title: `Orchestrator: ${updatedTask.title} (${finalTaskStatus.replace(/_/g, ' ')})`,
      summary: `${updatedTask.selectedAgentLabel} · ${updatedTask.completedSteps}/${updatedTask.totalSteps} steps · ${updatedTask.confidenceScore}% confidence`,
      resourceType: 'orchestration_task',
      resourceId: updatedTask.id,
      metadata: {
        intentCategory: updatedTask.intentCategory,
        confidenceScore: updatedTask.confidenceScore,
        totalTokens,
      },
      createdAt: updatedTask.updatedAt,
    });
  }

  if (
    updatedTask.scope === 'organization' &&
    (finalTaskStatus === 'awaiting_approval' || finalTaskStatus === 'escalated')
  ) {
    const waitingWithIntegration = completedStepsResults.find(
      (s) => s.status === 'awaiting_approval' && Boolean(s.approvalId)
    );
    const existingByTask = approvalStore.findByTaskId(
      updatedTask.organizationId,
      updatedTask.id
    );
    const existingByIntegration = waitingWithIntegration?.approvalId
      ? approvalStore.findByIntegrationApprovalId(
          updatedTask.organizationId,
          waitingWithIntegration.approvalId
        )
      : null;

    const aiExplanationText = [
      updatedTask.escalationReason ||
        'Orchestrator paused for human sign-off prior to execution.',
      updatedTask.routingRationale ? `Routing: ${updatedTask.routingRationale}` : '',
      updatedTask.uncertaintyReason
        ? `Uncertainty note: ${updatedTask.uncertaintyReason}`
        : '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 2000);

    if (existingByIntegration && !existingByTask) {
      approvalStore.updateRequest(updatedTask.organizationId, existingByIntegration.id, {
        sourceTaskId: updatedTask.id,
        sourceStepId: waitingWithIntegration!.id,
        aiConfidenceScore: updatedTask.confidenceScore,
        uncertaintyLevel: updatedTask.uncertaintyLevel,
        aiExplanation: aiExplanationText,
        canExecuteOnApprove: true,
      });
    } else if (!existingByTask) {
      const hasSensitiveStep = completedStepsResults.some(
        (s) =>
          s.permissionStatus === 'approval_required' || s.riskLevel === 'sensitive_write'
      );
      createApprovalRequestRecord({
        organizationId: updatedTask.organizationId,
        requestedBy: updatedTask.userId,
        requestedByEmail: params.userEmail,
        actorRole: params.userRole,
        sourceType: 'orchestrator',
        sourceTaskId: updatedTask.id,
        sourceStepId:
          completedStepsResults.find((s) => s.status === 'awaiting_approval')?.id || '',
        title: updatedTask.title.slice(0, 180),
        actionSummary: (
          updatedTask.escalationReason ||
          updatedTask.intentSummary ||
          updatedTask.userPrompt
        ).slice(0, 600),
        riskLevel: hasSensitiveStep
          ? 'high'
          : updatedTask.uncertaintyLevel === 'high'
            ? 'high'
            : 'medium',
        requiredReviewerRole: hasSensitiveStep ? 'admin' : 'specialist_or_admin',
        aiConfidenceScore: updatedTask.confidenceScore,
        uncertaintyLevel: updatedTask.uncertaintyLevel,
        aiExplanation: aiExplanationText,
        originalPreview: updatedTask.userPrompt.slice(0, 2000),
        proposedPreview: (
          updatedTask.finalSummary || updatedTask.intentSummary
        ).slice(0, 2000),
        canExecuteOnApprove: true,
      });
    }
  }

  return emitTaskUpdate(task.id, task.userId, params.callbacks);
}

export async function runOrchestrationTask(params: {
  userId: string;
  userEmail: string;
  userDisplayName?: string;
  organizationId?: string | null;
  conversationId?: string;
  prompt: string;
  attachments?: AiAttachmentInput[];
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
  abortSignal?: AbortSignal;
  callbacks?: OrchestratorStreamCallbacks;
}): Promise<{
  bundle: OrchestrationTaskBundle;
  conversation?: ConversationRecord;
  userMessage?: ConversationMessageRecord;
  assistantMessage?: ConversationMessageRecord;
}> {
  const trimmedPrompt = params.prompt.trim();
  const attachments = params.attachments || [];
  if (!trimmedPrompt && attachments.length === 0) {
    throw new ValidationError('Please provide a task request or attach a file.');
  }

  const { organizationId, scope, userRole } = orchestratorStore.resolveScope(
    params.userId,
    params.organizationId,
    'orchestrator:run'
  );

  if (scope === 'organization') {
    assertWithinUsageLimit(organizationId, 'aiRequests', {
      actorUserId: params.userId,
    });
    assertWithinUsageLimit(organizationId, 'aiTokens', {
      actorUserId: params.userId,
    });
  }

  const attachmentMeta: AttachmentMetadata[] = attachments.map((a) => ({
    id: a.id,
    name: a.name,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
  }));

  let conversation: ConversationRecord | undefined;
  let userMessage: ConversationMessageRecord | undefined;
  let history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const assistantMessageId = `msg_${generateSecureToken(10)}`;

  const taskId = `otask_${generateSecureToken(10)}`;
  const modelClient = getOrchestratorModelClient();

  if (params.conversationId) {
    const appended = conversationStore.appendUserMessage({
      conversationId: params.conversationId,
      userId: params.userId,
      content: trimmedPrompt,
      attachments: attachmentMeta,
    });
    conversation = appended.conversation;
    userMessage = appended.userMessage;
    history = appended.historyBeforeTurn.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    params.callbacks?.onConversationStart?.({
      conversation,
      userMessage,
      assistantMessageId,
      taskId,
    });
  }

  const now = new Date().toISOString();
  const initialTask: OrchestrationTaskRecord = {
    id: taskId,
    organizationId: conversation ? conversation.organizationId : organizationId,
    userId: params.userId,
    conversationId: conversation?.id || '',
    userMessageId: userMessage?.id,
    assistantMessageId: conversation ? assistantMessageId : undefined,
    scope: conversation ? conversation.scope : scope,
    title: deriveConversationTitle(
      trimmedPrompt,
      attachmentMeta.map((a) => a.name)
    ),
    userPrompt: trimmedPrompt || 'Analyze attached files.',
    attachmentsSummary: formatAttachmentSummary(attachmentMeta),
    status: 'queued',
    intentCategory: 'general_advisory',
    intentSummary: '',
    selectedAgentId: 'general-coordinator',
    selectedAgentLabel: 'General Workspace Coordinator',
    routingRationale: '',
    confidenceScore: 0,
    uncertaintyLevel: 'medium',
    uncertaintyReason: '',
    requiresHumanEscalation: false,
    escalationReason: '',
    escalationStatus: 'none',
    totalSteps: 0,
    completedSteps: 0,
    retryCount: 0,
    maxRetries: ORCHESTRATOR_MAX_TASK_RETRIES,
    finalSummary: '',
    errorMessage: '',
    reviewedBy: '',
    decisionNote: '',
    provider: modelClient.id,
    model: modelClient.model,
    totalTokens: 0,
    createdAt: now,
    updatedAt: now,
  };

  orchestratorStore.createTask(initialTask);

  const bundle = await runPlanAndExecuteForTask({
    task: initialTask,
    userRole,
    userEmail: params.userEmail,
    userDisplayName: params.userDisplayName,
    attachments,
    history,
    googleAccessToken: params.googleAccessToken,
    fetchImpl: params.fetchImpl,
    abortSignal: params.abortSignal,
    callbacks: params.callbacks,
  });

  if (conversation) {
    const convWithMsgs = conversationStore.getConversationWithMessages(
      conversation.id,
      params.userId
    );
    const assistantMessage = convWithMsgs.messages.find(
      (m) => m.id === assistantMessageId
    );
    return {
      bundle,
      conversation: convWithMsgs.conversation,
      userMessage,
      assistantMessage,
    };
  }

  return { bundle };
}

export async function retryOrchestrationTask(params: {
  taskId: string;
  userId: string;
  userEmail: string;
  userDisplayName?: string;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
  abortSignal?: AbortSignal;
  callbacks?: OrchestratorStreamCallbacks;
}): Promise<OrchestrationTaskBundle> {
  const existing = orchestratorStore.assertTaskAccess(params.taskId, params.userId, {
    allowReviewer: true,
  });

  if (existing.retryCount >= existing.maxRetries) {
    throw new ConflictError(
      `Maximum retry limit (${existing.maxRetries}) reached for this orchestration task.`
    );
  }

  const nextRetry = existing.retryCount + 1;
  const resetTask = orchestratorStore.updateTask(existing.id, {
    status: 'planning',
    retryCount: nextRetry,
    errorMessage: '',
  });

  logAndEmit(
    {
      taskId: existing.id,
      organizationId: existing.organizationId,
      userId: params.userId,
      level: 'warning',
      phase: 'retry',
      message: `Task retry #${nextRetry} initiated by user.`,
    },
    params.callbacks
  );

  if (existing.scope === 'organization') {
    teamStore.assertPermission(
      existing.organizationId,
      params.userId,
      'orchestrator:run',
      'You do not have "orchestrator:run" permission in this organization.'
    );
  }

  const { userRole } = orchestratorStore.resolveScope(
    existing.userId,
    existing.organizationId,
    'orchestrator:run'
  );

  return runPlanAndExecuteForTask({
    task: resetTask,
    userRole,
    userEmail: params.userEmail,
    userDisplayName: params.userDisplayName,
    attachments: [],
    history: [],
    googleAccessToken: params.googleAccessToken,
    fetchImpl: params.fetchImpl,
    abortSignal: params.abortSignal,
    callbacks: params.callbacks,
  });
}

export async function decideOrchestratorEscalation(params: {
  taskId: string;
  reviewerUserId: string;
  decision: 'approve' | 'decline';
  decisionNote?: string;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
  skipApprovalMirror?: boolean;
}): Promise<OrchestrationTaskBundle> {
  const existing = orchestratorStore.assertTaskAccess(
    params.taskId,
    params.reviewerUserId,
    { allowReviewer: true }
  );

  const bundle = orchestratorStore.getTaskBundle(existing.id, params.reviewerUserId, {
    allowReviewer: true,
  });
  const waitingSteps = bundle.steps.filter((s) => s.status === 'awaiting_approval');

  let reviewerRole: OrganizationRole = 'admin';
  if (existing.scope === 'organization') {
    const perms = teamStore.assertPermission(
      existing.organizationId,
      params.reviewerUserId,
      'approvals:review',
      'You do not have permission to approve or decline escalated tasks.'
    );
    const hasSensitiveStep = waitingSteps.some(
      (s) =>
        s.permissionStatus === 'approval_required' || s.riskLevel === 'sensitive_write'
    );
    if (
      hasSensitiveStep &&
      !perms.effectivePermissions.includes('approvals:review_high_risk')
    ) {
      throw new ForbiddenError(
        'This escalation contains a sensitive external action and requires "approvals:review_high_risk" permission.'
      );
    }
    reviewerRole = perms.effectiveRole;
  } else if (existing.userId !== params.reviewerUserId) {
    throw new ForbiddenError('You cannot review another user’s personal task.');
  }

  if (existing.escalationStatus !== 'pending') {
    throw new ConflictError(
      `This escalation has already been ${existing.escalationStatus}.`
    );
  }

  const trimmedNote = (params.decisionNote || '').trim().slice(0, 500);

  const syncLinkedApproval = (
    status: 'rejected' | 'executed' | 'execution_failed',
    noteText: string
  ) => {
    if (params.skipApprovalMirror || existing.scope !== 'organization') return;
    const linked = approvalStore.findByTaskId(existing.organizationId, existing.id);
    if (!linked) return;
    if (
      linked.status === 'rejected' ||
      linked.status === 'executed' ||
      linked.status === 'cancelled'
    ) {
      return;
    }
    approvalStore.updateRequest(existing.organizationId, linked.id, {
      status,
      reviewedBy: params.reviewerUserId,
      decisionNote: trimmedNote,
      executionSummary: noteText.slice(0, 1000),
    });
    approvalStore.appendAuditRecord({
      organizationId: existing.organizationId,
      approvalId: linked.id,
      actorId: params.reviewerUserId,
      actorEmail: '',
      actorRole: reviewerRole,
      eventType:
        status === 'rejected'
          ? 'rejected'
          : status === 'executed'
            ? 'executed'
            : 'execution_failed',
      fromStatus: linked.status,
      toStatus: status,
      note: noteText.slice(0, 1000),
    });
  };

  if (params.decision === 'decline') {
    for (const step of waitingSteps) {
      if (step.approvalId && existing.scope === 'organization') {
        try {
          await decideIntegrationApprovalService({
            organizationId: existing.organizationId,
            approvalId: step.approvalId,
            reviewerUserId: params.reviewerUserId,
            decision: 'decline',
            decisionNote: trimmedNote,
            skipApprovalMirror: true,
          });
        } catch {
          // Approval may already be processed independently
        }
      }
      orchestratorStore.updateStep(existing.id, step.id, {
        status: 'skipped',
        outputSummary: 'Declined by human reviewer before external execution.',
      });
    }

    const updatedSummary = [
      existing.finalSummary,
      `\n\n---\n**Human Review Decision: Declined**${trimmedNote ? ` — ${trimmedNote}` : ''}. No external sensitive actions were executed.`,
    ]
      .filter(Boolean)
      .join('');

    orchestratorStore.updateTask(existing.id, {
      status: 'failed',
      escalationStatus: 'declined',
      reviewedBy: params.reviewerUserId,
      decisionNote: trimmedNote,
      finalSummary: updatedSummary.slice(0, 32000),
    });

    orchestratorStore.appendLog({
      taskId: existing.id,
      organizationId: existing.organizationId,
      userId: params.reviewerUserId,
      level: 'warning',
      phase: 'escalation',
      message: `Escalation declined by reviewer.${trimmedNote ? ` Note: ${trimmedNote}` : ''}`,
    });

    syncLinkedApproval(
      'rejected',
      trimmedNote || 'Escalation declined in AI Workspace.'
    );

    if (existing.scope === 'organization') {
      const reviewerIdent = teamStore.resolveUserIdentity(params.reviewerUserId);
      analyticsStore.recordActivityEvent({
        organizationId: existing.organizationId,
        dedupeKey: `otask_esc_dec:${existing.id}`,
        category: 'orchestrator',
        eventType: 'orchestrator_escalation_declined',
        status: 'warning',
        actorUserId: params.reviewerUserId,
        actorEmail: reviewerIdent.email,
        title: `Orchestrator escalation declined: ${existing.title}`,
        summary: trimmedNote || 'Declined by human reviewer.',
        resourceType: 'orchestration_task',
        resourceId: existing.id,
      });
    }

    logger.info('Orchestrator escalation declined', {
      taskId: existing.id,
      organizationId: existing.organizationId,
      reviewerUserId: params.reviewerUserId,
    });

    return orchestratorStore.getTaskBundle(existing.id, params.reviewerUserId, {
      allowReviewer: true,
    });
  }

  // Approve branch
  const executionNotes: string[] = [];
  let hadFailure = false;

  for (const step of waitingSteps) {
    if (step.approvalId && existing.scope === 'organization') {
      try {
        const res = await decideIntegrationApprovalService({
          organizationId: existing.organizationId,
          approvalId: step.approvalId,
          reviewerUserId: params.reviewerUserId,
          decision: 'approve',
          decisionNote: trimmedNote,
          googleAccessToken: params.googleAccessToken,
          fetchImpl: params.fetchImpl,
          skipApprovalMirror: true,
        });
        const msg =
          res.executionResult?.summary ||
          `Executed approved action (${step.toolId}).`;
        orchestratorStore.updateStep(existing.id, step.id, {
          status: 'completed',
          outputSummary: msg.slice(0, 2000),
          errorMessage: '',
        });
        executionNotes.push(msg);
      } catch (err) {
        hadFailure = true;
        const errMsg =
          err instanceof Error ? err.message : 'Post-approval execution failed.';
        orchestratorStore.updateStep(existing.id, step.id, {
          status: 'failed',
          errorMessage: errMsg.slice(0, 500),
        });
        executionNotes.push(`Failed after approval: ${errMsg}`);
      }
    } else {
      orchestratorStore.updateStep(existing.id, step.id, {
        status: 'completed',
        outputSummary:
          'Reviewed and approved by human reviewer (manual/handoff action cleared).',
      });
      executionNotes.push('Cleared by human reviewer.');
    }
  }

  const nextCompletedCount = orchestratorStore
    .getTaskBundle(existing.id, params.reviewerUserId, { allowReviewer: true })
    .steps.filter((s) => s.status === 'completed').length;

  const updatedSummary = [
    existing.finalSummary,
    `\n\n---\n**Human Review Decision: Approved**${
      trimmedNote ? ` — ${trimmedNote}` : ''
    }${executionNotes.length > 0 ? `\n\nOutcome: ${executionNotes.join('; ')}` : ''}`,
  ]
    .filter(Boolean)
    .join('');

  orchestratorStore.updateTask(existing.id, {
    status: hadFailure ? 'failed' : 'completed',
    escalationStatus: 'approved',
    reviewedBy: params.reviewerUserId,
    decisionNote: trimmedNote,
    completedSteps: nextCompletedCount,
    errorMessage: hadFailure ? executionNotes.join('; ').slice(0, 500) : '',
    finalSummary: updatedSummary.slice(0, 32000),
  });

  orchestratorStore.appendLog({
    taskId: existing.id,
    organizationId: existing.organizationId,
    userId: params.reviewerUserId,
    level: hadFailure ? 'error' : 'info',
    phase: 'escalation',
    message: hadFailure
      ? `Escalation approved, but execution encountered an error: ${executionNotes.join('; ')}`
      : 'Escalation approved and resolved by reviewer.',
  });

  syncLinkedApproval(
    hadFailure ? 'execution_failed' : 'executed',
    executionNotes.join('; ') || 'Escalation approved and resolved.'
  );

  if (existing.scope === 'organization') {
    const reviewerIdent = teamStore.resolveUserIdentity(params.reviewerUserId);
    analyticsStore.recordActivityEvent({
      organizationId: existing.organizationId,
      dedupeKey: `otask_esc_app:${existing.id}`,
      category: 'orchestrator',
      eventType: hadFailure
        ? 'orchestrator_escalation_execution_failed'
        : 'orchestrator_escalation_approved',
      status: hadFailure ? 'error' : 'success',
      actorUserId: params.reviewerUserId,
      actorEmail: reviewerIdent.email,
      title: `Orchestrator escalation ${hadFailure ? 'failed after approval' : 'approved'}: ${existing.title}`,
      summary: executionNotes.join('; ') || 'Escalation approved and resolved.',
      resourceType: 'orchestration_task',
      resourceId: existing.id,
    });
  }

  logger.info('Orchestrator escalation approved', {
    taskId: existing.id,
    organizationId: existing.organizationId,
    reviewerUserId: params.reviewerUserId,
    hadFailure,
  });

  return orchestratorStore.getTaskBundle(existing.id, params.reviewerUserId, {
    allowReviewer: true,
  });
}
