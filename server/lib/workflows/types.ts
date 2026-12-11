import { z } from 'zod';
import { SPECIALIST_AGENT_IDS, type SpecialistAgentId } from '../agents/types.ts';
import type { ApprovalRiskLevel, ApprovalReviewerRoleRequirement } from '../approvals/types.ts';
import type { ControlledToolId } from '../orchestrator/types.ts';
import type { OrganizationRole } from '../tenant.ts';

export const WORKFLOW_CATEGORIES = [
  'operations',
  'compliance',
  'research',
  'document_intake',
  'custom',
] as const;
export type WorkflowCategory = (typeof WORKFLOW_CATEGORIES)[number];

export const WORKFLOW_STATUSES = ['draft', 'active', 'paused', 'archived'] as const;
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const WORKFLOW_TRIGGER_TYPES = ['manual', 'event', 'schedule_ready'] as const;
export type WorkflowTriggerType = (typeof WORKFLOW_TRIGGER_TYPES)[number];

export const WORKFLOW_FAILURE_POLICIES = [
  'fail_fast',
  'retry_then_fail',
  'continue_on_branch',
] as const;
export type WorkflowFailurePolicy = (typeof WORKFLOW_FAILURE_POLICIES)[number];

export const WORKFLOW_STEP_TYPES = [
  'trigger',
  'knowledge_search',
  'specialist_agent',
  'orchestrator_task',
  'condition',
  'human_approval',
  'output',
] as const;
export type WorkflowStepType = (typeof WORKFLOW_STEP_TYPES)[number];

export const WORKFLOW_RUN_STATUSES = [
  'queued',
  'running',
  'paused',
  'awaiting_approval',
  'completed',
  'failed',
  'cancelled',
] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];

export const WORKFLOW_RUN_TRIGGER_SOURCES = [
  'manual',
  'event',
  'schedule_ready',
  'orchestrator',
] as const;
export type WorkflowRunTriggerSource = (typeof WORKFLOW_RUN_TRIGGER_SOURCES)[number];

export const WORKFLOW_STEP_RUN_STATUSES = [
  'pending',
  'running',
  'completed',
  'awaiting_approval',
  'failed',
  'skipped',
] as const;
export type WorkflowStepRunStatus = (typeof WORKFLOW_STEP_RUN_STATUSES)[number];

export const WORKFLOW_AUDIT_EVENT_TYPES = [
  'run_queued',
  'run_started',
  'step_started',
  'step_completed',
  'step_retried',
  'step_failed',
  'branch_evaluated',
  'approval_requested',
  'approval_approved',
  'approval_rejected',
  'run_paused',
  'run_resumed',
  'run_cancelled',
  'run_completed',
  'run_failed',
] as const;
export type WorkflowAuditEventType = (typeof WORKFLOW_AUDIT_EVENT_TYPES)[number];

export const WORKFLOW_CONDITION_OPERATORS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'greater_than',
  'less_than',
  'exists',
  'is_true',
  'is_false',
] as const;
export type WorkflowConditionOperator = (typeof WORKFLOW_CONDITION_OPERATORS)[number];

export const WORKFLOW_ALLOWED_AGENT_TOOLS = [
  'workspace:read_context',
  'attachments:inspect_input',
  'knowledge:search',
  'documents:search',
  'specialist:invoke_agent',
  'specialist:handoff_brief',
] as const satisfies readonly ControlledToolId[];

export interface WorkflowConditionRule {
  field: string;
  operator: WorkflowConditionOperator;
  value: string;
}

export interface WorkflowEdgeDefinition {
  id: string;
  sourceStepId: string;
  targetStepId: string;
  label: string;
  isDefault: boolean;
  matchMode: 'all' | 'any';
  rules: WorkflowConditionRule[];
}

