import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { estimateModelCostUsd } from '../lib/analytics/pricing.ts';
import type {
  ActivityCategory,
  ActivityEventRecord,
  ActivityStatus,
  SecurityAuditCategory,
  SecurityAuditLogRecord,
  SecurityAuditSeverity,
  UsageEventRecord,
  UsageModule,
} from '../lib/analytics/types.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';

interface PersistedAnalyticsSnapshot {
  usageEvents: UsageEventRecord[];
  activityEvents: ActivityEventRecord[];
  securityAuditLogs: SecurityAuditLogRecord[];
}

const MAX_USAGE_PER_ORG = 5000;
const MAX_ACTIVITY_PER_ORG = 4000;
const MAX_AUDIT_PER_ORG = 4000;

class AnalyticsStore {
  private readonly usageByOrg = new Map<string, UsageEventRecord[]>();
  private readonly activityByOrg = new Map<string, ActivityEventRecord[]>();
  private readonly securityAuditByOrg = new Map<string, SecurityAuditLogRecord[]>();
  private readonly usageDedupeKeys = new Set<string>();
  private readonly activityDedupeKeys = new Set<string>();
  private readonly auditDedupeKeys = new Set<string>();

  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(
      process.cwd(),
      '.data',
      'analytics_activity.json'
    );
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedAnalyticsSnapshot;

      for (const ev of parsed.usageEvents || []) {
        const list = this.usageByOrg.get(ev.organizationId) || [];
        list.push(ev);
        this.usageByOrg.set(ev.organizationId, list);
        this.usageDedupeKeys.add(`${ev.organizationId}:usage:${ev.module}:${ev.sourceId}`);
      }

      for (const ev of parsed.activityEvents || []) {
        const list = this.activityByOrg.get(ev.organizationId) || [];
        list.push(ev);
        this.activityByOrg.set(ev.organizationId, list);
        if (ev.dedupeKey) {
          this.activityDedupeKeys.add(`${ev.organizationId}:${ev.dedupeKey}`);
        }
      }

