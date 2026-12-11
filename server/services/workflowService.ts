import { ConflictError, ValidationError } from '../lib/errors.ts';
import { getWorkflowTemplateById, WORKFLOW_TEMPLATES } from '../lib/workflows/templates.ts';
import type {
  WorkflowCategory,
  WorkflowDashboardSummary,
  WorkflowDetailResponse,
  WorkflowEdgeDefinition,
  WorkflowFailurePolicy,
  WorkflowOverviewResponse,
  WorkflowRunDetailResponse,
  WorkflowRunStatus,
  WorkflowStatus,
  WorkflowStepDefinition,
  WorkflowTriggerType,
} from '../lib/workflows/types.ts';
import { analyticsStore } from './analyticsStore.ts';
import { teamStore } from './teamStore.ts';
import { workflowStore } from './workflowStore.ts';

function defaultStarterSteps(): {
  steps: WorkflowStepDefinition[];
  edges: WorkflowEdgeDefinition[];
} {
  return {
    steps: [
      {
        id: 'step_trigger',
        type: 'trigger',
        title: 'Manual Trigger',
        description: 'Starts the workflow with optional structured input.',
        position: { x: 80, y: 140 },
        config: {
          triggerEventName: 'manual_trigger',
          sampleInputJson: JSON.stringify({ topic: 'Quarterly policy audit' }, null, 2),
        },
      },
      {
        id: 'step_agent_1',
        type: 'specialist_agent',
        title: 'Business Operations Agent',
        description: 'Analyzes request context and produces actionable summary.',
        position: { x: 380, y: 140 },
        config: {
          agentId: 'business-operations',
          promptTemplate: 'Analyze and prepare operational checklist for: {{input.topic}}',
          requestedTools: ['workspace:read_context', 'knowledge:search'],
        },
      },
      {
        id: 'step_output_1',
        type: 'output',
        title: 'Workflow Output',
        description: 'Consolidates workflow findings.',
        position: { x: 680, y: 140 },
        config: {
          outputTemplate: '{{steps.step_agent_1.outputSummary}}',
        },
      },
    ],
    edges: [
      {
        id: 'edge_1',
        sourceStepId: 'step_trigger',
        targetStepId: 'step_agent_1',
        label: 'Run Agent',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_2',
        sourceStepId: 'step_agent_1',
        targetStepId: 'step_output_1',
        label: 'Finalize',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
    ],
  };
}

export function buildWorkflowOverviewService(params: {
  organizationId: string;
  userId: string;
}): WorkflowOverviewResponse {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'workflows:view',
    'You do not have permission to view workflows in this organization.'
  );
  const workflows = workflowStore.listWorkflows(params.organizationId);
  const runs = workflowStore.listRuns(params.organizationId);

  const summary: WorkflowDashboardSummary = {
    totalWorkflows: workflows.length,
    activeWorkflows: workflows.filter((w) => w.status === 'active').length,
    draftWorkflows: workflows.filter((w) => w.status === 'draft').length,
    pausedWorkflows: workflows.filter((w) => w.status === 'paused').length,
    totalRuns: runs.length,
    runningOrQueuedRuns: runs.filter(
      (r) => r.status === 'running' || r.status === 'queued'
    ).length,
    awaitingApprovalRuns: runs.filter((r) => r.status === 'awaiting_approval')
      .length,
    completedRuns: runs.filter((r) => r.status === 'completed').length,
    failedRuns: runs.filter((r) => r.status === 'failed').length,
  };

  return {
    organizationId: params.organizationId,
    userRole: perms.effectiveRole,
    canAuthorWorkflows: perms.effectivePermissions.includes('workflows:author'),
    canControlRuns: perms.effectivePermissions.includes('workflows:execute'),
    canDeleteWorkflows: perms.effectivePermissions.includes('workflows:delete'),
    summary,
    workflows,
    recentRuns: runs.slice(0, 60),
    templates: [...WORKFLOW_TEMPLATES],
  };
}

