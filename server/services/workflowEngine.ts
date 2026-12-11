import type { SpecialistAgentExecutionRecord } from '../lib/agents/types.ts';
import type { ApprovalRiskLevel } from '../lib/approvals/types.ts';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import type {
  ControlledToolId,
  OrchestrationTaskBundle,
} from '../lib/orchestrator/types.ts';
import type { OrganizationRole } from '../lib/tenant.ts';
import {
  renderWorkflowTemplate,
  selectOutgoingEdge,
  type WorkflowEvaluationContext,
} from '../lib/workflows/conditions.ts';
import {
  WORKFLOW_ALLOWED_AGENT_TOOLS,
  type WorkflowRunRecord,
  type WorkflowRunTriggerSource,
  type WorkflowStepDefinition,
  type WorkflowVersionRecord,
} from '../lib/workflows/types.ts';
import { executeSpecialistAgent } from './agentExecutor.ts';
import { createApprovalRequestRecord } from './approvalFactory.ts';
import { approvalStore } from './approvalStore.ts';
import { assertWithinUsageLimit } from './billingUsageService.ts';
import { knowledgeStore } from './knowledgeStore.ts';
import { runOrchestrationTask } from './orchestratorEngine.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';
import { workflowStore } from './workflowStore.ts';

const MAX_STEP_HOPS = 30;
const ALLOWED_TOOL_SET = new Set<string>(WORKFLOW_ALLOWED_AGENT_TOOLS);

export interface WorkflowExecutorHooks {
  searchKnowledge: typeof knowledgeStore.searchKnowledge;
  executeAgent: typeof executeSpecialistAgent;
  runOrchestrator: typeof runOrchestrationTask;
}

const defaultHooks: WorkflowExecutorHooks = {
  searchKnowledge: (params) => knowledgeStore.searchKnowledge(params),
  executeAgent: (params) => executeSpecialistAgent(params),
  runOrchestrator: (params) => runOrchestrationTask(params),
};

let activeHooks: WorkflowExecutorHooks = { ...defaultHooks };

export function setWorkflowExecutorHooksForTesting(
  overrides: Partial<WorkflowExecutorHooks> | null
): void {
  if (!overrides) {
    activeHooks = { ...defaultHooks };
    return;
  }
  activeHooks = {
    ...defaultHooks,
    ...overrides,
  };
}

function buildContext(
  run: WorkflowRunRecord
): WorkflowEvaluationContext {
  const executed = run.executedStepIds || [];
  const lastStepId = executed.length > 0 ? executed[executed.length - 1] : '';
  const lastOutput =
    lastStepId && run.contextState[lastStepId]
      ? (run.contextState[lastStepId] as Record<string, unknown>)
      : null;

  return {
    organizationId: run.organizationId,
    workflowName: run.workflowName,
    runId: run.id,
    input: run.inputPayload || {},
    steps: (run.contextState || {}) as Record<string, Record<string, unknown>>,
    lastOutput,
  };
}

function sanitizeWorkflowAgentTools(tools?: ControlledToolId[]): ControlledToolId[] {
  if (!tools || tools.length === 0) return ['workspace:read_context'];
  const filtered = tools.filter(
    (t) => !String(t).startsWith('integration:') && ALLOWED_TOOL_SET.has(t)
  );
  return filtered.length > 0 ? filtered : ['workspace:read_context'];
}

function findNextStepId(
  version: WorkflowVersionRecord,
  currentStep: WorkflowStepDefinition,
  context: WorkflowEvaluationContext
): {
  nextStepId: string | null;
  branchLabel: string;
  evaluationSummary: string;
} {
  const outgoing = version.edges.filter((e) => e.sourceStepId === currentStep.id);
  const selected = selectOutgoingEdge({
    step: currentStep,
    outgoingEdges: outgoing,
    context,
  });
  return {
    nextStepId: selected.selectedEdge ? selected.selectedEdge.targetStepId : null,
    branchLabel: selected.branchLabel,
    evaluationSummary: selected.evaluationSummary,
  };
}

function hasDownstreamApprovalOrCondition(
  version: WorkflowVersionRecord,
  stepId: string
): boolean {
  const outgoing = version.edges.filter((e) => e.sourceStepId === stepId);
  const stepMap = new Map(version.steps.map((s) => [s.id, s]));
  return outgoing.some((edge) => {
    const target = stepMap.get(edge.targetStepId);
    return target?.type === 'condition' || target?.type === 'human_approval';
  });
}

