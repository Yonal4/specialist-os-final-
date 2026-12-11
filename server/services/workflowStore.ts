import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TenantIsolationError,
  ValidationError,
} from '../lib/errors.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import {
  type WorkflowAuditEventType,
  type WorkflowAuditLogRecord,
  type WorkflowCategory,
  type WorkflowDefinitionRecord,
  type WorkflowEdgeDefinition,
  type WorkflowFailurePolicy,
  type WorkflowRunRecord,
  type WorkflowRunStatus,
  type WorkflowRunTriggerSource,
  type WorkflowStatus,
  type WorkflowStepDefinition,
  type WorkflowStepRunRecord,
  type WorkflowStepRunStatus,
  type WorkflowTriggerType,
  type WorkflowVersionRecord,
  validateWorkflowGraph,
} from '../lib/workflows/types.ts';
import { analyticsStore } from './analyticsStore.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';

interface PersistedWorkflowsSnapshot {
  workflows: WorkflowDefinitionRecord[];
  versions: WorkflowVersionRecord[];
  runs: WorkflowRunRecord[];
  stepRuns: WorkflowStepRunRecord[];
  auditLogs: WorkflowAuditLogRecord[];
}

const MAX_WORKFLOWS_PER_ORG = 120;
const MAX_RUNS_PER_ORG = 400;
const ACTIVE_RUN_STATUSES = new Set<WorkflowRunStatus>([
  'queued',
  'running',
  'paused',
  'awaiting_approval',
]);

function summarizeSteps(steps: WorkflowStepDefinition[]): string {
  return steps
    .map((s) => `${s.type}:${s.title}`)
    .join(' -> ')
    .slice(0, 1000);
}

function stableJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`;
}

class WorkflowStore {
  private readonly workflows = new Map<string, WorkflowDefinitionRecord>();
  private readonly versions = new Map<string, WorkflowVersionRecord>();
  private readonly runs = new Map<string, WorkflowRunRecord>();
  private readonly stepRunsByRun = new Map<string, WorkflowStepRunRecord[]>();
  private readonly auditLogsByRun = new Map<string, WorkflowAuditLogRecord[]>();

  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'workflows.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedWorkflowsSnapshot;
      for (const wf of parsed.workflows || []) {
        this.workflows.set(wf.id, wf);
      }
      for (const ver of parsed.versions || []) {
        this.versions.set(ver.id, ver);
      }
      for (const run of parsed.runs || []) {
        // Recover interrupted in-flight runs safely on server boot as paused so state is never lost
        const recovered: WorkflowRunRecord =
          run.status === 'running'
            ? {
                ...run,
                status: 'paused',
                errorMessage:
                  run.errorMessage ||
                  'Paused automatically after server restart; resume to continue.',
              }
            : run;
        this.runs.set(run.id, recovered);
      }
      for (const sr of parsed.stepRuns || []) {
        const list = this.stepRunsByRun.get(sr.runId) || [];
        list.push(sr);
        this.stepRunsByRun.set(sr.runId, list);
      }
      for (const log of parsed.auditLogs || []) {
        const list = this.auditLogsByRun.get(log.runId) || [];
        list.push(log);
        this.auditLogsByRun.set(log.runId, list);
      }
    } catch {
      // Ignore corrupt or empty snapshot on boot
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      fs.mkdirSync(path.dirname(this.persistencePath), { recursive: true });
      const allStepRuns: WorkflowStepRunRecord[] = [];
      for (const list of this.stepRunsByRun.values()) {
        allStepRuns.push(...list);
      }
      const allAuditLogs: WorkflowAuditLogRecord[] = [];
      for (const list of this.auditLogsByRun.values()) {
        allAuditLogs.push(...list);
      }
      const snapshot: PersistedWorkflowsSnapshot = {
        workflows: Array.from(this.workflows.values()),
        versions: Array.from(this.versions.values()),
        runs: Array.from(this.runs.values()),
        stepRuns: allStepRuns,
        auditLogs: allAuditLogs,
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal in read-only test containers
    }
  }

  requireAuthorRole(
    organizationId: string,
    userId: string
  ): { role: OrganizationRole } {
    const perms = teamStore.assertPermission(
      organizationId,
      userId,
      'workflows:author',
      'You do not have permission to create, edit, or manage workflow definitions.'
    );
    return { role: perms.effectiveRole };
  }

  requireAdminRole(
    organizationId: string,
    userId: string
  ): { role: OrganizationRole } {
    const perms = teamStore.assertPermission(
      organizationId,
      userId,
      'workflows:delete',
      'You do not have permission to delete workflow definitions.'
    );
    return { role: perms.effectiveRole };
  }

  listWorkflows(organizationId: string): WorkflowDefinitionRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return Array.from(this.workflows.values())
      .filter((wf) => wf.organizationId === organizationId)
      .sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
  }

  getWorkflow(organizationId: string, workflowId: string): WorkflowDefinitionRecord {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(workflowId, 'workflowId');
    const wf = this.workflows.get(workflowId);
    if (!wf) {
      throw new NotFoundError('Workflow not found.');
    }
    if (wf.organizationId !== organizationId) {
      throw new TenantIsolationError(
        'Access denied: workflow belongs to a different organization.'
      );
    }
    return wf;
  }

  getVersion(
    organizationId: string,
    workflowId: string,
    versionId: string
  ): WorkflowVersionRecord {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(workflowId, 'workflowId');
    assertValidTenantId(versionId, 'versionId');
    const version = this.versions.get(versionId);
    if (!version) {
      throw new NotFoundError('Workflow version not found.');
    }
    if (
      version.organizationId !== organizationId ||
      version.workflowId !== workflowId
    ) {
      throw new TenantIsolationError(
        'Access denied: workflow version does not belong to this workflow or organization.'
      );
    }
    return version;
  }

  listVersions(organizationId: string, workflowId: string): WorkflowVersionRecord[] {
    this.getWorkflow(organizationId, workflowId);
    return Array.from(this.versions.values())
      .filter(
        (v) => v.organizationId === organizationId && v.workflowId === workflowId
      )
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  createWorkflow(params: {
    organizationId: string;
    actorUserId: string;
    name: string;
    description: string;
    category: WorkflowCategory;
    status: Exclude<WorkflowStatus, 'archived'>;
    triggerType: WorkflowTriggerType;
    failurePolicy: WorkflowFailurePolicy;
    defaultMaxRetries: number;
    preventDuplicateActiveRuns: boolean;
    deduplicationWindowSeconds: number;
    maxConcurrentRuns: number;
    changeNote: string;
    steps: WorkflowStepDefinition[];
    edges: WorkflowEdgeDefinition[];
  }): {
    workflow: WorkflowDefinitionRecord;
    version: WorkflowVersionRecord;
  } {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.actorUserId, 'actorUserId');

    const orgWorkflows = this.listWorkflows(params.organizationId);
    if (orgWorkflows.length >= MAX_WORKFLOWS_PER_ORG) {
      throw new ConflictError(
        `Maximum of ${MAX_WORKFLOWS_PER_ORG} workflows per organization reached.`
      );
    }

    const graphErr = validateWorkflowGraph(params.steps, params.edges);
    if (graphErr) {
      throw new ValidationError(graphErr);
    }

    const now = new Date().toISOString();
    const workflowId = `wf_${generateSecureToken(10)}`;
    const versionId = `wfv_${generateSecureToken(10)}`;

    const version: WorkflowVersionRecord = {
      id: versionId,
      organizationId: params.organizationId,
      workflowId,
      versionNumber: 1,
      changeNote: params.changeNote.trim().slice(0, 300) || 'Initial workflow version',
      steps: structuredClone(params.steps),
      edges: structuredClone(params.edges),
      stepCount: params.steps.length,
      stepsSummary: summarizeSteps(params.steps),
      createdBy: params.actorUserId,
      createdAt: now,
    };

    const workflow: WorkflowDefinitionRecord = {
      id: workflowId,
      organizationId: params.organizationId,
      name: params.name.trim().slice(0, 140),
      description: params.description.trim().slice(0, 1000),
      category: params.category,
      status: params.status,
      triggerType: params.triggerType,
      activeVersionId: versionId,
      activeVersionNumber: 1,
      stepCount: params.steps.length,
      failurePolicy: params.failurePolicy,
      defaultMaxRetries: params.defaultMaxRetries,
      preventDuplicateActiveRuns: params.preventDuplicateActiveRuns,
      deduplicationWindowSeconds: params.deduplicationWindowSeconds,
      maxConcurrentRuns: params.maxConcurrentRuns,
      createdBy: params.actorUserId,
      updatedBy: params.actorUserId,
      createdAt: now,
      updatedAt: now,
    };

    this.versions.set(version.id, version);
    this.workflows.set(workflow.id, workflow);
    this.saveToDisk();
    return { workflow, version };
  }

  updateWorkflow(params: {
    organizationId: string;
    workflowId: string;
    actorUserId: string;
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
  }): {
    workflow: WorkflowDefinitionRecord;
    activeVersion: WorkflowVersionRecord;
    createdNewVersion: boolean;
  } {
    const existing = this.getWorkflow(params.organizationId, params.workflowId);
    const currentVersion = this.getVersion(
      params.organizationId,
      params.workflowId,
      existing.activeVersionId
    );
    const allVersions = this.listVersions(params.organizationId, params.workflowId);
    const highestVersionNum = allVersions.reduce(
      (max, v) => Math.max(max, v.versionNumber),
      existing.activeVersionNumber
    );

    const nextSteps = params.steps ?? currentVersion.steps;
    const nextEdges = params.edges ?? currentVersion.edges;

    const graphChanged =
      params.steps !== undefined || params.edges !== undefined;

    if (graphChanged) {
      const graphErr = validateWorkflowGraph(nextSteps, nextEdges);
      if (graphErr) {
        throw new ValidationError(graphErr);
      }
    }

    const now = new Date().toISOString();
    let activeVersion = currentVersion;
    let createdNewVersion = false;

    const graphActuallyDiffers =
      graphChanged &&
      (stableJson(nextSteps) !== stableJson(currentVersion.steps) ||
        stableJson(nextEdges) !== stableJson(currentVersion.edges));

    if (graphActuallyDiffers) {
      const nextVersionNum = highestVersionNum + 1;
      const newVersion: WorkflowVersionRecord = {
        id: `wfv_${generateSecureToken(10)}`,
        organizationId: params.organizationId,
        workflowId: params.workflowId,
        versionNumber: nextVersionNum,
        changeNote:
          params.changeNote?.trim().slice(0, 300) ||
          `Updated workflow steps (v${nextVersionNum})`,
        steps: structuredClone(nextSteps),
        edges: structuredClone(nextEdges),
        stepCount: nextSteps.length,
        stepsSummary: summarizeSteps(nextSteps),
        createdBy: params.actorUserId,
        createdAt: now,
      };
      this.versions.set(newVersion.id, newVersion);
      activeVersion = newVersion;
      createdNewVersion = true;
    }

    const updated: WorkflowDefinitionRecord = {
      ...existing,
      name: params.name !== undefined ? params.name.trim().slice(0, 140) : existing.name,
      description:
        params.description !== undefined
          ? params.description.trim().slice(0, 1000)
          : existing.description,
      category: params.category ?? existing.category,
      status: params.status ?? existing.status,
      triggerType: params.triggerType ?? existing.triggerType,
      activeVersionId: activeVersion.id,
      activeVersionNumber: activeVersion.versionNumber,
      stepCount: activeVersion.stepCount,
      failurePolicy: params.failurePolicy ?? existing.failurePolicy,
      defaultMaxRetries: params.defaultMaxRetries ?? existing.defaultMaxRetries,
      preventDuplicateActiveRuns:
        params.preventDuplicateActiveRuns ?? existing.preventDuplicateActiveRuns,
      deduplicationWindowSeconds:
        params.deduplicationWindowSeconds ?? existing.deduplicationWindowSeconds,
      maxConcurrentRuns: params.maxConcurrentRuns ?? existing.maxConcurrentRuns,
      updatedBy: params.actorUserId,
      updatedAt: now,
    };

    this.workflows.set(updated.id, updated);
    this.saveToDisk();
    return { workflow: updated, activeVersion, createdNewVersion };
  }

  restoreVersion(params: {
    organizationId: string;
    workflowId: string;
    versionId: string;
    actorUserId: string;
    changeNote?: string;
  }): {
    workflow: WorkflowDefinitionRecord;
    activeVersion: WorkflowVersionRecord;
  } {
    const existing = this.getWorkflow(params.organizationId, params.workflowId);
    const targetVersion = this.getVersion(
      params.organizationId,
      params.workflowId,
      params.versionId
    );
    const allVersions = this.listVersions(params.organizationId, params.workflowId);
    const highestVersionNum = allVersions.reduce(
      (max, v) => Math.max(max, v.versionNumber),
      existing.activeVersionNumber
    );

    const now = new Date().toISOString();
    const nextVersionNum = highestVersionNum + 1;
    const restoredVersion: WorkflowVersionRecord = {
      id: `wfv_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      workflowId: params.workflowId,
      versionNumber: nextVersionNum,
      changeNote:
        params.changeNote?.trim().slice(0, 300) ||
        `Restored layout and steps from v${targetVersion.versionNumber}`,
      steps: structuredClone(targetVersion.steps),
      edges: structuredClone(targetVersion.edges),
      stepCount: targetVersion.stepCount,
      stepsSummary: targetVersion.stepsSummary,
      createdBy: params.actorUserId,
      createdAt: now,
    };

    const updated: WorkflowDefinitionRecord = {
      ...existing,
      activeVersionId: restoredVersion.id,
      activeVersionNumber: restoredVersion.versionNumber,
      stepCount: restoredVersion.stepCount,
      updatedBy: params.actorUserId,
      updatedAt: now,
    };

    this.versions.set(restoredVersion.id, restoredVersion);
    this.workflows.set(updated.id, updated);
    this.saveToDisk();
    return { workflow: updated, activeVersion: restoredVersion };
  }

  deleteWorkflow(organizationId: string, workflowId: string): { deleted: true; id: string } {
    this.getWorkflow(organizationId, workflowId);
    const activeRuns = Array.from(this.runs.values()).filter(
      (r) =>
        r.organizationId === organizationId &&
        r.workflowId === workflowId &&
        ACTIVE_RUN_STATUSES.has(r.status)
    );
    if (activeRuns.length > 0) {
      throw new ConflictError(
        'Cannot delete workflow while runs are queued, running, paused, or awaiting approval. Cancel active runs first.'
      );
    }

    this.workflows.delete(workflowId);
    this.saveToDisk();
    return { deleted: true, id: workflowId };
  }

  listRuns(
    organizationId: string,
    filters?: { workflowId?: string; status?: WorkflowRunStatus; limit?: number }
  ): WorkflowRunRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const items = Array.from(this.runs.values())
      .filter((r) => {
        if (r.organizationId !== organizationId) return false;
        if (filters?.workflowId && r.workflowId !== filters.workflowId) return false;
        if (filters?.status && r.status !== filters.status) return false;
        return true;
      })
      .sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    return filters?.limit ? items.slice(0, filters.limit) : items;
  }

  countRunningForWorkflow(organizationId: string, workflowId: string): number {
    let count = 0;
    for (const run of this.runs.values()) {
      if (
        run.organizationId === organizationId &&
        run.workflowId === workflowId &&
        run.status === 'running'
      ) {
        count += 1;
      }
    }
    return count;
  }

  listQueuedRunsForWorkflow(
    organizationId: string,
    workflowId: string
  ): WorkflowRunRecord[] {
    return Array.from(this.runs.values())
      .filter(
        (r) =>
          r.organizationId === organizationId &&
          r.workflowId === workflowId &&
          r.status === 'queued'
      )
      .sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
  }

  findDuplicateRun(params: {
    organizationId: string;
    workflowId: string;
    idempotencyKey: string;
    inputPayload: Record<string, unknown>;
    preventDuplicateActiveRuns: boolean;
    deduplicationWindowSeconds: number;
  }): { reason: string; existingRunId: string } | null {
    const trimmedKey = params.idempotencyKey.trim();
    const inputSig = stableJson(params.inputPayload);
    const nowMs = Date.now();
    const windowMs = Math.max(0, params.deduplicationWindowSeconds) * 1000;

    const workflowRuns = this.listRuns(params.organizationId, {
      workflowId: params.workflowId,
    });

    for (const run of workflowRuns) {
      const isActive = ACTIVE_RUN_STATUSES.has(run.status);

      if (trimmedKey && run.idempotencyKey === trimmedKey) {
        if (isActive) {
          return {
            existingRunId: run.id,
            reason: `Duplicate execution blocked: run ${run.id} with idempotency key "${trimmedKey}" is already ${run.status}.`,
          };
        }
        if (
          windowMs > 0 &&
          run.status !== 'failed' &&
          run.status !== 'cancelled' &&
          nowMs - new Date(run.createdAt).getTime() <= windowMs
        ) {
          return {
            existingRunId: run.id,
            reason: `Duplicate execution blocked: idempotency key "${trimmedKey}" already ran within the ${params.deduplicationWindowSeconds}s deduplication window (run ${run.id}).`,
          };
        }
      }

      if (
        params.preventDuplicateActiveRuns &&
        isActive &&
        stableJson(run.inputPayload) === inputSig
      ) {
        return {
          existingRunId: run.id,
          reason: `Duplicate active execution blocked: run ${run.id} with identical input is currently ${run.status}.`,
        };
      }
    }

    return null;
  }

  createRun(params: {
    organizationId: string;
    workflow: WorkflowDefinitionRecord;
    version: WorkflowVersionRecord;
    triggerSource: WorkflowRunTriggerSource;
    triggeredBy: string;
    idempotencyKey: string;
    inputPayload: Record<string, unknown>;
    initialStepId: string;
  }): WorkflowRunRecord {
    const now = new Date().toISOString();
    const run: WorkflowRunRecord = {
      id: `wfrun_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      workflowId: params.workflow.id,
      workflowVersionId: params.version.id,
      workflowName: params.workflow.name,
      versionNumber: params.version.versionNumber,
      status: 'queued',
      triggerSource: params.triggerSource,
      triggeredBy: params.triggeredBy,
      currentStepId: params.initialStepId,
      pendingApprovalId: '',
      idempotencyKey: params.idempotencyKey.trim().slice(0, 128),
      inputPayload: structuredClone(params.inputPayload),
      contextState: {},
      executedStepIds: [],
      completedStepCount: 0,
      totalStepCount: params.version.steps.length,
      retryCount: 0,
      finalSummary: '',
      errorMessage: '',
      createdAt: now,
      updatedAt: now,
    };

    this.runs.set(run.id, run);

    // Prune oldest completed/failed runs if over org limit
    const orgRuns = this.listRuns(params.organizationId);
    if (orgRuns.length > MAX_RUNS_PER_ORG) {
      for (const stale of orgRuns.slice(MAX_RUNS_PER_ORG)) {
        if (!ACTIVE_RUN_STATUSES.has(stale.status)) {
          this.runs.delete(stale.id);
          this.stepRunsByRun.delete(stale.id);
          this.auditLogsByRun.delete(stale.id);
        }
      }
    }

    this.saveToDisk();
    return run;
  }

  getRun(organizationId: string, runId: string): WorkflowRunRecord {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(runId, 'runId');
    const run = this.runs.get(runId);
    if (!run) {
      throw new NotFoundError('Workflow run not found.');
    }
    if (run.organizationId !== organizationId) {
      throw new TenantIsolationError(
        'Access denied: workflow run belongs to a different organization.'
      );
    }
    return run;
  }

  updateRun(
    organizationId: string,
    runId: string,
    patch: Partial<
      Pick<
        WorkflowRunRecord,
        | 'status'
        | 'currentStepId'
        | 'pendingApprovalId'
        | 'contextState'
        | 'executedStepIds'
        | 'completedStepCount'
        | 'retryCount'
        | 'finalSummary'
        | 'errorMessage'
      >
    >
  ): WorkflowRunRecord {
    const existing = this.getRun(organizationId, runId);
    const updated: WorkflowRunRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.runs.set(runId, updated);
    this.saveToDisk();
    return updated;
  }

  findStepRun(
    organizationId: string,
    runId: string,
    stepId: string
  ): WorkflowStepRunRecord | null {
    this.getRun(organizationId, runId);
    const list = this.stepRunsByRun.get(runId) || [];
    return list.find((s) => s.stepId === stepId) || null;
  }

  upsertStepRun(params: {
    organizationId: string;
    workflowId: string;
    runId: string;
    step: WorkflowStepDefinition;
    status: WorkflowStepRunStatus;
    attemptCount: number;
    maxRetries: number;
    agentId?: string;
    approvalId?: string;
    branchTaken?: string;
    inputSnapshot?: Record<string, unknown> | null;
    outputData?: Record<string, unknown> | null;
    outputSummary?: string;
    errorMessage?: string;
    totalTokens?: number;
  }): WorkflowStepRunRecord {
    const list = [...(this.stepRunsByRun.get(params.runId) || [])];
    const existingIdx = list.findIndex((item) => item.stepId === params.step.id);
    const now = new Date().toISOString();

    if (existingIdx !== -1) {
      const prev = list[existingIdx];
      const next: WorkflowStepRunRecord = {
        ...prev,
        status: params.status,
        attemptCount: params.attemptCount,
        maxRetries: params.maxRetries,
        agentId: params.agentId !== undefined ? params.agentId : prev.agentId,
        approvalId: params.approvalId !== undefined ? params.approvalId : prev.approvalId,
        branchTaken:
          params.branchTaken !== undefined ? params.branchTaken : prev.branchTaken,
        inputSnapshot:
          params.inputSnapshot !== undefined ? params.inputSnapshot : prev.inputSnapshot,
        outputData:
          params.outputData !== undefined ? params.outputData : prev.outputData,
        outputSummary:
          params.outputSummary !== undefined
            ? params.outputSummary.slice(0, 4000)
            : prev.outputSummary,
        errorMessage:
          params.errorMessage !== undefined
            ? params.errorMessage.slice(0, 500)
            : prev.errorMessage,
        totalTokens: params.totalTokens !== undefined ? params.totalTokens : prev.totalTokens,
        updatedAt: now,
      };
      list[existingIdx] = next;
      this.stepRunsByRun.set(params.runId, list);
      this.saveToDisk();
      return next;
    }

    const created: WorkflowStepRunRecord = {
      id: `wfsr_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      workflowId: params.workflowId,
      runId: params.runId,
      stepId: params.step.id,
      stepType: params.step.type,
      stepTitle: params.step.title.slice(0, 140),
      status: params.status,
      attemptCount: params.attemptCount,
      maxRetries: params.maxRetries,
      agentId: params.agentId || params.step.config.agentId || '',
      approvalId: params.approvalId || '',
      branchTaken: params.branchTaken || '',
      inputSnapshot: params.inputSnapshot ?? null,
      outputData: params.outputData ?? null,
      outputSummary: (params.outputSummary || '').slice(0, 4000),
      errorMessage: (params.errorMessage || '').slice(0, 500),
      totalTokens: params.totalTokens ?? 0,
      createdAt: now,
      updatedAt: now,
    };
    list.push(created);
    this.stepRunsByRun.set(params.runId, list);
    this.saveToDisk();
    return created;
  }

  listStepRuns(organizationId: string, runId: string): WorkflowStepRunRecord[] {
    this.getRun(organizationId, runId);
    return [...(this.stepRunsByRun.get(runId) || [])];
  }

  /**
   * Append-only immutable audit log entry.
   */
  appendAuditLog(params: {
    organizationId: string;
    workflowId: string;
    runId: string;
    actorId: string;
    actorRole: OrganizationRole | 'system';
    eventType: WorkflowAuditEventType;
    stepId?: string;
    message: string;
  }): WorkflowAuditLogRecord {
    const entry: WorkflowAuditLogRecord = {
      id: `wfaud_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      workflowId: params.workflowId,
      runId: params.runId,
      actorId: params.actorId,
      actorRole: params.actorRole,
      eventType: params.eventType,
      stepId: (params.stepId || '').slice(0, 128),
      message: params.message.trim().slice(0, 600) || params.eventType,
      createdAt: new Date().toISOString(),
    };
    const existing = this.auditLogsByRun.get(params.runId) || [];
    this.auditLogsByRun.set(params.runId, [...existing, entry]);
    this.saveToDisk();

    const wf = this.workflows.get(entry.workflowId);
    const ident =
      entry.actorId && entry.actorId !== 'system'
        ? teamStore.resolveUserIdentity(entry.actorId)
        : { email: '', displayName: 'System' };

    const actStatus =
      entry.eventType === 'run_failed' || entry.eventType === 'step_failed'
        ? 'error'
        : entry.eventType === 'run_paused' ||
            entry.eventType === 'run_cancelled' ||
            entry.eventType === 'approval_requested' ||
            entry.eventType === 'approval_rejected'
          ? 'warning'
          : 'success';

    analyticsStore.recordActivityEvent({
      organizationId: entry.organizationId,
      dedupeKey: `wf_aud:${entry.id}`,
      category: 'workflows',
      eventType: `workflow_${entry.eventType}`,
      status: actStatus,
      actorUserId: entry.actorId,
      actorEmail: ident.email,
      title: `${wf?.name || 'Workflow'}: ${entry.eventType.replace(/_/g, ' ')}`,
      summary: entry.message,
      resourceType: 'workflow_run',
      resourceId: entry.runId,
      metadata: {
        workflowId: entry.workflowId,
        stepId: entry.stepId,
      },
      createdAt: entry.createdAt,
    });

    if (
      entry.eventType === 'approval_approved' ||
      entry.eventType === 'approval_rejected'
    ) {
      analyticsStore.recordSecurityAudit({
        organizationId: entry.organizationId,
        dedupeKey: `wf_sec:${entry.id}`,
        category: 'governance',
        eventType: `workflow_${entry.eventType}`,
        severity: 'medium',
        actorUserId: entry.actorId,
        actorEmail: ident.email,
        actorRole: entry.actorRole,
        targetId: entry.runId,
        summary: `${wf?.name || entry.workflowId}: ${entry.message}`,
        metadata: {
          workflowId: entry.workflowId,
          stepId: entry.stepId,
        },
        createdAt: entry.createdAt,
      });
    }

    return entry;
  }

  listAuditLogs(organizationId: string, runId: string): WorkflowAuditLogRecord[] {
    this.getRun(organizationId, runId);
    return [...(this.auditLogsByRun.get(runId) || [])];
  }

  listStepRunsForOrg(organizationId: string): WorkflowStepRunRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const items: WorkflowStepRunRecord[] = [];
    for (const list of this.stepRunsByRun.values()) {
      for (const sr of list) {
        if (sr.organizationId === organizationId) {
          items.push(sr);
        }
      }
    }
    return items;
  }

  listAuditLogsForOrg(organizationId: string): WorkflowAuditLogRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const items: WorkflowAuditLogRecord[] = [];
    for (const list of this.auditLogsByRun.values()) {
      for (const entry of list) {
        if (entry.organizationId === organizationId) {
          items.push(entry);
        }
      }
    }
    return items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  clearAllForTesting(): void {
    this.workflows.clear();
    this.versions.clear();
    this.runs.clear();
    this.stepRunsByRun.clear();
    this.auditLogsByRun.clear();
  }
}

export const workflowStore = new WorkflowStore();