export function createWorkflowService(params: {
  organizationId: string;
  userId: string;
  templateId?: string;
  name: string;
  description?: string;
  category: WorkflowCategory;
  status: Exclude<WorkflowStatus, 'archived'>;
  triggerType: WorkflowTriggerType;
  failurePolicy: WorkflowFailurePolicy;
  defaultMaxRetries: number;
  preventDuplicateActiveRuns: boolean;
  deduplicationWindowSeconds: number;
  maxConcurrentRuns: number;
  changeNote?: string;
  steps?: WorkflowStepDefinition[];
  edges?: WorkflowEdgeDefinition[];
}) {
  workflowStore.requireAuthorRole(params.organizationId, params.userId);

  let steps = params.steps;
  let edges = params.edges;
  let category = params.category;
  let triggerType = params.triggerType;
  let failurePolicy = params.failurePolicy;
  let defaultMaxRetries = params.defaultMaxRetries;

  if (params.templateId && (!steps || steps.length === 0)) {
    const tpl = getWorkflowTemplateById(params.templateId);
    if (!tpl) {
      throw new ValidationError(`Unknown workflow template "${params.templateId}".`);
    }
    steps = structuredClone(tpl.steps);
    edges = structuredClone(tpl.edges);
    category = params.category || tpl.category;
    triggerType = params.triggerType || tpl.triggerType;
    failurePolicy = params.failurePolicy || tpl.failurePolicy;
    defaultMaxRetries = params.defaultMaxRetries ?? tpl.defaultMaxRetries;
  }

  if (!steps || steps.length === 0) {
    const starter = defaultStarterSteps();
    steps = starter.steps;
    edges = starter.edges;
  }

  return workflowStore.createWorkflow({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    name: params.name,
    description: params.description || '',
    category,
    status: params.status,
    triggerType,
    failurePolicy,
    defaultMaxRetries,
    preventDuplicateActiveRuns: params.preventDuplicateActiveRuns,
    deduplicationWindowSeconds: params.deduplicationWindowSeconds,
    maxConcurrentRuns: params.maxConcurrentRuns,
    changeNote: params.changeNote || 'Initial workflow version',
    steps,
    edges: edges || [],
  });
}

export function getWorkflowDetailService(params: {
  organizationId: string;
  workflowId: string;
  userId: string;
}): WorkflowDetailResponse {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'workflows:view',
    'You do not have permission to view workflow details.'
  );
  const workflow = workflowStore.getWorkflow(
    params.organizationId,
    params.workflowId
  );
  const activeVersion = workflowStore.getVersion(
    params.organizationId,
    workflow.id,
    workflow.activeVersionId
  );
  const versions = workflowStore.listVersions(params.organizationId, workflow.id);
  const runs = workflowStore.listRuns(params.organizationId, {
    workflowId: workflow.id,
    limit: 50,
  });

  return {
    workflow,
    activeVersion,
    versions,
    runs,
    canAuthorWorkflows: perms.effectivePermissions.includes('workflows:author'),
    canDeleteWorkflows: perms.effectivePermissions.includes('workflows:delete'),
  };
}

export function updateWorkflowService(params: {
  organizationId: string;
  workflowId: string;
  userId: string;
  name?: string;
  description?: string;
  category?: WorkflowCategory;
  status?: WorkflowStatus;
  triggerType?: WorkflowTriggerType;
  failurePolicy?: WorkflowFailurePolicy;
  defaultMaxRetries?: number;
  preventDuplicateActiveRuns?: boolean;
  deduplicationWindowSeconds?: number;
  maxConcurrentRuns?: number;
  changeNote?: string;
  steps?: WorkflowStepDefinition[];
  edges?: WorkflowEdgeDefinition[];
}) {
  workflowStore.requireAuthorRole(params.organizationId, params.userId);
  return workflowStore.updateWorkflow({
    organizationId: params.organizationId,
    workflowId: params.workflowId,
    actorUserId: params.userId,
    name: params.name,
    description: params.description,
    category: params.category,
    status: params.status,
    triggerType: params.triggerType,
    failurePolicy: params.failurePolicy,
    defaultMaxRetries: params.defaultMaxRetries,
    preventDuplicateActiveRuns: params.preventDuplicateActiveRuns,
    deduplicationWindowSeconds: params.deduplicationWindowSeconds,
    maxConcurrentRuns: params.maxConcurrentRuns,
    changeNote: params.changeNote,
    steps: params.steps,
    edges: params.edges,
  });
}