async function executeSingleStep(params: {
  run: WorkflowRunRecord;
  version: WorkflowVersionRecord;
  step: WorkflowStepDefinition;
  actorUserId: string;
  actorEmail: string;
  actorRole: OrganizationRole;
  maxRetries: number;
  baseAttemptCount: number;
}): Promise<{
  outcome: 'completed' | 'awaiting_approval' | 'failed';
  outputData?: Record<string, unknown>;
  outputSummary: string;
  errorMessage?: string;
  approvalId?: string;
  totalTokens?: number;
  branchLabel?: string;
  nextStepId?: string | null;
  attemptsUsed: number;
}> {
  const { run, version, step, actorUserId, actorEmail, actorRole } = params;
  const context = buildContext(run);

  if (step.type === 'trigger') {
    const outputSummary = `Triggered workflow "${run.workflowName}" (${run.triggerSource}).`;
    const next = findNextStepId(version, step, {
      ...context,
      steps: {
        ...context.steps,
        [step.id]: {
          triggeredBy: run.triggeredBy,
          triggerSource: run.triggerSource,
          outputSummary,
        },
      },
    });
    return {
      outcome: 'completed',
      outputData: {
        triggeredBy: run.triggeredBy,
        triggerSource: run.triggerSource,
        input: run.inputPayload,
        outputSummary,
      },
      outputSummary,
      branchLabel: next.branchLabel,
      nextStepId: next.nextStepId,
      attemptsUsed: 1,
    };
  }

  if (step.type === 'condition') {
    const decision = findNextStepId(version, step, context);
    workflowStore.appendAuditLog({
      organizationId: run.organizationId,
      workflowId: run.workflowId,
      runId: run.id,
      actorId: 'system',
      actorRole: 'system',
      eventType: 'branch_evaluated',
      stepId: step.id,
      message: decision.evaluationSummary,
    });
    return {
      outcome: 'completed',
      outputData: {
        branchLabel: decision.branchLabel,
        nextStepId: decision.nextStepId || '',
        outputSummary: decision.evaluationSummary,
      },
      outputSummary: decision.evaluationSummary,
      branchLabel: decision.branchLabel,
      nextStepId: decision.nextStepId,
      attemptsUsed: 1,
    };
  }

  if (step.type === 'output') {
    const rendered = renderWorkflowTemplate(
      step.config.outputTemplate?.trim() || '{{lastOutput.outputSummary}}',
      context
    ).trim();
    const outputSummary =
      rendered ||
      String(context.lastOutput?.outputSummary || 'Workflow run completed.');
    const next = findNextStepId(version, step, context);
    return {
      outcome: 'completed',
      outputData: {
        outputSummary,
      },
      outputSummary,
      branchLabel: next.branchLabel,
      nextStepId: next.nextStepId,
      attemptsUsed: 1,
    };
  }

  if (step.type === 'human_approval') {
    const existingStepRun = workflowStore.findStepRun(
      run.organizationId,
      run.id,
      step.id
    );
    if (existingStepRun && existingStepRun.status === 'completed') {
      const next = findNextStepId(version, step, context);
      return {
        outcome: 'completed',
        outputData: existingStepRun.outputData || {
          approved: true,
          approvalId: existingStepRun.approvalId,
          outputSummary: existingStepRun.outputSummary,
        },
        outputSummary: existingStepRun.outputSummary,
        approvalId: existingStepRun.approvalId,
        branchLabel: next.branchLabel,
        nextStepId: next.nextStepId,
        attemptsUsed: existingStepRun.attemptCount || 1,
      };
    }

    const title =
      renderWorkflowTemplate(step.config.approvalTitle || step.title, context).trim() ||
      `Workflow approval: ${step.title}`;
    const actionSummary =
      renderWorkflowTemplate(
        step.config.approvalSummary ||
          step.description ||
          `Review workflow checkpoint "${step.title}" before continuing.`,
        context
      ).trim();

    const riskLevel: ApprovalRiskLevel = step.config.riskLevel || 'high';
    const approval = createApprovalRequestRecord({
      organizationId: run.organizationId,
      requestedBy: actorUserId,
      requestedByEmail: actorEmail,
      actorRole,
      sourceType: 'workflow',
      sourceWorkflowRunId: run.id,
      sourceStepId: step.id,
      title,
      actionSummary,
      riskLevel,
      requiredReviewerRole: step.config.requiredReviewerRole || 'specialist_or_admin',
      assignedReviewerId: step.config.assignedReviewerId || '',
      aiConfidenceScore:
        typeof context.lastOutput?.confidenceScore === 'number'
          ? context.lastOutput.confidenceScore
          : 72,
      aiExplanation: `Workflow "${run.workflowName}" (v${run.versionNumber}) reached Human Approval gate "${step.title}". Execution is paused until an authorized reviewer approves or rejects.`,
      originalPreview: JSON.stringify(
        {
          workflow: run.workflowName,
          version: run.versionNumber,
          step: step.title,
          input: run.inputPayload,
        },
        null,
        2
      ).slice(0, 2000),
      proposedPreview: String(
        context.lastOutput?.outputSummary || actionSummary
      ).slice(0, 2000),
      canExecuteOnApprove: true,
    });

    const waitMsg = `Paused at Human Approval gate "${step.title}" (Approval ID: ${approval.id}).`;
    return {
      outcome: 'awaiting_approval',
      outputSummary: waitMsg,
      approvalId: approval.id,
      attemptsUsed: 1,
    };
  }

  // Retry-capable steps: knowledge_search, specialist_agent, orchestrator_task
  const totalAttemptsAllowed = 1 + Math.max(0, params.maxRetries);
  let lastErrorMsg = 'Step execution failed.';

  for (let localAttempt = 1; localAttempt <= totalAttemptsAllowed; localAttempt++) {
    const attemptNumber = params.baseAttemptCount + localAttempt;
    workflowStore.upsertStepRun({
      organizationId: run.organizationId,
      workflowId: run.workflowId,
      runId: run.id,
      step,
      status: 'running',
      attemptCount: attemptNumber,
      maxRetries: params.maxRetries,
    });

    try {
      if (step.type === 'knowledge_search') {
        const query =
          renderWorkflowTemplate(step.config.queryTemplate || '', context).trim() ||
          String(run.inputPayload.query || run.workflowName);
        const result = activeHooks.searchKnowledge({
          organizationId: run.organizationId,
          userId: actorUserId,
          query,
          collectionId: step.config.collectionId || undefined,
          limit: step.config.resultLimit ?? 5,
        });

        const summaryLines =
          result.hits.length > 0
            ? result.hits
                .map(
                  (hit, idx) =>
                    `[${idx + 1}] ${hit.sourceTitle} (${hit.collectionName}): ${hit.snippet}`
                )
                .join('\n')
            : `No indexed knowledge matches found for "${query}" (${result.indexedSourceCount} indexed sources scanned, ${result.pendingOrFailedExcludedCount} non-indexed sources excluded).`;

        const stepOutput: Record<string, unknown> = {
          query,
          hitCount: result.hits.length,
          indexedSourceCount: result.indexedSourceCount,
          pendingOrFailedExcludedCount: result.pendingOrFailedExcludedCount,
          citations: result.hits,
          outputSummary: summaryLines,
        };
        const next = findNextStepId(version, step, {
          ...context,
          steps: { ...context.steps, [step.id]: stepOutput },
          lastOutput: stepOutput,
        });
        return {
          outcome: 'completed',
          outputData: stepOutput,
          outputSummary: summaryLines,
          branchLabel: next.branchLabel,
          nextStepId: next.nextStepId,
          attemptsUsed: attemptNumber,
        };
      }

      if (step.type === 'specialist_agent') {
        const prompt =
          renderWorkflowTemplate(step.config.promptTemplate || '', context).trim() ||
          `Execute workflow task "${step.title}" for ${run.workflowName}.`;
        const safeTools = sanitizeWorkflowAgentTools(step.config.requestedTools);

        const execResult: SpecialistAgentExecutionRecord =
          await activeHooks.executeAgent({
            agentIdOrTarget: step.config.agentId!,
            userId: actorUserId,
            userEmail: actorEmail,
            organizationId: run.organizationId,
            prompt,
            parameters: {
              workflowId: run.workflowId,
              workflowRunId: run.id,
              stepId: step.id,
            },
            requestedTools: safeTools,
            triggerSource: 'workflow',
          });

        const stepOutput: Record<string, unknown> = {
          executionId: execResult.id,
          agentId: execResult.agentId,
          agentName: execResult.agentName,
          status: execResult.status,
          confidenceScore: execResult.confidenceScore,
          requiresHumanApproval: execResult.requiresHumanApproval,
          approvalReason: execResult.approvalReason,
          toolsUsed: execResult.toolsUsed,
          structuredOutput: execResult.structuredOutput,
          outputSummary: execResult.outputSummary,
          totalTokens: execResult.totalTokens,
        };

        // Safety gate: never silently skip agent human-approval escalation if graph lacks explicit condition/approval next
        if (
          (execResult.requiresHumanApproval ||
            execResult.status === 'awaiting_approval') &&
          !hasDownstreamApprovalOrCondition(version, step.id)
        ) {
          const approval = createApprovalRequestRecord({
            organizationId: run.organizationId,
            requestedBy: actorUserId,
            requestedByEmail: actorEmail,
            actorRole,
            sourceType: 'workflow',
            sourceWorkflowRunId: run.id,
            sourceStepId: step.id,
            sourceExecutionId: execResult.id,
            title: `Agent escalation: ${step.title}`,
            actionSummary:
              execResult.approvalReason ||
              `${execResult.agentName} flagged this step for mandatory human review.`,
            riskLevel: 'high',
            requiredReviewerRole: 'specialist_or_admin',
            aiConfidenceScore: execResult.confidenceScore,
            aiExplanation: execResult.approvalReason,
            proposedPreview: execResult.outputSummary.slice(0, 2000),
            canExecuteOnApprove: true,
          });
          return {
            outcome: 'awaiting_approval',
            outputData: stepOutput,
            outputSummary: `Specialist Agent "${execResult.agentName}" requires human approval (${approval.id}).`,
            approvalId: approval.id,
            totalTokens: execResult.totalTokens,
            attemptsUsed: attemptNumber,
          };
        }

        const next = findNextStepId(version, step, {
          ...context,
          steps: { ...context.steps, [step.id]: stepOutput },
          lastOutput: stepOutput,
        });
        return {
          outcome: 'completed',
          outputData: stepOutput,
          outputSummary: execResult.outputSummary,
          branchLabel: next.branchLabel,
          nextStepId: next.nextStepId,
          totalTokens: execResult.totalTokens,
          attemptsUsed: attemptNumber,
        };
      }

      if (step.type === 'orchestrator_task') {
        const prompt =
          renderWorkflowTemplate(
            step.config.orchestratorPromptTemplate || '',
            context
          ).trim() || `Coordinate workflow step "${step.title}"`;
        const { bundle }: { bundle: OrchestrationTaskBundle } =
          await activeHooks.runOrchestrator({
            userId: actorUserId,
            userEmail: actorEmail,
            userDisplayName: actorEmail,
            organizationId: run.organizationId,
            prompt,
          });

        if (bundle.task.status === 'failed') {
          throw new Error(
            bundle.task.errorMessage || 'AI Orchestrator execution failed.'
          );
        }

        const stepOutput: Record<string, unknown> = {
          taskId: bundle.task.id,
          status: bundle.task.status,
          intentCategory: bundle.task.intentCategory,
          selectedAgentId: bundle.task.selectedAgentId,
          confidenceScore: bundle.task.confidenceScore,
          requiresHumanEscalation: bundle.task.requiresHumanEscalation,
          outputSummary: bundle.task.finalSummary || bundle.task.intentSummary,
          totalTokens: bundle.task.totalTokens,
        };

        if (
          bundle.task.status === 'awaiting_approval' &&
          !hasDownstreamApprovalOrCondition(version, step.id)
        ) {
          const approval = createApprovalRequestRecord({
            organizationId: run.organizationId,
            requestedBy: actorUserId,
            requestedByEmail: actorEmail,
            actorRole,
            sourceType: 'workflow',
            sourceWorkflowRunId: run.id,
            sourceTaskId: bundle.task.id,
            sourceStepId: step.id,
            title: `Orchestrator escalation: ${step.title}`,
            actionSummary:
              bundle.task.escalationReason ||
              'Orchestrator step paused awaiting human sign-off.',
            riskLevel: 'high',
            requiredReviewerRole: 'specialist_or_admin',
            aiConfidenceScore: bundle.task.confidenceScore,
            aiExplanation: bundle.task.uncertaintyReason || bundle.task.escalationReason,
            proposedPreview: (
              bundle.task.finalSummary || bundle.task.intentSummary
            ).slice(0, 2000),
            canExecuteOnApprove: true,
          });
          return {
            outcome: 'awaiting_approval',
            outputData: stepOutput,
            outputSummary: `Orchestrator task ${bundle.task.id} paused awaiting Human Approval (${approval.id}).`,
            approvalId: approval.id,
            totalTokens: bundle.task.totalTokens,
            attemptsUsed: attemptNumber,
          };
        }

        const next = findNextStepId(version, step, {
          ...context,
          steps: { ...context.steps, [step.id]: stepOutput },
          lastOutput: stepOutput,
        });

        return {
          outcome: 'completed',
          outputData: stepOutput,
          outputSummary: String(stepOutput.outputSummary || ''),
          branchLabel: next.branchLabel,
          nextStepId: next.nextStepId,
          totalTokens: bundle.task.totalTokens,
          attemptsUsed: attemptNumber,
        };
      }
    } catch (err) {
      lastErrorMsg =
        err instanceof Error ? err.message : 'Workflow step execution failed.';

      if (localAttempt < totalAttemptsAllowed) {
        const updatedRun = workflowStore.getRun(run.organizationId, run.id);
        workflowStore.updateRun(run.organizationId, run.id, {
          retryCount: updatedRun.retryCount + 1,
        });
        workflowStore.appendAuditLog({
          organizationId: run.organizationId,
          workflowId: run.workflowId,
          runId: run.id,
          actorId: 'system',
          actorRole: 'system',
          eventType: 'step_retried',
          stepId: step.id,
          message: `Step "${step.title}" failed (attempt ${attemptNumber}): ${lastErrorMsg}. Retrying (${localAttempt}/${params.maxRetries})...`,
        });
        continue;
      }

      return {
        outcome: 'failed',
        outputSummary: '',
        errorMessage: lastErrorMsg,
        attemptsUsed: attemptNumber,
      };
    }
  }

  return {
    outcome: 'failed',
    outputSummary: '',
    errorMessage: lastErrorMsg,
    attemptsUsed: params.baseAttemptCount + totalAttemptsAllowed,
  };
}