export interface WorkflowStepConfig {
  // trigger
  triggerEventName?: string;
  sampleInputJson?: string;
  // knowledge_search
  queryTemplate?: string;
  collectionId?: string;
  resultLimit?: number;
  // specialist_agent
  agentId?: SpecialistAgentId;
  promptTemplate?: string;
  requestedTools?: ControlledToolId[];
  // orchestrator_task
  orchestratorPromptTemplate?: string;
  // condition
  conditionDescription?: string;
  // human_approval
  approvalTitle?: string;
  approvalSummary?: string;
  riskLevel?: ApprovalRiskLevel;
  requiredReviewerRole?: ApprovalReviewerRoleRequirement;
  assignedReviewerId?: string;
  // output
  outputTemplate?: string;
  // per-step retry override
  maxRetries?: number;
}

export interface WorkflowStepDefinition {
  id: string;
  type: WorkflowStepType;
  title: string;
  description: string;
  position: {
    x: number;
    y: number;
  };
  config: WorkflowStepConfig;
}

export interface WorkflowDefinitionRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  category: WorkflowCategory;
  status: WorkflowStatus;
  triggerType: WorkflowTriggerType;
  activeVersionId: string;
  activeVersionNumber: number;
  stepCount: number;
  failurePolicy: WorkflowFailurePolicy;
  defaultMaxRetries: number;
  preventDuplicateActiveRuns: boolean;
  deduplicationWindowSeconds: number;
  maxConcurrentRuns: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowVersionRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  versionNumber: number;
  changeNote: string;
  steps: WorkflowStepDefinition[];
  edges: WorkflowEdgeDefinition[];
  stepCount: number;
  stepsSummary: string;
  createdBy: string;
  createdAt: string;
}

export interface WorkflowRunRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  workflowVersionId: string;
  workflowName: string;
  versionNumber: number;
  status: WorkflowRunStatus;
  triggerSource: WorkflowRunTriggerSource;
  triggeredBy: string;
  currentStepId: string;
  pendingApprovalId: string;
  idempotencyKey: string;
  inputPayload: Record<string, unknown>;
  contextState: Record<string, unknown>;
  executedStepIds: string[];
  completedStepCount: number;
  totalStepCount: number;
  retryCount: number;
  finalSummary: string;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStepRunRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  runId: string;
  stepId: string;
  stepType: WorkflowStepType;
  stepTitle: string;
  status: WorkflowStepRunStatus;
  attemptCount: number;
  maxRetries: number;
  agentId: string;
  approvalId: string;
  branchTaken: string;
  inputSnapshot: Record<string, unknown> | null;
  outputData: Record<string, unknown> | null;
  outputSummary: string;
  errorMessage: string;
  totalTokens: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowAuditLogRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  runId: string;
  actorId: string;
  actorRole: OrganizationRole | 'system';
  eventType: WorkflowAuditEventType;
  stepId: string;
  message: string;
  createdAt: string;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: WorkflowCategory;
  triggerType: WorkflowTriggerType;
  failurePolicy: WorkflowFailurePolicy;
  defaultMaxRetries: number;
  steps: WorkflowStepDefinition[];
  edges: WorkflowEdgeDefinition[];
}

export interface WorkflowDashboardSummary {
  totalWorkflows: number;
  activeWorkflows: number;
  draftWorkflows: number;
  pausedWorkflows: number;
  totalRuns: number;
  runningOrQueuedRuns: number;
  awaitingApprovalRuns: number;
  completedRuns: number;
  failedRuns: number;
}

export interface WorkflowOverviewResponse {
  organizationId: string;
  userRole: OrganizationRole;
  canAuthorWorkflows: boolean;
  canControlRuns: boolean;
  canDeleteWorkflows: boolean;
  summary: WorkflowDashboardSummary;
  workflows: WorkflowDefinitionRecord[];
  recentRuns: WorkflowRunRecord[];
  templates: WorkflowTemplate[];
}

export interface WorkflowDetailResponse {
  workflow: WorkflowDefinitionRecord;
  activeVersion: WorkflowVersionRecord;
  versions: WorkflowVersionRecord[];
  runs: WorkflowRunRecord[];
  canAuthorWorkflows: boolean;
  canDeleteWorkflows: boolean;
}