      for (const log of parsed.securityAuditLogs || []) {
        const list = this.securityAuditByOrg.get(log.organizationId) || [];
        list.push(log);
        this.securityAuditByOrg.set(log.organizationId, list);
        if (log.dedupeKey) {
          this.auditDedupeKeys.add(`${log.organizationId}:${log.dedupeKey}`);
        }
      }
    } catch {
      // Ignore corrupt startup snapshot
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      fs.mkdirSync(path.dirname(this.persistencePath), { recursive: true });
      const usageEvents: UsageEventRecord[] = [];
      for (const list of this.usageByOrg.values()) usageEvents.push(...list);

      const activityEvents: ActivityEventRecord[] = [];
      for (const list of this.activityByOrg.values()) activityEvents.push(...list);

      const securityAuditLogs: SecurityAuditLogRecord[] = [];
      for (const list of this.securityAuditByOrg.values()) securityAuditLogs.push(...list);

      const snapshot: PersistedAnalyticsSnapshot = {
        usageEvents,
        activityEvents,
        securityAuditLogs,
      };
      const tmp = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmp, this.persistencePath);
    } catch {
      // Best-effort persistence in read-only environments
    }
  }

  recordUsageEvent(params: {
    organizationId: string;
    userId: string;
    module: UsageModule;
    sourceId: string;
    provider: string;
    model: string;
    status: 'success' | 'error' | 'timeout';
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    latencyMs: number;
    createdAt?: string;
    dedupe?: boolean;
  }): UsageEventRecord | null {
    if (!params.organizationId || params.organizationId === 'personal') {
      return null;
    }
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.userId, 'userId');

    const safeSourceId = (params.sourceId || `src_${generateSecureToken(6)}`).slice(0, 128);
    const key = `${params.organizationId}:usage:${params.module}:${safeSourceId}`;
    if (params.dedupe && this.usageDedupeKeys.has(key)) {
      return null;
    }

    const promptTokens = Math.max(0, Math.round(params.promptTokens));
    const completionTokens = Math.max(0, Math.round(params.completionTokens));
    const totalTokens = Math.max(promptTokens + completionTokens, Math.round(params.totalTokens));
    const billablePromptTokens =
      totalTokens > promptTokens + completionTokens
        ? totalTokens - completionTokens
        : promptTokens;
    const estimatedCostUsd = estimateModelCostUsd({
      model: params.model,
      provider: params.provider,
      promptTokens: billablePromptTokens,
      completionTokens,
    });

    const record: UsageEventRecord = {
      id: `usge_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      userId: params.userId,
      module: params.module,
      sourceId: safeSourceId,
      provider: (params.provider || 'gemini').slice(0, 60),
      model: (params.model || 'gemini-4-hydrogen').slice(0, 80),
      status: params.status,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd,
      latencyMs: Math.max(0, Math.round(params.latencyMs)),
      createdAt: params.createdAt || new Date().toISOString(),
    };

    const list = this.usageByOrg.get(params.organizationId) || [];
    list.unshift(record);
    if (list.length > MAX_USAGE_PER_ORG) {
      list.length = MAX_USAGE_PER_ORG;
    }
    this.usageByOrg.set(params.organizationId, list);
    this.usageDedupeKeys.add(key);
    this.saveToDisk();
    return Object.freeze({ ...record });
  }

  recordActivityEvent(params: {
    organizationId: string;
    dedupeKey?: string;
    category: ActivityCategory;
    eventType: string;
    status: ActivityStatus;
    actorUserId: string;
    actorEmail?: string;
    title: string;
    summary: string;
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, string | number | boolean>;
    createdAt?: string;
  }): ActivityEventRecord | null {
    if (!params.organizationId || params.organizationId === 'personal') {
      return null;
    }
    assertValidTenantId(params.organizationId, 'organizationId');

    const dedupeKey = (params.dedupeKey || '').trim().slice(0, 180);
    if (dedupeKey) {
      const fullKey = `${params.organizationId}:${dedupeKey}`;
      if (this.activityDedupeKeys.has(fullKey)) {
        return null;
      }
      this.activityDedupeKeys.add(fullKey);
    }

    const record: ActivityEventRecord = {
      id: `actv_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      dedupeKey,
      category: params.category,
      eventType: params.eventType.trim().slice(0, 80),
      status: params.status,
      actorUserId: (params.actorUserId || 'system').slice(0, 128),
      actorEmail: (params.actorEmail || '').slice(0, 254),
      title: params.title.trim().slice(0, 200) || 'Workspace event',
      summary: params.summary.trim().slice(0, 600) || params.title.trim().slice(0, 200),
      resourceType: params.resourceType.trim().slice(0, 60) || 'workspace',
      resourceId: (params.resourceId || '').slice(0, 128),
      metadata: params.metadata ? { ...params.metadata } : undefined,
      createdAt: params.createdAt || new Date().toISOString(),
    };

    const list = this.activityByOrg.get(params.organizationId) || [];
    list.unshift(record);
    if (list.length > MAX_ACTIVITY_PER_ORG) {
      list.length = MAX_ACTIVITY_PER_ORG;
    }
    this.activityByOrg.set(params.organizationId, list);
    this.saveToDisk();
    return Object.freeze({ ...record });
  }

  recordSecurityAudit(params: {
    organizationId: string;
    dedupeKey?: string;
    category: SecurityAuditCategory;
    eventType: string;
    severity: SecurityAuditSeverity;
    actorUserId: string;
    actorEmail?: string;
    actorRole?: OrganizationRole | 'system';
    targetId?: string;
    summary: string;
    metadata?: Record<string, string | number | boolean>;
    createdAt?: string;
  }): SecurityAuditLogRecord | null {
    if (!params.organizationId || params.organizationId === 'personal') {
      return null;
    }
    assertValidTenantId(params.organizationId, 'organizationId');

    const dedupeKey = (params.dedupeKey || '').trim().slice(0, 180);
    if (dedupeKey) {
      const fullKey = `${params.organizationId}:${dedupeKey}`;
      if (this.auditDedupeKeys.has(fullKey)) {
        return null;
      }
      this.auditDedupeKeys.add(fullKey);
    }

    const record: SecurityAuditLogRecord = {
      id: `secaud_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      dedupeKey,
      category: params.category,
      eventType: params.eventType.trim().slice(0, 80),
      severity: params.severity,
      actorUserId: (params.actorUserId || 'system').slice(0, 128),
      actorEmail: (params.actorEmail || '').slice(0, 254),
      actorRole: params.actorRole || 'system',
      targetId: (params.targetId || '').slice(0, 128),
      summary: params.summary.trim().slice(0, 600) || params.eventType,
      metadata: params.metadata ? { ...params.metadata } : undefined,
      createdAt: params.createdAt || new Date().toISOString(),
    };

    const list = this.securityAuditByOrg.get(params.organizationId) || [];
    list.unshift(record);
    if (list.length > MAX_AUDIT_PER_ORG) {
      list.length = MAX_AUDIT_PER_ORG;
    }
    this.securityAuditByOrg.set(params.organizationId, list);
    this.saveToDisk();
    return Object.freeze({ ...record });
  }

  listUsageEvents(organizationId: string): UsageEventRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return (this.usageByOrg.get(organizationId) || []).map((e) => ({ ...e }));
  }

  listActivityEvents(organizationId: string): ActivityEventRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return (this.activityByOrg.get(organizationId) || []).map((e) => ({ ...e }));
  }

  listSecurityAuditLogs(organizationId: string): SecurityAuditLogRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return (this.securityAuditByOrg.get(organizationId) || []).map((e) => ({ ...e }));
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.usageByOrg.clear();
    this.activityByOrg.clear();
    this.securityAuditByOrg.clear();
    this.usageDedupeKeys.clear();
    this.activityDedupeKeys.clear();
    this.auditDedupeKeys.clear();
  }
}

export const analyticsStore = new AnalyticsStore();