export async function runWorkflowLoop(params: {
  organizationId: string;
  runId: string;
  startStepId: string;
  actorUserId: string;
  actorEmail: string;
  actorRole: OrganizationRole;
}): Promise<WorkflowRunRecord> {
  const workflow = workflowStore.getWorkflow(
    params.organizationId,
    workflowStore.getRun(params.organizationId, params.runId).workflowId
  );
  let run = workflowStore.getRun(params.organizationId, params.runId);
  const version = workflowStore.getVersion(
    params.organizationId,
    workflow.id,
    run.workflowVersionId
  );
  const stepMap = new Map(version.steps.map((s) => [s.id, s]));

  if (run.status === 'queued' || run.status === 'paused' || run.status === 'failed') {
    run = workflowStore.updateRun(params.organizationId, run.id, {
      status: 'running',
      errorMessage: '',
    });
    workflowStore.appendAuditLog({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      actorId: params.actorUserId,
      actorRole: params.actorRole,
      eventType: 'run_started',
      stepId: params.startStepId,
      message: `Executing workflow "${workflow.name}" v${version.versionNumber} from step "${params.startStepId}".`,
    });
  }

  let currentStepId: string | null = params.startStepId;
  let hops = 0;

  while (currentStepId) {
    // Re-check live run status before every step so Pause/Cancel takes immediate effect
    run = workflowStore.getRun(params.organizationId, run.id);
    if (run.status === 'paused' || run.status === 'cancelled') {
      return run;
    }

    hops += 1;
    if (hops > MAX_STEP_HOPS) {
      const msg = `Workflow stopped safely after exceeding ${MAX_STEP_HOPS} step hops (possible cycle detected).`;
      workflowStore.appendAuditLog({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        actorId: 'system',
        actorRole: 'system',
        eventType: 'run_failed',
        stepId: currentStepId,
        message: msg,
      });
      run = workflowStore.updateRun(params.organizationId, run.id, {
        status: 'failed',
        currentStepId,
        errorMessage: msg,
      });
      await drainWorkflowQueue({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        actorEmail: params.actorEmail,
      });
      return run;
    }

    const step = stepMap.get(currentStepId);
    if (!step) {
      const msg = `Referenced workflow step "${currentStepId}" was not found in v${version.versionNumber}.`;
      run = workflowStore.updateRun(params.organizationId, run.id, {
        status: 'failed',
        errorMessage: msg,
      });
      workflowStore.appendAuditLog({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        actorId: 'system',
        actorRole: 'system',
        eventType: 'run_failed',
        stepId: currentStepId,
        message: msg,
      });
      return run;
    }

    const prevStepRun = workflowStore.findStepRun(
      params.organizationId,
      run.id,
      step.id
    );
    const stepMaxRetries =
      workflow.failurePolicy === 'fail_fast'
        ? 0
        : step.config.maxRetries ?? workflow.defaultMaxRetries;
    const baseAttempt = prevStepRun?.attemptCount || 0;

    run = workflowStore.updateRun(params.organizationId, run.id, {
      currentStepId: step.id,
    });

    if (!(step.type === 'human_approval' && prevStepRun?.status === 'completed')) {
      workflowStore.upsertStepRun({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        step,
        status: 'running',
        attemptCount: baseAttempt + 1,
        maxRetries: stepMaxRetries,
      });
      workflowStore.appendAuditLog({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        actorId: params.actorUserId,
        actorRole: 'system',
        eventType: 'step_started',
        stepId: step.id,
        message: `Started step "${step.title}" (${step.type}).`,
      });
    }

    const result = await executeSingleStep({
      run,
      version,
      step,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      maxRetries: stepMaxRetries,
      baseAttemptCount: baseAttempt,
    });

    // Re-read status in case Pause/Cancel raced during async step
    const latestRunCheck = workflowStore.getRun(params.organizationId, run.id);
    if (latestRunCheck.status === 'cancelled') {
      return latestRunCheck;
    }

    if (result.outcome === 'awaiting_approval') {
      workflowStore.upsertStepRun({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        step,
        status: 'awaiting_approval',
        attemptCount: result.attemptsUsed,
        maxRetries: stepMaxRetries,
        approvalId: result.approvalId || '',
        outputData: result.outputData ?? null,
        outputSummary: result.outputSummary,
        totalTokens: result.totalTokens ?? 0,
      });
      run = workflowStore.updateRun(params.organizationId, run.id, {
        status: 'awaiting_approval',
        currentStepId: step.id,
        pendingApprovalId: result.approvalId || '',
        contextState: result.outputData
          ? { ...latestRunCheck.contextState, [step.id]: result.outputData }
          : latestRunCheck.contextState,
      });
      workflowStore.appendAuditLog({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        actorId: params.actorUserId,
        actorRole: 'system',
        eventType: 'approval_requested',
        stepId: step.id,
        message: result.outputSummary,
      });
      await drainWorkflowQueue({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        actorEmail: params.actorEmail,
      });
      return run;
    }

    if (result.outcome === 'failed') {
      workflowStore.upsertStepRun({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        step,
        status: 'failed',
        attemptCount: result.attemptsUsed,
        maxRetries: stepMaxRetries,
        errorMessage: result.errorMessage || 'Step failed',
      });
      workflowStore.appendAuditLog({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        actorId: 'system',
        actorRole: 'system',
        eventType: 'step_failed',
        stepId: step.id,
        message: `Step "${step.title}" failed: ${result.errorMessage || 'Unknown error'}`,
      });

      if (workflow.failurePolicy === 'continue_on_branch') {
        const fallbackEdge = version.edges.find(
          (e) => e.sourceStepId === step.id && e.isDefault
        );
        if (fallbackEdge) {
          const nextContext = {
            ...latestRunCheck.contextState,
            [step.id]: {
              failed: true,
              errorMessage: result.errorMessage || 'Step failed',
              outputSummary: `Step failed (${result.errorMessage}); continued via fallback branch.`,
            },
          };
          run = workflowStore.updateRun(params.organizationId, run.id, {
            contextState: nextContext,
          });
          currentStepId = fallbackEdge.targetStepId;
          continue;
        }
      }

      run = workflowStore.updateRun(params.organizationId, run.id, {
        status: 'failed',
        currentStepId: step.id,
        errorMessage: result.errorMessage || `Step "${step.title}" failed.`,
      });
      workflowStore.appendAuditLog({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        actorId: 'system',
        actorRole: 'system',
        eventType: 'run_failed',
        stepId: step.id,
        message: `Workflow run failed at step "${step.title}": ${run.errorMessage}`,
      });
      await drainWorkflowQueue({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        actorEmail: params.actorEmail,
      });
      return run;
    }

    // Step completed
    const nextExecuted = Array.from(
      new Set([...latestRunCheck.executedStepIds, step.id])
    );
    const nextContext = result.outputData
      ? { ...latestRunCheck.contextState, [step.id]: result.outputData }
      : latestRunCheck.contextState;

    workflowStore.upsertStepRun({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      step,
      status: 'completed',
      attemptCount: result.attemptsUsed,
      maxRetries: stepMaxRetries,
      approvalId: result.approvalId,
      branchTaken: result.branchLabel || '',
      outputData: result.outputData ?? null,
      outputSummary: result.outputSummary,
      errorMessage: '',
      totalTokens: result.totalTokens ?? 0,
    });

    workflowStore.appendAuditLog({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      actorId: params.actorUserId,
      actorRole: 'system',
      eventType: 'step_completed',
      stepId: step.id,
      message: `Completed step "${step.title}"${result.branchLabel ? ` -> ${result.branchLabel}` : ''}.`,
    });

    run = workflowStore.updateRun(params.organizationId, run.id, {
      contextState: nextContext,
      executedStepIds: nextExecuted,
      completedStepCount: nextExecuted.length,
      finalSummary:
        step.type === 'output' || !result.nextStepId
          ? result.outputSummary || latestRunCheck.finalSummary
          : latestRunCheck.finalSummary,
    });

    if (latestRunCheck.status === 'paused') {
      if (result.nextStepId) {
        workflowStore.updateRun(params.organizationId, run.id, {
          currentStepId: result.nextStepId,
        });
      }
      return workflowStore.getRun(params.organizationId, run.id);
    }

    currentStepId = result.nextStepId ?? null;
  }

  // Reached end of active branch cleanly
  const finished = workflowStore.updateRun(params.organizationId, run.id, {
    status: 'completed',
    currentStepId: '',
    pendingApprovalId: '',
    errorMessage: '',
  });
  workflowStore.appendAuditLog({
    organizationId: params.organizationId,
    workflowId: workflow.id,
    runId: run.id,
    actorId: params.actorUserId,
    actorRole: 'system',
    eventType: 'run_completed',
    message: `Workflow "${workflow.name}" completed ${finished.completedStepCount} step(s).`,
  });

  await drainWorkflowQueue({
    organizationId: params.organizationId,
    workflowId: workflow.id,
    actorEmail: params.actorEmail,
  });

  return finished;
}

