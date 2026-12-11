import fs from 'node:fs';
import path from 'node:path';
import {
  SPECIALIST_AGENT_DEFINITIONS,
  clampAllowedTools,
  getSpecialistAgentDefinition,
  serializeAgentDefinitionForClient,
} from '../lib/agents/registry.ts';
import type {
  SpecialistAgentConfigRecord,
  SpecialistAgentDirectoryEntry,
  SpecialistAgentExecutionRecord,
  SpecialistAgentId,
  SpecialistAgentStatus,
  SpecialistAgentUsageMetrics,
  SpecialistAgentVersionRecord,
} from '../lib/agents/types.ts';
import { generateSecureToken } from '../lib/crypto.ts';
import { ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.ts';
import type { ControlledToolId } from '../lib/orchestrator/types.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import type { PermissionKey } from '../lib/rbac.ts';
import { analyticsStore } from './analyticsStore.ts';
import { teamStore } from './teamStore.ts';

interface PersistedAgentsSnapshot {
  configs: SpecialistAgentConfigRecord[];
  versions: SpecialistAgentVersionRecord[];
  executions: SpecialistAgentExecutionRecord[];
}

const MAX_EXECUTIONS_STORED = 1500;

function makeCompositeKey(organizationId: string, agentId: SpecialistAgentId): string {
  return `${organizationId}::${agentId}`;
}

class AgentStore {
  private readonly configs = new Map<string, SpecialistAgentConfigRecord>();
  private readonly versionsByKey = new Map<string, SpecialistAgentVersionRecord[]>();
  private readonly executions: SpecialistAgentExecutionRecord[] = [];
  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'agents.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedAgentsSnapshot;
      for (const cfg of parsed.configs || []) {
        this.configs.set(makeCompositeKey(cfg.organizationId, cfg.agentId), cfg);
      }
      for (const ver of parsed.versions || []) {
        const key = makeCompositeKey(ver.organizationId, ver.agentId);
        const list = this.versionsByKey.get(key) || [];
        list.push(ver);
        this.versionsByKey.set(key, list);
      }
      for (const list of this.versionsByKey.values()) {
        list.sort((a, b) => b.versionNumber - a.versionNumber);
      }
      if (Array.isArray(parsed.executions)) {
        this.executions.push(...parsed.executions.slice(-MAX_EXECUTIONS_STORED));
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
      const allVersions: SpecialistAgentVersionRecord[] = [];
      for (const list of this.versionsByKey.values()) {
        allVersions.push(...list);
      }
      const snapshot: PersistedAgentsSnapshot = {
        configs: Array.from(this.configs.values()),
        versions: allVersions,
        executions: this.executions.slice(-MAX_EXECUTIONS_STORED),
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal on read-only filesystem edge cases
    }
  }

  resolveScope(
    userId: string,
    rawOrganizationId?: string | null,
    requiredPermission: PermissionKey = 'agents:view'
  ): {
    organizationId: string;
    scope: 'organization' | 'personal';
    userRole: OrganizationRole;
  } {
    assertValidTenantId(userId, 'userId');
    const candidate = rawOrganizationId?.trim() || 'personal';
    if (candidate === 'personal') {
      return { organizationId: 'personal', scope: 'personal', userRole: 'member' };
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

  private ensureInitialized(
    organizationId: string,
    agentId: SpecialistAgentId,
    actorUserId = 'system'
  ): {
    config: SpecialistAgentConfigRecord;
    activeVersion: SpecialistAgentVersionRecord;
    versions: SpecialistAgentVersionRecord[];
  } {
    const key = makeCompositeKey(organizationId, agentId);
    const def = getSpecialistAgentDefinition(agentId);
    let versions = this.versionsByKey.get(key) || [];
    let config = this.configs.get(key);

    if (!config || versions.length === 0) {
      const now = new Date().toISOString();
      const v1Id = `agv_${agentId}_v1`;
      const v1: SpecialistAgentVersionRecord =
        versions[0] || {
          id: v1Id,
          organizationId,
          agentId,
          versionNumber: 1,
          systemInstruction: def.defaultSystemInstruction,
          changeNote: 'Initial governed baseline instruction (v1).',
          createdBy: actorUserId,
          createdAt: now,
        };
      if (versions.length === 0) {
        versions = [v1];
        this.versionsByKey.set(key, versions);
      }
      if (!config) {
        config = {
          id: agentId,
          organizationId,
          agentId,
          status: 'active',
          activeVersionId: v1.id,
          activeVersionNumber: v1.versionNumber,
          confidenceThreshold: def.defaultConfidenceThreshold,
          requireHumanApproval: def.sensitiveActionGate,
          allowedTools: [...def.defaultAllowedTools],
          updatedBy: actorUserId,
          createdAt: now,
          updatedAt: now,
        };
        this.configs.set(key, config);
      }
      this.saveToDisk();
    }

    const activeVersion =
      versions.find((v) => v.id === config.activeVersionId) || versions[0]!;

    return {
      config,
      activeVersion,
      versions: [...versions].sort((a, b) => b.versionNumber - a.versionNumber),
    };
  }

  private computeMetrics(
    organizationId: string,
    agentId: SpecialistAgentId,
    userId: string
  ): SpecialistAgentUsageMetrics {
    const canViewAllOrgExecutions =
      organizationId !== 'personal' &&
      teamStore.hasAnyPermission(organizationId, userId, [
        'audit:view',
        'agents:configure',
      ]);

    const matching = this.executions.filter(
      (ex) =>
        ex.organizationId === organizationId &&
        ex.agentId === agentId &&
        (canViewAllOrgExecutions || ex.userId === userId)
    );

    if (matching.length === 0) {
      return {
        totalRuns: 0,
        completedRuns: 0,
        approvalRequiredRuns: 0,
        failedRuns: 0,
        totalTokens: 0,
        averageLatencyMs: 0,
        lastExecutedAt: null,
      };
    }

    let completedRuns = 0;
    let approvalRequiredRuns = 0;
    let failedRuns = 0;
    let totalTokens = 0;
    let totalLatency = 0;

    for (const ex of matching) {
      if (ex.status === 'completed') completedRuns += 1;
      else if (ex.status === 'awaiting_approval') approvalRequiredRuns += 1;
      else failedRuns += 1;
      totalTokens += ex.totalTokens;
      totalLatency += ex.latencyMs;
    }

    const latest = matching.reduce((max, cur) =>
      new Date(cur.createdAt).getTime() > new Date(max.createdAt).getTime() ? cur : max
    );

    return {
      totalRuns: matching.length,
      completedRuns,
      approvalRequiredRuns,
      failedRuns,
      totalTokens,
      averageLatencyMs: Math.round(totalLatency / matching.length),
      lastExecutedAt: latest.createdAt,
    };
  }

  getRuntimeState(params: {
    organizationId: string;
    agentId: SpecialistAgentId;
    actorUserId: string;
  }): {
    config: SpecialistAgentConfigRecord;
    activeVersion: SpecialistAgentVersionRecord;
  } {
    const state = this.ensureInitialized(
      params.organizationId,
      params.agentId,
      params.actorUserId
    );
    return {
      config: state.config,
      activeVersion: state.activeVersion,
    };
  }

  listAgentsDirectory(params: {
    userId: string;
    organizationId?: string | null;
  }): {
    organizationId: string;
    scope: 'organization' | 'personal';
    userRole: OrganizationRole;
    canManageConfig: boolean;
    agents: SpecialistAgentDirectoryEntry[];
  } {
    const { organizationId, scope, userRole } = this.resolveScope(
      params.userId,
      params.organizationId,
      'agents:view'
    );
    const canManageConfig =
      scope === 'organization' &&
      teamStore.hasPermission(organizationId, params.userId, 'agents:configure');

    const agents: SpecialistAgentDirectoryEntry[] = SPECIALIST_AGENT_DEFINITIONS.map((def) => {
      const { config, activeVersion } = this.ensureInitialized(
        organizationId,
        def.id,
        params.userId
      );
      const metrics = this.computeMetrics(organizationId, def.id, params.userId);
      return {
        definition: serializeAgentDefinitionForClient(def),
        config,
        activeVersion,
        metrics,
        canManageConfig,
      };
    });

    return {
      organizationId,
      scope,
      userRole,
      canManageConfig,
      agents,
    };
  }

  getAgentDetail(params: {
    userId: string;
    organizationId?: string | null;
    agentId: SpecialistAgentId;
  }): {
    organizationId: string;
    scope: 'organization' | 'personal';
    userRole: OrganizationRole;
    canManageConfig: boolean;
    agent: SpecialistAgentDirectoryEntry;
    versions: SpecialistAgentVersionRecord[];
    executions: SpecialistAgentExecutionRecord[];
  } {
    const { organizationId, scope, userRole } = this.resolveScope(
      params.userId,
      params.organizationId,
      'agents:view'
    );
    const canManageConfig =
      scope === 'organization' &&
      teamStore.hasPermission(organizationId, params.userId, 'agents:configure');

    const def = getSpecialistAgentDefinition(params.agentId);
    const { config, activeVersion, versions } = this.ensureInitialized(
      organizationId,
      params.agentId,
      params.userId
    );
    const metrics = this.computeMetrics(organizationId, params.agentId, params.userId);
    const executions = this.listExecutions({
      userId: params.userId,
      organizationId,
      agentId: params.agentId,
      limit: 50,
    });

    return {
      organizationId,
      scope,
      userRole,
      canManageConfig,
      agent: {
        definition: serializeAgentDefinitionForClient(def),
        config,
        activeVersion,
        metrics,
        canManageConfig,
      },
      versions,
      executions,
    };
  }

  private assertCanConfigureOrgAgent(
    userId: string,
    rawOrganizationId?: string | null
  ): { organizationId: string; userRole: OrganizationRole } {
    assertValidTenantId(userId, 'userId');
    const orgId = rawOrganizationId?.trim();
    if (!orgId || orgId === 'personal') {
      throw new ForbiddenError(
        'An active Company Workspace is required to configure Specialist Agents.'
      );
    }
    const perms = teamStore.assertPermission(
      orgId,
      userId,
      'agents:configure',
      'You do not have permission to configure Specialist Agents in this organization.'
    );
    return { organizationId: orgId, userRole: perms.effectiveRole };
  }

  updateAgentConfig(params: {
    userId: string;
    organizationId: string;
    agentId: SpecialistAgentId;
    status?: SpecialistAgentStatus;
    confidenceThreshold?: number;
    requireHumanApproval?: boolean;
    allowedTools?: ControlledToolId[];
  }): SpecialistAgentConfigRecord {
    const { organizationId } = this.assertCanConfigureOrgAgent(
      params.userId,
      params.organizationId
    );
    const def = getSpecialistAgentDefinition(params.agentId);
    const { config } = this.ensureInitialized(organizationId, params.agentId, params.userId);

    if (params.allowedTools) {
      const maxSet = new Set<ControlledToolId>(def.maxAllowedTools);
      const disallowed = params.allowedTools.filter((t) => !maxSet.has(t));
      if (disallowed.length > 0) {
        throw new ForbiddenError(
          `Tool(s) not permitted for ${def.name}: ${disallowed.join(', ')}`
        );
      }
    }

    const nextConfig: SpecialistAgentConfigRecord = {
      ...config,
      status: params.status ?? config.status,
      confidenceThreshold:
        params.confidenceThreshold !== undefined
          ? Math.min(100, Math.max(0, Math.round(params.confidenceThreshold)))
          : config.confidenceThreshold,
      requireHumanApproval:
        params.requireHumanApproval !== undefined
          ? params.requireHumanApproval
          : config.requireHumanApproval,
      allowedTools: params.allowedTools
        ? clampAllowedTools(params.agentId, params.allowedTools)
        : config.allowedTools,
      updatedBy: params.userId,
      updatedAt: new Date().toISOString(),
    };

    this.configs.set(makeCompositeKey(organizationId, params.agentId), nextConfig);
    this.saveToDisk();
    return nextConfig;
  }

  createAgentVersion(params: {
    userId: string;
    organizationId: string;
    agentId: SpecialistAgentId;
    systemInstruction: string;
    changeNote?: string;
    activate?: boolean;
  }): {
    config: SpecialistAgentConfigRecord;
    version: SpecialistAgentVersionRecord;
    versions: SpecialistAgentVersionRecord[];
  } {
    const { organizationId } = this.assertCanConfigureOrgAgent(
      params.userId,
      params.organizationId
    );
    const trimmedInstruction = params.systemInstruction.trim();
    if (trimmedInstruction.length < 10 || trimmedInstruction.length > 8000) {
      throw new ValidationError(
        'Agent system instruction must be between 10 and 8,000 characters.'
      );
    }

    const key = makeCompositeKey(organizationId, params.agentId);
    const { config, versions } = this.ensureInitialized(
      organizationId,
      params.agentId,
      params.userId
    );
    const highestVersionNumber = versions.reduce(
      (max, v) => Math.max(max, v.versionNumber),
      0
    );
    const nextNumber = highestVersionNumber + 1;
    const now = new Date().toISOString();

    const newVersion: SpecialistAgentVersionRecord = {
      id: `agv_${generateSecureToken(8)}`,
      organizationId,
      agentId: params.agentId,
      versionNumber: nextNumber,
      systemInstruction: trimmedInstruction,
      changeNote: (params.changeNote || `Updated instructions (v${nextNumber})`)
        .trim()
        .slice(0, 300),
      createdBy: params.userId,
      createdAt: now,
    };

    const nextVersions = [newVersion, ...versions].sort(
      (a, b) => b.versionNumber - a.versionNumber
    );
    this.versionsByKey.set(key, nextVersions);

    const shouldActivate = params.activate !== false;
    const nextConfig: SpecialistAgentConfigRecord = shouldActivate
      ? {
          ...config,
          activeVersionId: newVersion.id,
          activeVersionNumber: newVersion.versionNumber,
          updatedBy: params.userId,
          updatedAt: now,
        }
      : config;

    if (shouldActivate) {
      this.configs.set(key, nextConfig);
    }
    this.saveToDisk();

    return {
      config: nextConfig,
      version: newVersion,
      versions: nextVersions,
    };
  }

  activateAgentVersion(params: {
    userId: string;
    organizationId: string;
    agentId: SpecialistAgentId;
    versionId: string;
  }): {
    config: SpecialistAgentConfigRecord;
    activeVersion: SpecialistAgentVersionRecord;
  } {
    const { organizationId } = this.assertCanConfigureOrgAgent(
      params.userId,
      params.organizationId
    );
    assertValidTenantId(params.versionId, 'versionId');

    const key = makeCompositeKey(organizationId, params.agentId);
    const { config, versions } = this.ensureInitialized(
      organizationId,
      params.agentId,
      params.userId
    );
    const target = versions.find((v) => v.id === params.versionId);
    if (!target) {
      throw new NotFoundError('Agent instruction version not found.');
    }

    const nextConfig: SpecialistAgentConfigRecord = {
      ...config,
      activeVersionId: target.id,
      activeVersionNumber: target.versionNumber,
      updatedBy: params.userId,
      updatedAt: new Date().toISOString(),
    };
    this.configs.set(key, nextConfig);
    this.saveToDisk();

    return {
      config: nextConfig,
      activeVersion: target,
    };
  }

  recordExecution(record: SpecialistAgentExecutionRecord): SpecialistAgentExecutionRecord {
    this.executions.push(record);
    if (this.executions.length > MAX_EXECUTIONS_STORED) {
      this.executions.splice(0, this.executions.length - MAX_EXECUTIONS_STORED);
    }
    this.saveToDisk();

    if (record.organizationId && record.organizationId !== 'personal') {
      const ident = teamStore.resolveUserIdentity(record.userId);
      analyticsStore.recordActivityEvent({
        organizationId: record.organizationId,
        dedupeKey: `agent_exec:${record.id}`,
        category: 'agents',
        eventType:
          record.status === 'failed'
            ? 'agent_execution_failed'
            : record.status === 'awaiting_approval'
              ? 'agent_execution_awaiting_approval'
              : 'agent_execution_completed',
        status:
          record.status === 'failed'
            ? 'error'
            : record.status === 'awaiting_approval'
              ? 'warning'
              : 'success',
        actorUserId: record.userId,
        actorEmail: ident.email,
        title: `${record.agentName}: ${record.status.replace(/_/g, ' ')}`,
        summary:
          record.status === 'failed'
            ? record.errorMessage || 'Specialist agent execution failed.'
            : `${record.confidenceScore}% confidence · ${record.totalTokens.toLocaleString()} tokens · ${record.latencyMs}ms`,
        resourceType: 'agent_execution',
        resourceId: record.id,
        metadata: {
          agentId: record.agentId,
          totalTokens: record.totalTokens,
          latencyMs: record.latencyMs,
          confidenceScore: record.confidenceScore,
        },
        createdAt: record.createdAt,
      });
    }

    return record;
  }

  listExecutions(params: {
    userId: string;
    organizationId?: string | null;
    agentId?: SpecialistAgentId;
    limit?: number;
  }): SpecialistAgentExecutionRecord[] {
    const { organizationId, scope } = this.resolveScope(
      params.userId,
      params.organizationId,
      'agents:view'
    );
    const canViewAllOrgExecutions =
      scope === 'organization' &&
      teamStore.hasAnyPermission(organizationId, params.userId, [
        'audit:view',
        'agents:configure',
      ]);
    const maxItems = Math.min(100, Math.max(1, params.limit ?? 50));

    return this.executions
      .filter((ex) => {
        if (ex.organizationId !== organizationId) return false;
        if (params.agentId && ex.agentId !== params.agentId) return false;
        if (!canViewAllOrgExecutions && ex.userId !== params.userId) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .slice(0, maxItems);
  }

  listOrgExecutionsForAnalytics(
    organizationId: string
  ): SpecialistAgentExecutionRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return this.executions
      .filter((ex) => ex.organizationId === organizationId)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.configs.clear();
    this.versionsByKey.clear();
    this.executions.length = 0;
  }
}

export const agentStore = new AgentStore();