export function duplicateWorkflowService(params: {
  organizationId: string;
  workflowId: string;
  userId: string;
}) {
  workflowStore.requireAuthorRole(params.organizationId, params.userId);
  const source = workflowStore.getWorkflow(
    params.organizationId,
    params.workflowId
  );
  const version = workflowStore.getVersion(
    params.organizationId,
    source.id,
    source.activeVersionId
  );

  return workflowStore.createWorkflow({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    name: `${source.name} (Copy)`.slice(0, 140),
    description: source.description,
    category: source.category,
    status: 'draft',
    triggerType: source.triggerType,
    failurePolicy: source.failurePolicy,
    defaultMaxRetries: source.defaultMaxRetries,
    preventDuplicateActiveRuns: source.preventDuplicateActiveRuns,
    deduplicationWindowSeconds: source.deduplicationWindowSeconds,
    maxConcurrentRuns: source.maxConcurrentRuns,
    changeNote: `Duplicated from "${source.name}" v${source.activeVersionNumber}`,
    steps: version.steps,
    edges: version.edges,
  });
}

export function restoreWorkflowVersionService(params: {
  organizationId: string;
  workflowId: string;
  versionId: string;
  userId: string;
  changeNote?: string;
}) {
  workflowStore.requireAuthorRole(params.organizationId, params.userId);
  return workflowStore.restoreVersion({
    organizationId: params.organizationId,
    workflowId: params.workflowId,
    versionId: params.versionId,
    actorUserId: params.userId,
    changeNote: params.changeNote,
  });
}

export function deleteWorkflowService(params: {
  organizationId: string;
  workflowId: string;
  userId: string;
}) {
  const { role } = workflowStore.requireAdminRole(params.organizationId, params.userId);
  const wf = workflowStore.getWorkflow(params.organizationId, params.workflowId);
  const result = workflowStore.deleteWorkflow(params.organizationId, params.workflowId);
  const ident = teamStore.resolveUserIdentity(params.userId);
  analyticsStore.recordSecurityAudit({
    organizationId: params.organizationId,
    dedupeKey: `wf_del:${params.workflowId}`,
    category: 'data_lifecycle',
    eventType: 'workflow_deleted',
    severity: 'medium',
    actorUserId: params.userId,
    actorEmail: ident.email,
    actorRole: role,
    targetId: params.workflowId,
    summary: `Deleted workflow "${wf.name}" (${params.workflowId}).`,
    metadata: {
      workflowName: wf.name,
    },
  });
  return result;
}

export function listWorkflowRunsService(params: {
  organizationId: string;
  userId: string;
  workflowId?: string;
  status?: WorkflowRunStatus;
}) {
  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'workflows:view',
    'You do not have permission to view workflow runs.'
  );
  return {
    organizationId: params.organizationId,
    runs: workflowStore.listRuns(params.organizationId, {
      workflowId: params.workflowId,
      status: params.status,
      limit: 100,
    }),
  };
}

export function getWorkflowRunDetailService(params: {
  organizationId: string;
  runId: string;
  userId: string;
}): WorkflowRunDetailResponse {
  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'workflows:view',
    'You do not have permission to view workflow run details.'
  );
  const run = workflowStore.getRun(params.organizationId, params.runId);
  const workflow = workflowStore.getWorkflow(
    params.organizationId,
    run.workflowId
  );
  const version = workflowStore.getVersion(
    params.organizationId,
    workflow.id,
    run.workflowVersionId
  );
  const stepRuns = workflowStore.listStepRuns(params.organizationId, run.id);
  const auditLogs = workflowStore.listAuditLogs(params.organizationId, run.id);
  return { run, workflow, version, stepRuns, auditLogs };
}

export function assertRunVersionImmutableForTesting(
  organizationId: string,
  workflowId: string,
  runId: string
): boolean {
  const run = workflowStore.getRun(organizationId, runId);
  const version = workflowStore.getVersion(
    organizationId,
    workflowId,
    run.workflowVersionId
  );
  if (!version) {
    throw new ConflictError('Run version missing.');
  }
  return true;
}