export async function drainWorkflowQueue(params: {
  organizationId: string;
  workflowId: string;
  actorEmail?: string;
}): Promise<void> {
  const workflow = workflowStore.getWorkflow(params.organizationId, params.workflowId);
  if (workflow.status !== 'active') return;

  const runningCount = workflowStore.countRunningForWorkflow(
    params.organizationId,
    params.workflowId
  );
  if (runningCount >= workflow.maxConcurrentRuns) return;

  const queued = workflowStore.listQueuedRunsForWorkflow(
    params.organizationId,
    params.workflowId
  );
  if (queued.length === 0) return;

  const nextRun = queued[0];
  let role: OrganizationRole = 'member';
  try {
    role = organizationStore.requireMemberContext(
      params.organizationId,
      nextRun.triggeredBy
    ).role;
  } catch {
    return;
  }

  const startStepId =
    nextRun.currentStepId ||
    workflowStore.getVersion(
      params.organizationId,
      workflow.id,
      nextRun.workflowVersionId
    ).steps.find((s) => s.type === 'trigger')?.id;
  if (!startStepId) return;

  setImmediate(() => {
    void runWorkflowLoop({
      organizationId: params.organizationId,
      runId: nextRun.id,
      startStepId,
      actorUserId: nextRun.triggeredBy,
      actorEmail: params.actorEmail || nextRun.triggeredBy,
      actorRole: role,
    }).catch((err) => {
      logger.error('Failed to drain queued workflow run', {
        runId: nextRun.id,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    });
  });
}

export async function triggerWorkflowRunService(params: {
  organizationId: string;
  workflowId: string;
  userId: string;
  userEmail: string;
  triggerSource: WorkflowRunTriggerSource;
  idempotencyKey?: string;
  input?: Record<string, unknown>;
  executionMode?: 'sync' | 'async';
}) {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'workflows:execute',
    'You do not have permission to execute workflow runs in this organization.'
  );
  const ctx = { role: perms.effectiveRole };
  const workflow = workflowStore.getWorkflow(params.organizationId, params.workflowId);

  if (workflow.status !== 'active') {
    throw new ConflictError(
      `Workflow "${workflow.name}" is currently "${workflow.status}". Activate it before executing runs.`
    );
  }

  const version = workflowStore.getVersion(
    params.organizationId,
    workflow.id,
    workflow.activeVersionId
  );
  const triggerStep = version.steps.find((s) => s.type === 'trigger');
  if (!triggerStep) {
    throw new ValidationError('Workflow version has no Trigger step.');
  }

  const inputPayload = params.input || {};
  const idempotencyKey = (params.idempotencyKey || '').trim();

  const dup = workflowStore.findDuplicateRun({
    organizationId: params.organizationId,
    workflowId: workflow.id,
    idempotencyKey,
    inputPayload,
    preventDuplicateActiveRuns: workflow.preventDuplicateActiveRuns,
    deduplicationWindowSeconds: workflow.deduplicationWindowSeconds,
  });
  if (dup) {
    throw new ConflictError(dup.reason);
  }

  assertWithinUsageLimit(params.organizationId, 'workflowRuns', {
    actorUserId: params.userId,
  });

  const run = workflowStore.createRun({
    organizationId: params.organizationId,
    workflow,
    version,
    triggerSource: params.triggerSource,
    triggeredBy: params.userId,
    idempotencyKey,
    inputPayload,
    initialStepId: triggerStep.id,
  });

  workflowStore.appendAuditLog({
    organizationId: params.organizationId,
    workflowId: workflow.id,
    runId: run.id,
    actorId: params.userId,
    actorRole: ctx.role,
    eventType: 'run_queued',
    stepId: triggerStep.id,
    message: `Run ${run.id} queued on v${version.versionNumber}${idempotencyKey ? ` (key: ${idempotencyKey})` : ''}.`,
  });

  const runningCount = workflowStore.countRunningForWorkflow(
    params.organizationId,
    workflow.id
  );
  if (runningCount >= workflow.maxConcurrentRuns) {
    workflowStore.appendAuditLog({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      actorId: 'system',
      actorRole: 'system',
      eventType: 'run_queued',
      stepId: triggerStep.id,
      message: `Concurrency limit (${workflow.maxConcurrentRuns}) reached; run remains queued.`,
    });
    return {
      run: workflowStore.getRun(params.organizationId, run.id),
      workflow,
      version,
      stepRuns: workflowStore.listStepRuns(params.organizationId, run.id),
      auditLogs: workflowStore.listAuditLogs(params.organizationId, run.id),
    };
  }

  if (params.executionMode === 'async') {
    setImmediate(() => {
      void runWorkflowLoop({
        organizationId: params.organizationId,
        runId: run.id,
        startStepId: triggerStep.id,
        actorUserId: params.userId,
        actorEmail: params.userEmail,
        actorRole: ctx.role,
      }).catch((err) => {
        logger.error('Async workflow run failed', {
          runId: run.id,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      });
    });
  } else {
    await runWorkflowLoop({
      organizationId: params.organizationId,
      runId: run.id,
      startStepId: triggerStep.id,
      actorUserId: params.userId,
      actorEmail: params.userEmail,
      actorRole: ctx.role,
    });
  }

  return {
    run: workflowStore.getRun(params.organizationId, run.id),
    workflow,
    version,
    stepRuns: workflowStore.listStepRuns(params.organizationId, run.id),
    auditLogs: workflowStore.listAuditLogs(params.organizationId, run.id),
  };
}

function assertRunControllerAuthorized(params: {
  organizationId: string;
  userId: string;
  run: WorkflowRunRecord;
}): { role: OrganizationRole } {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'workflows:execute',
    'You do not have permission to control workflow runs.'
  );
  const canControlAnyRun = teamStore.hasAnyPermission(
    params.organizationId,
    params.userId,
    ['workflows:author', 'approvals:review']
  );
  if (!canControlAnyRun && params.run.triggeredBy !== params.userId) {
    throw new ForbiddenError(
      'You can only pause, resume, retry, or cancel workflow runs you started.'
    );
  }
  return { role: perms.effectiveRole };
}

export async function pauseWorkflowRunService(params: {
  organizationId: string;
  runId: string;
  userId: string;
  note?: string;
}) {
  const existing = workflowStore.getRun(params.organizationId, params.runId);
  const { role } = assertRunControllerAuthorized({
    organizationId: params.organizationId,
    userId: params.userId,
    run: existing,
  });

  if (existing.status !== 'queued' && existing.status !== 'running') {
    throw new ConflictError(
      `Only queued or running workflow runs can be paused (current status: "${existing.status}").`
    );
  }

  const updated = workflowStore.updateRun(params.organizationId, existing.id, {
    status: 'paused',
  });
  workflowStore.appendAuditLog({
    organizationId: params.organizationId,
    workflowId: existing.workflowId,
    runId: existing.id,
    actorId: params.userId,
    actorRole: role,
    eventType: 'run_paused',
    stepId: existing.currentStepId,
    message: params.note?.trim() || 'Workflow run paused by operator.',
  });

  await drainWorkflowQueue({
    organizationId: params.organizationId,
    workflowId: existing.workflowId,
  });

  return {
    run: updated,
    workflow: workflowStore.getWorkflow(params.organizationId, existing.workflowId),
    version: workflowStore.getVersion(
      params.organizationId,
      existing.workflowId,
      existing.workflowVersionId
    ),
    stepRuns: workflowStore.listStepRuns(params.organizationId, existing.id),
    auditLogs: workflowStore.listAuditLogs(params.organizationId, existing.id),
  };
}

export async function resumeWorkflowRunService(params: {
  organizationId: string;
  runId: string;
  userId: string;
  userEmail: string;
  note?: string;
  executionMode?: 'sync' | 'async';
}) {
  const existing = workflowStore.getRun(params.organizationId, params.runId);
  const { role } = assertRunControllerAuthorized({
    organizationId: params.organizationId,
    userId: params.userId,
    run: existing,
  });

  if (existing.status === 'awaiting_approval') {
    throw new ForbiddenError(
      'Cannot bypass Human Approval gate. Approve or reject the linked request in the Human Approval Center.'
    );
  }

  if (existing.status !== 'paused') {
    throw new ConflictError(
      `Only paused workflow runs can be resumed (current status: "${existing.status}").`
    );
  }

  const workflow = workflowStore.getWorkflow(
    params.organizationId,
    existing.workflowId
  );
  const version = workflowStore.getVersion(
    params.organizationId,
    existing.workflowId,
    existing.workflowVersionId
  );

  let resumeStepId = existing.currentStepId;
  if (!resumeStepId) {
    resumeStepId = version.steps.find((s) => s.type === 'trigger')?.id || '';
  }

  // If the step that was recorded as current already completed right before pause, advance to its outgoing edge
  const currentStepRun = resumeStepId
    ? workflowStore.findStepRun(params.organizationId, existing.id, resumeStepId)
    : null;
  if (currentStepRun && currentStepRun.status === 'completed') {
    const stepDef = version.steps.find((s) => s.id === resumeStepId);
    if (stepDef) {
      const next = findNextStepId(version, stepDef, buildContext(existing));
      resumeStepId = next.nextStepId || '';
    }
  }

  workflowStore.appendAuditLog({
    organizationId: params.organizationId,
    workflowId: existing.workflowId,
    runId: existing.id,
    actorId: params.userId,
    actorRole: role,
    eventType: 'run_resumed',
    stepId: resumeStepId,
    message: params.note?.trim() || 'Workflow run resumed.',
  });

  if (!resumeStepId) {
    const completed = workflowStore.updateRun(params.organizationId, existing.id, {
      status: 'completed',
      currentStepId: '',
    });
    workflowStore.appendAuditLog({
      organizationId: params.organizationId,
      workflowId: existing.workflowId,
      runId: existing.id,
      actorId: 'system',
      actorRole: 'system',
      eventType: 'run_completed',
      message: `Workflow "${workflow.name}" completed after resume.`,
    });
    return {
      run: completed,
      workflow,
      version,
      stepRuns: workflowStore.listStepRuns(params.organizationId, existing.id),
      auditLogs: workflowStore.listAuditLogs(params.organizationId, existing.id),
    };
  }

  if (params.executionMode === 'async') {
    setImmediate(() => {
      void runWorkflowLoop({
        organizationId: params.organizationId,
        runId: existing.id,
        startStepId: resumeStepId,
        actorUserId: params.userId,
        actorEmail: params.userEmail,
        actorRole: role,
      });
    });
  } else {
    await runWorkflowLoop({
      organizationId: params.organizationId,
      runId: existing.id,
      startStepId: resumeStepId,
      actorUserId: params.userId,
      actorEmail: params.userEmail,
      actorRole: role,
    });
  }

  return {
    run: workflowStore.getRun(params.organizationId, existing.id),
    workflow,
    version,
    stepRuns: workflowStore.listStepRuns(params.organizationId, existing.id),
    auditLogs: workflowStore.listAuditLogs(params.organizationId, existing.id),
  };
}

export async function retryWorkflowRunService(params: {
  organizationId: string;
  runId: string;
  userId: string;
  userEmail: string;
  note?: string;
  executionMode?: 'sync' | 'async';
}) {
  const existing = workflowStore.getRun(params.organizationId, params.runId);
  const { role } = assertRunControllerAuthorized({
    organizationId: params.organizationId,
    userId: params.userId,
    run: existing,
  });

  if (existing.status !== 'failed') {
    throw new ConflictError(
      `Only failed workflow runs can be retried (current status: "${existing.status}").`
    );
  }

  const workflow = workflowStore.getWorkflow(
    params.organizationId,
    existing.workflowId
  );
  const version = workflowStore.getVersion(
    params.organizationId,
    existing.workflowId,
    existing.workflowVersionId
  );

  const retryStepId =
    existing.currentStepId ||
    workflowStore
      .listStepRuns(params.organizationId, existing.id)
      .find((s) => s.status === 'failed')?.stepId ||
    '';
  if (!retryStepId) {
    throw new ConflictError('No failed step found to retry.');
  }

  workflowStore.updateRun(params.organizationId, existing.id, {
    retryCount: existing.retryCount + 1,
    errorMessage: '',
  });
  workflowStore.appendAuditLog({
    organizationId: params.organizationId,
    workflowId: existing.workflowId,
    runId: existing.id,
    actorId: params.userId,
    actorRole: role,
    eventType: 'step_retried',
    stepId: retryStepId,
    message:
      params.note?.trim() ||
      `Manual retry triggered at failed step "${retryStepId}".`,
  });

  if (params.executionMode === 'async') {
    setImmediate(() => {
      void runWorkflowLoop({
        organizationId: params.organizationId,
        runId: existing.id,
        startStepId: retryStepId,
        actorUserId: params.userId,
        actorEmail: params.userEmail,
        actorRole: role,
      });
    });
  } else {
    await runWorkflowLoop({
      organizationId: params.organizationId,
      runId: existing.id,
      startStepId: retryStepId,
      actorUserId: params.userId,
      actorEmail: params.userEmail,
      actorRole: role,
    });
  }

  return {
    run: workflowStore.getRun(params.organizationId, existing.id),
    workflow,
    version,
    stepRuns: workflowStore.listStepRuns(params.organizationId, existing.id),
    auditLogs: workflowStore.listAuditLogs(params.organizationId, existing.id),
  };
}

export async function cancelWorkflowRunService(params: {
  organizationId: string;
  runId: string;
  userId: string;
  userEmail: string;
  note?: string;
}) {
  const existing = workflowStore.getRun(params.organizationId, params.runId);
  const { role } = assertRunControllerAuthorized({
    organizationId: params.organizationId,
    userId: params.userId,
    run: existing,
  });

  if (existing.status === 'completed' || existing.status === 'cancelled') {
    throw new ConflictError(
      `Workflow run is already "${existing.status}" and cannot be cancelled.`
    );
  }

  if (existing.pendingApprovalId) {
    try {
      const appr = approvalStore.getRequest(
        params.organizationId,
        existing.pendingApprovalId
      );
      if (
        appr.status === 'pending' ||
        appr.status === 'in_review' ||
        appr.status === 'changes_requested'
      ) {
        approvalStore.updateRequest(params.organizationId, appr.id, {
          status: 'cancelled',
          decisionNote:
            params.note?.trim() ||
            'Linked workflow run was cancelled before approval decision.',
        });
        approvalStore.appendAuditRecord({
          organizationId: params.organizationId,
          approvalId: appr.id,
          actorId: params.userId,
          actorEmail: params.userEmail,
          actorRole: role,
          eventType: 'cancelled',
          fromStatus: appr.status,
          toStatus: 'cancelled',
          note: `Workflow run ${existing.id} was cancelled.`,
        });
      }
    } catch {
      // Linked approval may not exist or already terminal
    }
  }

  const cancelled = workflowStore.updateRun(params.organizationId, existing.id, {
    status: 'cancelled',
    pendingApprovalId: '',
    errorMessage: params.note?.trim() || 'Cancelled by operator.',
  });
  workflowStore.appendAuditLog({
    organizationId: params.organizationId,
    workflowId: existing.workflowId,
    runId: existing.id,
    actorId: params.userId,
    actorRole: role,
    eventType: 'run_cancelled',
    stepId: existing.currentStepId,
    message: params.note?.trim() || 'Workflow run cancelled.',
  });

  await drainWorkflowQueue({
    organizationId: params.organizationId,
    workflowId: existing.workflowId,
    actorEmail: params.userEmail,
  });

  return {
    run: cancelled,
    workflow: workflowStore.getWorkflow(params.organizationId, existing.workflowId),
    version: workflowStore.getVersion(
      params.organizationId,
      existing.workflowId,
      existing.workflowVersionId
    ),
    stepRuns: workflowStore.listStepRuns(params.organizationId, existing.id),
    auditLogs: workflowStore.listAuditLogs(params.organizationId, existing.id),
  };
}

export async function decideWorkflowApprovalService(params: {
  organizationId: string;
  runId: string;
  approvalId: string;
  stepId?: string;
  reviewerUserId: string;
  reviewerEmail?: string;
  decision: 'approve' | 'reject';
  decisionNote?: string;
}): Promise<{
  run: WorkflowRunRecord;
  summary: string;
}> {
  const reviewerCtx = teamStore.assertPermission(
    params.organizationId,
    params.reviewerUserId,
    'approvals:review',
    'You do not have permission to decide workflow approval checkpoints.'
  );

  const run = workflowStore.getRun(params.organizationId, params.runId);
  if (run.status === 'cancelled' || run.status === 'completed') {
    throw new ConflictError(
      `Workflow run ${run.id} is already "${run.status}".`
    );
  }
  if (run.status !== 'awaiting_approval') {
    throw new ConflictError(
      `Workflow run ${run.id} is not awaiting human approval (status: "${run.status}").`
    );
  }

  const workflow = workflowStore.getWorkflow(params.organizationId, run.workflowId);
  const version = workflowStore.getVersion(
    params.organizationId,
    workflow.id,
    run.workflowVersionId
  );
  const waitingStepId = params.stepId || run.currentStepId;
  const stepDef = version.steps.find((s) => s.id === waitingStepId);

  if (params.decision === 'reject') {
    if (stepDef) {
      workflowStore.upsertStepRun({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        step: stepDef,
        status: 'failed',
        attemptCount:
          workflowStore.findStepRun(params.organizationId, run.id, stepDef.id)
            ?.attemptCount || 1,
        maxRetries: 0,
        approvalId: params.approvalId,
        errorMessage:
          params.decisionNote?.trim() ||
          'Rejected by human reviewer. Downstream workflow steps were blocked.',
      });
    }

    const failedRun = workflowStore.updateRun(params.organizationId, run.id, {
      status: 'failed',
      pendingApprovalId: '',
      errorMessage:
        params.decisionNote?.trim() ||
        'Rejected at Human Approval checkpoint. Downstream steps were never executed.',
    });

    workflowStore.appendAuditLog({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      actorId: params.reviewerUserId,
      actorRole: reviewerCtx.effectiveRole,
      eventType: 'approval_rejected',
      stepId: waitingStepId,
      message: `Human Approval ${params.approvalId} rejected: ${failedRun.errorMessage}`,
    });
    workflowStore.appendAuditLog({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      actorId: 'system',
      actorRole: 'system',
      eventType: 'run_failed',
      stepId: waitingStepId,
      message: 'Workflow stopped cleanly because Human Approval was rejected.',
    });

    await drainWorkflowQueue({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      actorEmail: params.reviewerEmail,
    });

    return {
      run: failedRun,
      summary: failedRun.errorMessage,
    };
  }

  // APPROVE BRANCH — advance workflow cleanly past the Human Approval gate
  const approvalOutputData: Record<string, unknown> = {
    approved: true,
    approvalId: params.approvalId,
    reviewedBy: params.reviewerUserId,
    decisionNote: params.decisionNote?.trim() || '',
    outputSummary: `Approved by reviewer (${params.reviewerUserId}).`,
  };

  if (stepDef) {
    const context = buildContext(run);
    const next = findNextStepId(version, stepDef, {
      ...context,
      steps: { ...context.steps, [stepDef.id]: approvalOutputData },
      lastOutput: approvalOutputData,
    });

    const nextExecuted = Array.from(
      new Set([...run.executedStepIds, stepDef.id])
    );

    workflowStore.upsertStepRun({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      step: stepDef,
      status: 'completed',
      attemptCount:
        workflowStore.findStepRun(params.organizationId, run.id, stepDef.id)
          ?.attemptCount || 1,
      maxRetries: 0,
      approvalId: params.approvalId,
      branchTaken: next.branchLabel,
      outputData: approvalOutputData,
      outputSummary: String(approvalOutputData.outputSummary),
      errorMessage: '',
    });

    workflowStore.appendAuditLog({
      organizationId: params.organizationId,
      workflowId: workflow.id,
      runId: run.id,
      actorId: params.reviewerUserId,
      actorRole: reviewerCtx.effectiveRole,
      eventType: 'approval_approved',
      stepId: stepDef.id,
      message: `Human Approval ${params.approvalId} approved.${params.decisionNote ? ` Note: ${params.decisionNote}` : ''}`,
    });

    workflowStore.updateRun(params.organizationId, run.id, {
      status: 'running',
      pendingApprovalId: '',
      contextState: { ...run.contextState, [stepDef.id]: approvalOutputData },
      executedStepIds: nextExecuted,
      completedStepCount: nextExecuted.length,
    });

    if (next.nextStepId) {
      workflowStore.appendAuditLog({
        organizationId: params.organizationId,
        workflowId: workflow.id,
        runId: run.id,
        actorId: params.reviewerUserId,
        actorRole: reviewerCtx.effectiveRole,
        eventType: 'run_resumed',
        stepId: next.nextStepId,
        message: `Resuming workflow downstream at step "${next.nextStepId}".`,
      });
      const resumed = await runWorkflowLoop({
        organizationId: params.organizationId,
        runId: run.id,
        startStepId: next.nextStepId,
        actorUserId: params.reviewerUserId,
        actorEmail: params.reviewerEmail || params.reviewerUserId,
        actorRole: reviewerCtx.effectiveRole,
      });
      return {
        run: resumed,
        summary:
          resumed.status === 'completed'
            ? `Human approval recorded and downstream workflow completed (${resumed.completedStepCount} steps).`
            : `Human approval recorded; workflow run is now "${resumed.status}".`,
      };
    }
  }

  const finished = workflowStore.updateRun(params.organizationId, run.id, {
    status: 'completed',
    currentStepId: '',
    pendingApprovalId: '',
    finalSummary:
      run.finalSummary ||
      String(approvalOutputData.outputSummary || 'Workflow approved and completed.'),
  });
  workflowStore.appendAuditLog({
    organizationId: params.organizationId,
    workflowId: workflow.id,
    runId: run.id,
    actorId: 'system',
    actorRole: 'system',
    eventType: 'run_completed',
    message: `Workflow "${workflow.name}" completed following Human Approval.`,
  });
  await drainWorkflowQueue({
    organizationId: params.organizationId,
    workflowId: workflow.id,
    actorEmail: params.reviewerEmail,
  });

  return {
    run: finished,
    summary: `Human approval recorded and workflow "${workflow.name}" completed.`,
  };
}
