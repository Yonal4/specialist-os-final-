import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { ForbiddenError, NotFoundError } from '../lib/errors.ts';
import type {
  OrchestrationExecutionLog,
  OrchestrationLogLevel,
  OrchestrationLogPhase,
  OrchestrationStepRecord,
  OrchestrationTaskBundle,
  OrchestrationTaskRecord,
  OrchestrationTaskStatus,
} from '../lib/orchestrator/types.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import type { PermissionKey } from '../lib/rbac.ts';
import { teamStore } from './teamStore.ts';

interface PersistedOrchestratorSnapshot {
  tasks: OrchestrationTaskRecord[];
  steps: OrchestrationStepRecord[];
  logs: OrchestrationExecutionLog[];
}

const MAX_LOGS_PER_TASK = 150;

class OrchestratorStore {
  private readonly tasks = new Map<string, OrchestrationTaskRecord>();
  private readonly stepsByTask = new Map<string, OrchestrationStepRecord[]>();
  private readonly logsByTask = new Map<string, OrchestrationExecutionLog[]>();
  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'orchestrator.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedOrchestratorSnapshot;
      for (const task of parsed.tasks || []) {
        this.tasks.set(task.id, task);
      }
      for (const step of parsed.steps || []) {
        const list = this.stepsByTask.get(step.taskId) || [];
        list.push(step);
        this.stepsByTask.set(step.taskId, list);
      }
      for (const list of this.stepsByTask.values()) {
        list.sort((a, b) => a.stepIndex - b.stepIndex);
      }
      for (const log of parsed.logs || []) {
        const list = this.logsByTask.get(log.taskId) || [];
        list.push(log);
        this.logsByTask.set(log.taskId, list);
      }
    } catch {
      // Ignore corrupt persistence file on startup
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allSteps: OrchestrationStepRecord[] = [];
      for (const list of this.stepsByTask.values()) {
        allSteps.push(...list);
      }
      const allLogs: OrchestrationExecutionLog[] = [];
      for (const list of this.logsByTask.values()) {
        allLogs.push(...list);
      }
      const snapshot: PersistedOrchestratorSnapshot = {
        tasks: Array.from(this.tasks.values()),
        steps: allSteps,
        logs: allLogs,
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal in read-only filesystem edge cases
    }
  }

  resolveScope(
    userId: string,
    rawOrganizationId?: string | null,
    requiredPermission: PermissionKey = 'ai:chat'
  ): {
    organizationId: string;
    scope: 'organization' | 'personal';
    userRole: OrganizationRole;
  } {
    assertValidTenantId(userId, 'userId');
    const candidate = rawOrganizationId?.trim() || 'personal';
    if (candidate === 'personal') {
      return { organizationId: 'personal', scope: 'personal', userRole: 'admin' };
    }
    const perms = teamStore.assertPermission(
      candidate,
      userId,
      requiredPermission,
      `You do not have "${requiredPermission}" permission in this organization.`
    );
    return {
      organizationId: candidate,
      scope: 'organization',
      userRole: perms.effectiveRole,
    };
  }

  assertTaskAccess(
    taskId: string,
    userId: string,
    options?: { allowReviewer?: boolean; expectedOrganizationId?: string }
  ): OrchestrationTaskRecord {
    assertValidTenantId(taskId, 'taskId');
    assertValidTenantId(userId, 'userId');

    const task = this.tasks.get(taskId);
    if (!task) {
      throw new NotFoundError('Orchestration task not found.');
    }

    if (
      options?.expectedOrganizationId &&
      task.organizationId !== options.expectedOrganizationId
    ) {
      throw new ForbiddenError('Task does not belong to the requested organization.');
    }

    if (task.scope === 'organization') {
      const resolved = teamStore.resolveMemberPermissions(task.organizationId, userId);
      const isReviewer =
        Boolean(options?.allowReviewer) &&
        resolved.effectivePermissions.includes('approvals:review');
      if (task.userId !== userId && !isReviewer) {
        throw new ForbiddenError('You do not have access to this orchestration task.');
      }
      return task;
    }

    if (task.userId !== userId) {
      throw new ForbiddenError('You do not have access to this orchestration task.');
    }
    return task;
  }

  createTask(task: OrchestrationTaskRecord): OrchestrationTaskRecord {
    this.tasks.set(task.id, task);
    this.stepsByTask.set(task.id, []);
    this.logsByTask.set(task.id, []);
    this.saveToDisk();
    return task;
  }

  updateTask(
    taskId: string,
    patch: Partial<OrchestrationTaskRecord>
  ): OrchestrationTaskRecord {
    const existing = this.tasks.get(taskId);
    if (!existing) {
      throw new NotFoundError('Orchestration task not found.');
    }
    const updated: OrchestrationTaskRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(taskId, updated);
    this.saveToDisk();
    return updated;
  }

  replaceSteps(
    taskId: string,
    steps: OrchestrationStepRecord[]
  ): OrchestrationStepRecord[] {
    const sorted = [...steps].sort((a, b) => a.stepIndex - b.stepIndex);
    this.stepsByTask.set(taskId, sorted);
    this.saveToDisk();
    return sorted;
  }

  updateStep(
    taskId: string,
    stepId: string,
    patch: Partial<OrchestrationStepRecord>
  ): OrchestrationStepRecord {
    const list = [...(this.stepsByTask.get(taskId) || [])];
    const idx = list.findIndex((s) => s.id === stepId);
    if (idx < 0) {
      throw new NotFoundError('Orchestration step not found.');
    }
    const updated: OrchestrationStepRecord = {
      ...list[idx]!,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    list[idx] = updated;
    this.stepsByTask.set(taskId, list);
    this.saveToDisk();
    return updated;
  }

  appendLog(params: {
    taskId: string;
    organizationId: string;
    userId: string;
    level: OrchestrationLogLevel;
    phase: OrchestrationLogPhase;
    message: string;
  }): OrchestrationExecutionLog {
    const entry: OrchestrationExecutionLog = {
      id: `olog_${generateSecureToken(8)}`,
      taskId: params.taskId,
      organizationId: params.organizationId,
      userId: params.userId,
      level: params.level,
      phase: params.phase,
      message: params.message.slice(0, 600),
      createdAt: new Date().toISOString(),
    };
    const existing = this.logsByTask.get(params.taskId) || [];
    const next = [...existing, entry].slice(-MAX_LOGS_PER_TASK);
    this.logsByTask.set(params.taskId, next);
    this.saveToDisk();
    return entry;
  }

  getTaskBundle(
    taskId: string,
    userId: string,
    options?: { allowReviewer?: boolean; expectedOrganizationId?: string }
  ): OrchestrationTaskBundle {
    const task = this.assertTaskAccess(taskId, userId, options);
    const steps = [...(this.stepsByTask.get(task.id) || [])].sort(
      (a, b) => a.stepIndex - b.stepIndex
    );
    const logs = [...(this.logsByTask.get(task.id) || [])];
    return { task, steps, logs };
  }

  listTasks(params: {
    userId: string;
    organizationId?: string | null;
    conversationId?: string;
    status?: OrchestrationTaskStatus;
    includeOrgEscalations?: boolean;
  }): OrchestrationTaskBundle[] {
    const { organizationId, scope } = this.resolveScope(
      params.userId,
      params.organizationId,
      'ai:chat'
    );
    const isReviewer =
      scope === 'organization' &&
      teamStore.hasPermission(organizationId, params.userId, 'approvals:review');

    const matched: OrchestrationTaskBundle[] = [];
    for (const task of this.tasks.values()) {
      if (task.organizationId !== organizationId) continue;

      const isOwner = task.userId === params.userId;
      const isPendingEscalationVisible =
        Boolean(params.includeOrgEscalations) &&
        isReviewer &&
        task.requiresHumanEscalation;

      if (!isOwner && !isPendingEscalationVisible) continue;
      if (params.conversationId && task.conversationId !== params.conversationId) {
        continue;
      }
      if (params.status && task.status !== params.status) continue;

      matched.push({
        task,
        steps: [...(this.stepsByTask.get(task.id) || [])].sort(
          (a, b) => a.stepIndex - b.stepIndex
        ),
        logs: [...(this.logsByTask.get(task.id) || [])],
      });
    }

    return matched.sort(
      (a, b) =>
        new Date(b.task.createdAt).getTime() - new Date(a.task.createdAt).getTime()
    );
  }

  listAllOrgTasksForAnalytics(organizationId: string): OrchestrationTaskBundle[] {
    assertValidTenantId(organizationId, 'organizationId');
    const matched: OrchestrationTaskBundle[] = [];
    for (const task of this.tasks.values()) {
      if (task.organizationId !== organizationId) continue;
      matched.push({
        task,
        steps: [...(this.stepsByTask.get(task.id) || [])].sort(
          (a, b) => a.stepIndex - b.stepIndex
        ),
        logs: [...(this.logsByTask.get(task.id) || [])],
      });
    }
    return matched.sort(
      (a, b) =>
        new Date(b.task.createdAt).getTime() - new Date(a.task.createdAt).getTime()
    );
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.tasks.clear();
    this.stepsByTask.clear();
    this.logsByTask.clear();
  }
}

export const orchestratorStore = new OrchestratorStore();