export interface WorkflowRunDetailResponse {
  run: WorkflowRunRecord;
  workflow: WorkflowDefinitionRecord;
  version: WorkflowVersionRecord;
  stepRuns: WorkflowStepRunRecord[];
  auditLogs: WorkflowAuditLogRecord[];
}

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

export const workflowConditionRuleSchema = z.object({
  field: z.string().trim().min(1).max(160),
  operator: z.enum(WORKFLOW_CONDITION_OPERATORS),
  value: z.string().max(300).default(''),
});

export const workflowEdgeSchema = z.object({
  id: z.string().trim().regex(safeIdRegex, 'Invalid edge id'),
  sourceStepId: z.string().trim().regex(safeIdRegex, 'Invalid sourceStepId'),
  targetStepId: z.string().trim().regex(safeIdRegex, 'Invalid targetStepId'),
  label: z.string().trim().max(100).default('Next'),
  isDefault: z.boolean().default(false),
  matchMode: z.enum(['all', 'any']).default('all'),
  rules: z.array(workflowConditionRuleSchema).max(12).default([]),
});

export const workflowStepConfigSchema = z
  .object({
    triggerEventName: z.string().trim().max(120).optional(),
    sampleInputJson: z.string().max(4000).optional(),
    queryTemplate: z.string().trim().max(500).optional(),
    collectionId: z.string().trim().max(128).optional(),
    resultLimit: z.number().int().min(1).max(15).optional(),
    agentId: z.enum(SPECIALIST_AGENT_IDS).optional(),
    promptTemplate: z.string().trim().max(4000).optional(),
    requestedTools: z
      .array(
        z
          .string()
          .trim()
          .refine(
            (val) =>
              (WORKFLOW_ALLOWED_AGENT_TOOLS as readonly string[]).includes(val),
            'External integration tools are disabled in Workflow Engine steps.'
          )
          .transform((val) => val as ControlledToolId)
      )
      .max(6)
      .optional(),
    orchestratorPromptTemplate: z.string().trim().max(4000).optional(),
    conditionDescription: z.string().trim().max(400).optional(),
    approvalTitle: z.string().trim().max(180).optional(),
    approvalSummary: z.string().trim().max(600).optional(),
    riskLevel: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    requiredReviewerRole: z.enum(['admin', 'specialist_or_admin']).optional(),
    assignedReviewerId: z.string().trim().max(128).optional(),
    outputTemplate: z.string().trim().max(4000).optional(),
    maxRetries: z.number().int().min(0).max(5).optional(),
  })
  .default({});

export const workflowStepSchema = z.object({
  id: z.string().trim().regex(safeIdRegex, 'Invalid step id'),
  type: z.enum(WORKFLOW_STEP_TYPES),
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(400).default(''),
  position: z
    .object({
      x: z.number().min(0).max(5000),
      y: z.number().min(0).max(5000),
    })
    .default({ x: 80, y: 120 }),
  config: workflowStepConfigSchema,
});

export const createWorkflowSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  templateId: z.string().trim().max(80).optional(),
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(1000).optional().default(''),
  category: z.enum(WORKFLOW_CATEGORIES).default('operations'),
  status: z.enum(['draft', 'active', 'paused']).default('draft'),
  triggerType: z.enum(WORKFLOW_TRIGGER_TYPES).default('manual'),
  failurePolicy: z.enum(WORKFLOW_FAILURE_POLICIES).default('retry_then_fail'),
  defaultMaxRetries: z.number().int().min(0).max(5).default(1),
  preventDuplicateActiveRuns: z.boolean().default(true),
  deduplicationWindowSeconds: z.number().int().min(0).max(86400).default(120),
  maxConcurrentRuns: z.number().int().min(1).max(25).default(3),
  changeNote: z.string().trim().max(300).optional().default('Initial workflow version'),
  steps: z.array(workflowStepSchema).min(1).max(100).optional(),
  edges: z.array(workflowEdgeSchema).max(200).optional(),
});

