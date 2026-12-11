import fs from 'node:fs';
import path from 'node:path';
import {
  decryptCredentialPayload,
  encryptCredentialPayload,
  generateSecureToken,
} from '../lib/crypto.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../lib/errors.ts';
import { getIntegrationProvider, listIntegrationProviders } from '../lib/integrations/registry.ts';
import type {
  IntegrationActivityLogRecord,
  IntegrationApprovalRecord,
  IntegrationConnectionRecord,
  IntegrationConnectionView,
  IntegrationCredentialsSecret,
  IntegrationLogEventType,
  IntegrationMarketplaceItem,
  IntegrationProviderId,
} from '../lib/integrations/types.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import { analyticsStore } from './analyticsStore.ts';

interface PersistedIntegrationsSnapshot {
  connections: IntegrationConnectionRecord[];
  approvals: IntegrationApprovalRecord[];
  logs: IntegrationActivityLogRecord[];
}

export interface PendingOAuthNonce {
  nonce: string;
  organizationId: string;
  userId: string;
  providerId: IntegrationProviderId;
  shopDomain?: string;
  expiresAtMs: number;
}

const MAX_LOGS_PER_ORG = 300;
const MAX_APPROVALS_PER_ORG = 300;

class IntegrationStore {
  private readonly connections = new Map<string, IntegrationConnectionRecord>();
  private readonly approvals = new Map<string, IntegrationApprovalRecord>();
  private readonly logsByOrg = new Map<string, IntegrationActivityLogRecord[]>();
  private readonly pendingOAuthNonces = new Map<string, PendingOAuthNonce>();
  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'integrations.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private connectionKey(organizationId: string, providerId: IntegrationProviderId): string {
    return `${organizationId}:${providerId}`;
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedIntegrationsSnapshot;
      for (const conn of parsed.connections || []) {
        this.connections.set(this.connectionKey(conn.organizationId, conn.providerId), conn);
      }
      for (const approval of parsed.approvals || []) {
        this.approvals.set(approval.id, approval);
      }
      for (const log of parsed.logs || []) {
        const list = this.logsByOrg.get(log.organizationId) || [];
        list.push(log);
        this.logsByOrg.set(log.organizationId, list);
      }
    } catch {
      // Ignore corrupt/empty store on boot
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allLogs: IntegrationActivityLogRecord[] = [];
      for (const list of this.logsByOrg.values()) {
        allLogs.push(...list);
      }
      const snapshot: PersistedIntegrationsSnapshot = {
        connections: Array.from(this.connections.values()),
        approvals: Array.from(this.approvals.values()),
        logs: allLogs,
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal in read-only filesystem edge cases
    }
  }

  toPublicConnectionView(
    organizationId: string,
    providerId: IntegrationProviderId,
    record?: IntegrationConnectionRecord
  ): IntegrationConnectionView {
    const provider = getIntegrationProvider(providerId);
    if (!record) {
      return {
        id: providerId,
        organizationId,
        providerId,
        status: provider.serverConfigured ? 'disconnected' : 'not_configured',
        accountLabel: '',
        accountEmail: '',
        externalAccountId: '',
        scopes: [],
        consentAccepted: false,
        consentAcceptedAt: '',
        connectedBy: '',
        lastSyncedAt: '',
        lastError: '',
        supportsWebhooks: provider.supportsWebhooks,
        hasStoredCredentials: false,
        requiresSessionReconnect: false,
        createdAt: '',
        updatedAt: '',
      };
    }

    const effectiveStatus =
      !provider.serverConfigured && record.status === 'connected'
        ? 'not_configured'
        : record.status;

    return {
      id: record.id,
      organizationId: record.organizationId,
      providerId: record.providerId,
      status: effectiveStatus,
      accountLabel: record.accountLabel,
      accountEmail: record.accountEmail,
      externalAccountId: record.externalAccountId,
      scopes: [...record.scopes],
      consentAccepted: record.consentAccepted,
      consentAcceptedAt: record.consentAcceptedAt,
      connectedBy: record.connectedBy,
      lastSyncedAt: record.lastSyncedAt,
      lastError: record.lastError,
      supportsWebhooks: provider.supportsWebhooks,
      hasStoredCredentials: Boolean(record.encryptedCredentials),
      requiresSessionReconnect:
        provider.authType === 'firebase_workspace_oauth' && record.status === 'connected',
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  listMarketplace(organizationId: string): IntegrationMarketplaceItem[] {
    assertValidTenantId(organizationId, 'organizationId');
    return listIntegrationProviders().map((provider) => {
      const record = this.connections.get(this.connectionKey(organizationId, provider.id));
      return {
        provider,
        connection: this.toPublicConnectionView(organizationId, provider.id, record),
      };
    });
  }

  getMarketplaceItem(
    organizationId: string,
    providerId: IntegrationProviderId
  ): IntegrationMarketplaceItem {
    assertValidTenantId(organizationId, 'organizationId');
    const provider = getIntegrationProvider(providerId);
    const record = this.connections.get(this.connectionKey(organizationId, providerId));
    return {
      provider,
      connection: this.toPublicConnectionView(organizationId, providerId, record),
    };
  }

  getConnectionRecord(
    organizationId: string,
    providerId: IntegrationProviderId
  ): IntegrationConnectionRecord | null {
    assertValidTenantId(organizationId, 'organizationId');
    return this.connections.get(this.connectionKey(organizationId, providerId)) || null;
  }

  getDecryptedCredentials(
    organizationId: string,
    providerId: IntegrationProviderId
  ): IntegrationCredentialsSecret | null {
    const record = this.getConnectionRecord(organizationId, providerId);
    if (!record || !record.encryptedCredentials) return null;
    return decryptCredentialPayload<IntegrationCredentialsSecret>(record.encryptedCredentials);
  }

  saveConnection(params: {
    organizationId: string;
    providerId: IntegrationProviderId;
    userId: string;
    accountLabel: string;
    accountEmail?: string;
    externalAccountId?: string;
    scopes: string[];
    consentAccepted: boolean;
    credentials?: IntegrationCredentialsSecret;
    persistCredentials?: boolean;
  }): IntegrationConnectionView {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.userId, 'userId');
    if (!params.consentAccepted) {
      throw new ValidationError('Explicit user consent is required to connect this integration.');
    }

    const key = this.connectionKey(params.organizationId, params.providerId);
    const existing = this.connections.get(key);
    const now = new Date().toISOString();
    const shouldEncrypt = params.persistCredentials !== false && Boolean(params.credentials);
    const encryptedCredentials = shouldEncrypt
      ? encryptCredentialPayload(params.credentials)
      : '';

    const record: IntegrationConnectionRecord = {
      id: params.providerId,
      organizationId: params.organizationId,
      providerId: params.providerId,
      status: 'connected',
      accountLabel: params.accountLabel.slice(0, 160),
      accountEmail: (params.accountEmail || '').slice(0, 254),
      externalAccountId: (params.externalAccountId || '').slice(0, 160),
      scopes: [...params.scopes],
      consentAccepted: true,
      consentAcceptedAt: now,
      connectedBy: params.userId,
      lastSyncedAt: now,
      lastError: '',
      encryptedCredentials,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    this.connections.set(key, record);
    this.appendLog({
      organizationId: params.organizationId,
      providerId: params.providerId,
      actorUserId: params.userId,
      eventType: 'connected',
      status: 'success',
      message: `Connected ${getIntegrationProvider(params.providerId).name} (${record.accountLabel || 'authorized'}).`,
    });
    this.saveToDisk();
    return this.toPublicConnectionView(params.organizationId, params.providerId, record);
  }

  updateCredentials(
    organizationId: string,
    providerId: IntegrationProviderId,
    credentials: IntegrationCredentialsSecret,
    actorUserId: string
  ): void {
    const key = this.connectionKey(organizationId, providerId);
    const existing = this.connections.get(key);
    if (!existing) return;
    const now = new Date().toISOString();
    this.connections.set(key, {
      ...existing,
      status: 'connected',
      lastError: '',
      lastSyncedAt: now,
      encryptedCredentials: encryptCredentialPayload(credentials),
      updatedAt: now,
    });
    this.appendLog({
      organizationId,
      providerId,
      actorUserId,
      eventType: 'token_refreshed',
      status: 'success',
      message: `Refreshed authorization token for ${getIntegrationProvider(providerId).name}.`,
    });
    this.saveToDisk();
  }

  markConnectionStatus(params: {
    organizationId: string;
    providerId: IntegrationProviderId;
    status: 'connected' | 'disconnected' | 'error' | 'token_expired';
    lastError?: string;
    actorUserId: string;
    eventType?: IntegrationLogEventType;
    logMessage?: string;
  }): IntegrationConnectionView {
    const key = this.connectionKey(params.organizationId, params.providerId);
    const existing = this.connections.get(key);
    if (!existing) {
      return this.toPublicConnectionView(params.organizationId, params.providerId);
    }

    const now = new Date().toISOString();
    const updated: IntegrationConnectionRecord = {
      ...existing,
      status: params.status,
      lastError: (params.lastError || '').slice(0, 500),
      lastSyncedAt: params.status === 'connected' ? now : existing.lastSyncedAt,
      updatedAt: now,
    };
    this.connections.set(key, updated);

    if (params.logMessage) {
      this.appendLog({
        organizationId: params.organizationId,
        providerId: params.providerId,
        actorUserId: params.actorUserId,
        eventType:
          params.eventType ||
          (params.status === 'token_expired' ? 'token_expired' : 'error'),
        status: params.status === 'connected' ? 'success' : params.status === 'token_expired' ? 'warning' : 'error',
        message: params.logMessage,
      });
    }

    this.saveToDisk();
    return this.toPublicConnectionView(params.organizationId, params.providerId, updated);
  }

  disconnect(
    organizationId: string,
    providerId: IntegrationProviderId,
    userId: string
  ): IntegrationConnectionView {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(userId, 'userId');
    const key = this.connectionKey(organizationId, providerId);
    const existing = this.connections.get(key);
    const now = new Date().toISOString();

    if (existing) {
      const disconnected: IntegrationConnectionRecord = {
        ...existing,
        status: 'disconnected',
        encryptedCredentials: '',
        lastError: '',
        consentAccepted: false,
        updatedAt: now,
      };
      this.connections.set(key, disconnected);
      this.appendLog({
        organizationId,
        providerId,
        actorUserId: userId,
        eventType: 'disconnected',
        status: 'warning',
        message: `Disconnected ${getIntegrationProvider(providerId).name} and purged stored credentials.`,
      });
      this.saveToDisk();
      return this.toPublicConnectionView(organizationId, providerId, disconnected);
    }

    return this.toPublicConnectionView(organizationId, providerId);
  }

  findOrganizationsByExternalAccount(
    providerId: IntegrationProviderId,
    externalAccountId: string
  ): IntegrationConnectionRecord[] {
    if (!externalAccountId) return [];
    const matches: IntegrationConnectionRecord[] = [];
    for (const record of this.connections.values()) {
      if (
        record.providerId === providerId &&
        record.status === 'connected' &&
        (record.externalAccountId === externalAccountId ||
          record.accountLabel === externalAccountId)
      ) {
        matches.push(record);
      }
    }
    return matches;
  }

  issueOAuthNonce(params: {
    organizationId: string;
    userId: string;
    providerId: IntegrationProviderId;
    shopDomain?: string;
  }): PendingOAuthNonce {
    const now = Date.now();
    // Prune expired nonces opportunistically
    for (const [k, item] of this.pendingOAuthNonces.entries()) {
      if (item.expiresAtMs <= now) {
        this.pendingOAuthNonces.delete(k);
      }
    }
    const entry: PendingOAuthNonce = {
      nonce: generateSecureToken(16),
      organizationId: params.organizationId,
      userId: params.userId,
      providerId: params.providerId,
      shopDomain: params.shopDomain,
      expiresAtMs: now + 10 * 60 * 1000,
    };
    this.pendingOAuthNonces.set(entry.nonce, entry);
    return entry;
  }

  consumeOAuthNonce(
    nonce: string,
    expectedProviderId: IntegrationProviderId
  ): PendingOAuthNonce | null {
    const entry = this.pendingOAuthNonces.get(nonce);
    if (!entry) return null;
    this.pendingOAuthNonces.delete(nonce);
    if (entry.expiresAtMs <= Date.now()) return null;
    if (entry.providerId !== expectedProviderId) return null;
    return entry;
  }

  createApprovalRequest(params: {
    organizationId: string;
    providerId: IntegrationProviderId;
    actionId: string;
    actionLabel: string;
    requestedBy: string;
    requestedByEmail: string;
    summary: string;
    payloadPreview: string;
    inputPayload: Record<string, string>;
  }): IntegrationApprovalRecord {
    assertValidTenantId(params.organizationId, 'organizationId');
    const now = new Date().toISOString();
    const record: IntegrationApprovalRecord = {
      id: `iappr_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      providerId: params.providerId,
      actionId: params.actionId,
      actionLabel: params.actionLabel,
      requestedBy: params.requestedBy,
      requestedByEmail: params.requestedByEmail,
      summary: params.summary.slice(0, 500),
      payloadPreview: params.payloadPreview.slice(0, 1000),
      inputPayload: { ...params.inputPayload },
      status: 'pending',
      reviewedBy: '',
      decisionNote: '',
      resultSummary: '',
      createdAt: now,
      updatedAt: now,
    };

    this.approvals.set(record.id, record);

    const orgApprovals = Array.from(this.approvals.values()).filter(
      (a) => a.organizationId === params.organizationId
    );
    if (orgApprovals.length > MAX_APPROVALS_PER_ORG) {
      orgApprovals.sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const excess = orgApprovals.length - MAX_APPROVALS_PER_ORG;
      for (let i = 0; i < excess; i += 1) {
        this.approvals.delete(orgApprovals[i].id);
      }
    }

    this.appendLog({
      organizationId: params.organizationId,
      providerId: params.providerId,
      actorUserId: params.requestedBy,
      eventType: 'approval_requested',
      status: 'warning',
      message: `Human approval requested for ${params.actionLabel}: ${record.summary}`,
    });
    this.saveToDisk();
    return record;
  }

  listApprovals(organizationId: string): IntegrationApprovalRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return Array.from(this.approvals.values())
      .filter((a) => a.organizationId === organizationId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  getApproval(organizationId: string, approvalId: string): IntegrationApprovalRecord {
    assertValidTenantId(organizationId, 'organizationId');
    const found = this.approvals.get(approvalId);
    if (!found || found.organizationId !== organizationId) {
      throw new NotFoundError('Approval request not found');
    }
    return found;
  }

  updateApprovalDecision(params: {
    organizationId: string;
    approvalId: string;
    reviewedBy: string;
    status: 'approved' | 'declined' | 'executed' | 'failed';
    decisionNote?: string;
    resultSummary?: string;
  }): IntegrationApprovalRecord {
    const existing = this.getApproval(params.organizationId, params.approvalId);
    if (existing.status !== 'pending' && params.status !== 'executed' && params.status !== 'failed') {
      throw new ConflictError(`Approval request has already been ${existing.status}.`);
    }
    if (!params.reviewedBy) {
      throw new ForbiddenError('Reviewer identity is required.');
    }

    const updated: IntegrationApprovalRecord = {
      ...existing,
      status: params.status,
      reviewedBy: params.reviewedBy,
      decisionNote: (params.decisionNote ?? existing.decisionNote).slice(0, 500),
      resultSummary: (params.resultSummary ?? existing.resultSummary).slice(0, 500),
      updatedAt: new Date().toISOString(),
    };
    this.approvals.set(updated.id, updated);

    if (params.status === 'declined') {
      this.appendLog({
        organizationId: params.organizationId,
        providerId: updated.providerId,
        actorUserId: params.reviewedBy,
        eventType: 'approval_declined',
        status: 'warning',
        message: `Declined ${updated.actionLabel}${updated.decisionNote ? `: ${updated.decisionNote}` : ''}.`,
      });
    } else if (params.status === 'executed') {
      this.appendLog({
        organizationId: params.organizationId,
        providerId: updated.providerId,
        actorUserId: params.reviewedBy,
        eventType: 'approval_approved',
        status: 'success',
        message: `Approved and executed ${updated.actionLabel}. ${updated.resultSummary}`.trim(),
      });
    } else if (params.status === 'failed') {
      this.appendLog({
        organizationId: params.organizationId,
        providerId: updated.providerId,
        actorUserId: params.reviewedBy,
        eventType: 'error',
        status: 'error',
        message: `Approved ${updated.actionLabel} failed: ${updated.resultSummary}`.slice(0, 500),
      });
    }

    this.saveToDisk();
    return updated;
  }

  appendLog(params: {
    organizationId: string;
    providerId: IntegrationProviderId;
    actorUserId: string;
    eventType: IntegrationLogEventType;
    status: 'success' | 'warning' | 'error';
    message: string;
  }): IntegrationActivityLogRecord {
    assertValidTenantId(params.organizationId, 'organizationId');
    const log: IntegrationActivityLogRecord = {
      id: `ilog_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      providerId: params.providerId,
      actorUserId: params.actorUserId || 'system',
      eventType: params.eventType,
      status: params.status,
      message: params.message.slice(0, 500),
      createdAt: new Date().toISOString(),
    };

    const existing = this.logsByOrg.get(params.organizationId) || [];
    existing.unshift(log);
    if (existing.length > MAX_LOGS_PER_ORG) {
      existing.length = MAX_LOGS_PER_ORG;
    }
    this.logsByOrg.set(params.organizationId, existing);
    this.saveToDisk();

    if (
      params.eventType === 'connected' ||
      params.eventType === 'disconnected' ||
      params.eventType === 'token_expired' ||
      params.eventType === 'token_refreshed'
    ) {
      analyticsStore.recordSecurityAudit({
        organizationId: log.organizationId,
        dedupeKey: `ilog_sec:${log.id}`,
        category: 'integration_security',
        eventType: `integration_${log.eventType}`,
        severity:
          log.eventType === 'token_expired' || log.eventType === 'disconnected'
            ? 'medium'
            : 'low',
        actorUserId: log.actorUserId,
        actorRole: 'system',
        targetId: log.providerId,
        summary: `[${log.providerId}] ${log.message}`,
        createdAt: log.createdAt,
      });
    } else {
      analyticsStore.recordActivityEvent({
        organizationId: log.organizationId,
        dedupeKey: `ilog_op:${log.id}`,
        category: 'integrations',
        eventType: `integration_${log.eventType}`,
        status: log.status,
        actorUserId: log.actorUserId,
        title: `Integration (${log.providerId}): ${log.eventType.replace(/_/g, ' ')}`,
        summary: log.message,
        resourceType: 'integration',
        resourceId: log.providerId,
        createdAt: log.createdAt,
      });
    }

    return log;
  }

  listLogs(organizationId: string, providerId?: IntegrationProviderId): IntegrationActivityLogRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const list = this.logsByOrg.get(organizationId) || [];
    if (!providerId) return [...list];
    return list.filter((item) => item.providerId === providerId);
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.connections.clear();
    this.approvals.clear();
    this.logsByOrg.clear();
    this.pendingOAuthNonces.clear();
  }
}

export const integrationStore = new IntegrationStore();