export const updateWorkflowSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(2).max(140).optional(),
  description: z.string().trim().max(1000).optional(),
  category: z.enum(WORKFLOW_CATEGORIES).optional(),
  status: z.enum(WORKFLOW_STATUSES).optional(),
  triggerType: z.enum(WORKFLOW_TRIGGER_TYPES).optional(),
  failurePolicy: z.enum(WORKFLOW_FAILURE_POLICIES).optional(),
  defaultMaxRetries: z.number().int().min(0).max(5).optional(),
  preventDuplicateActiveRuns: z.boolean().optional(),
  deduplicationWindowSeconds: z.number().int().min(0).max(86400).optional(),
  maxConcurrentRuns: z.number().int().min(1).max(25).optional(),
  changeNote: z.string().trim().max(300).optional(),
  steps: z.array(workflowStepSchema).min(1).max(100).optional(),
  edges: z.array(workflowEdgeSchema).max(200).optional(),
});

export const restoreWorkflowVersionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  changeNote: z.string().trim().max(300).optional(),
});

export const triggerWorkflowRunSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  triggerSource: z.enum(WORKFLOW_RUN_TRIGGER_SOURCES).default('manual'),
  idempotencyKey: z.string().trim().max(128).optional().default(''),
  input: z.record(z.string(), z.unknown()).optional().default({}),
  executionMode: z.enum(['sync', 'async']).default('sync'),
});

export const runActionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  note: z.string().trim().max(500).optional().default(''),
  executionMode: z.enum(['sync', 'async']).default('sync'),
});

export function validateWorkflowGraph(
  steps: WorkflowStepDefinition[],
  edges: WorkflowEdgeDefinition[]
): string | null {
  if (!steps.length) {
    return 'Workflow must contain at least one step.';
  }

  const stepIds = new Set<string>();
  let triggerCount = 0;

  for (const step of steps) {
    if (!safeIdRegex.test(step.id)) {
      return `Invalid step identifier "${step.id}".`;
    }
    if (stepIds.has(step.id)) {
      return `Duplicate step identifier "${step.id}".`;
    }
    stepIds.add(step.id);

    if (step.type === 'trigger') {
      triggerCount += 1;
    }

    if (step.type === 'knowledge_search') {
      if (!step.config.queryTemplate?.trim()) {
        return `Knowledge search step "${step.title}" requires a search query template.`;
      }
    }

    if (step.type === 'specialist_agent') {
      if (!step.config.agentId) {
        return `Specialist Agent step "${step.title}" must assign a Specialist Agent.`;
      }
      if (!step.config.promptTemplate?.trim()) {
        return `Specialist Agent step "${step.title}" requires prompt instructions.`;
      }
      const forbiddenTools = (step.config.requestedTools || []).filter((t) =>
        String(t).startsWith('integration:')
      );
      if (forbiddenTools.length > 0) {
        return `External integration tools are not enabled in workflows (${forbiddenTools.join(', ')}).`;
      }
    }

    if (step.type === 'orchestrator_task') {
      if (!step.config.orchestratorPromptTemplate?.trim()) {
        return `Orchestrator step "${step.title}" requires a task prompt template.`;
      }
    }

    if (step.type === 'human_approval') {
      if (!step.config.approvalTitle?.trim() || !step.config.approvalSummary?.trim()) {
        return `Human approval step "${step.title}" requires an approval title and summary.`;
      }
    }
  }

  if (triggerCount !== 1) {
    return `Workflow must have exactly one Trigger step (found ${triggerCount}).`;
  }

  const edgeIds = new Set<string>();
  for (const edge of edges) {
    if (edgeIds.has(edge.id)) {
      return `Duplicate connection identifier "${edge.id}".`;
    }
    edgeIds.add(edge.id);

    if (!stepIds.has(edge.sourceStepId)) {
      return `Connection "${edge.id}" references unknown source step "${edge.sourceStepId}".`;
    }
    if (!stepIds.has(edge.targetStepId)) {
      return `Connection "${edge.id}" references unknown target step "${edge.targetStepId}".`;
    }
    if (edge.sourceStepId === edge.targetStepId) {
      return `Step "${edge.sourceStepId}" cannot connect directly to itself.`;
    }
  }

  return null;
}
