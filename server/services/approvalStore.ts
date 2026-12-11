import fs from 'node:fs';
import path from 'node:path';
import type {
  ApprovalAuditEventType,
  ApprovalAuditRecord,
  ApprovalCommentRecord,
  ApprovalCommentType,
  ApprovalNotificationEventType,
  ApprovalNotificationRecord,
  ApprovalNotificationSeverity,
  ApprovalRequestRecord,
  ApprovalStatus,
} from '../lib/approvals/types.ts';
import { generateSecureToken } from '../lib/crypto.ts';
import { NotFoundError, TenantIsolationError } from '../lib/errors.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import { analyticsStore } from './analyticsStore.ts';

interface PersistedApprovalsSnapshot {
  requests: ApprovalRequestRecord[];
  comments: ApprovalCommentRecord[];
  auditLogs: ApprovalAuditRecord[];
  notifications: ApprovalNotificationRecord[];
}

const MAX_REQUESTS_PER_ORG = 500;
const MAX_NOTIFICATIONS_PER_ORG = 600;

class ApprovalStore {
  private readonly requests = new Map<string, ApprovalRequestRecord>();
  private readonly commentsByApproval = new Map<string, ApprovalCommentRecord[]>();
  private readonly auditByApproval = new Map<string, ApprovalAuditRecord[]>();
  private readonly notificationsByOrg = new Map<string, ApprovalNotificationRecord[]>();

  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'approvals.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedApprovalsSnapshot;
      for (const req of parsed.requests || []) {
        this.requests.set(req.id, req);
      }
      for (const comment of parsed.comments || []) {
        const list = this.commentsByApproval.get(comment.approvalId) || [];
        list.push(comment);
        this.commentsByApproval.set(comment.approvalId, list);
      }
      for (const audit of parsed.auditLogs || []) {
        const list = this.auditByApproval.get(audit.approvalId) || [];
        list.push(audit);
        this.auditByApproval.set(audit.approvalId, list);
      }
      for (const notif of parsed.notifications || []) {
        const list = this.notificationsByOrg.get(notif.organizationId) || [];
        list.push(notif);
        this.notificationsByOrg.set(notif.organizationId, list);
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
      const allComments: ApprovalCommentRecord[] = [];
      for (const list of this.commentsByApproval.values()) {
        allComments.push(...list);
      }
      const allAudits: ApprovalAuditRecord[] = [];
      for (const list of this.auditByApproval.values()) {
        allAudits.push(...list);
      }
      const allNotifications: ApprovalNotificationRecord[] = [];
      for (const list of this.notificationsByOrg.values()) {
        allNotifications.push(...list);
      }
      const snapshot: PersistedApprovalsSnapshot = {
        requests: Array.from(this.requests.values()),
        comments: allComments,
        auditLogs: allAudits,
        notifications: allNotifications,
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal on read-only FS
    }
  }

  saveNewRequest(record: ApprovalRequestRecord): ApprovalRequestRecord {
    assertValidTenantId(record.organizationId, 'organizationId');
    assertValidTenantId(record.id, 'approvalId');
    this.requests.set(record.id, record);

    const orgRequests = Array.from(this.requests.values())
      .filter((r) => r.organizationId === record.organizationId)
      .sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    if (orgRequests.length > MAX_REQUESTS_PER_ORG) {
      for (const stale of orgRequests.slice(MAX_REQUESTS_PER_ORG)) {
        this.requests.delete(stale.id);
      }
    }

    this.saveToDisk();
    return record;
  }

  getRequest(organizationId: string, approvalId: string): ApprovalRequestRecord {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(approvalId, 'approvalId');
    const record = this.requests.get(approvalId);
    if (!record) {
      throw new NotFoundError('Approval request not found.');
    }
    if (record.organizationId !== organizationId) {
      throw new TenantIsolationError(
        'Access denied: approval request belongs to a different organization.'
      );
    }
    return record;
  }

  findByIntegrationApprovalId(
    organizationId: string,
    integrationApprovalId: string
  ): ApprovalRequestRecord | null {
    if (!integrationApprovalId) return null;
    for (const req of this.requests.values()) {
      if (
        req.organizationId === organizationId &&
        req.sourceIntegrationApprovalId === integrationApprovalId
      ) {
        return req;
      }
    }
    return null;
  }

  findByTaskId(organizationId: string, taskId: string): ApprovalRequestRecord | null {
    if (!taskId) return null;
    for (const req of this.requests.values()) {
      if (req.organizationId === organizationId && req.sourceTaskId === taskId) {
        return req;
      }
    }
    return null;
  }

  listRequests(
    organizationId: string,
    filters?: {
      status?: ApprovalStatus;
      sourceType?: string;
    }
  ): ApprovalRequestRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return Array.from(this.requests.values())
      .filter((r) => {
        if (r.organizationId !== organizationId) return false;
        if (filters?.status && r.status !== filters.status) return false;
        if (filters?.sourceType && r.sourceType !== filters.sourceType) return false;
        return true;
      })
      .sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
  }

  updateRequest(
    organizationId: string,
    approvalId: string,
    patch: Partial<
      Pick<
        ApprovalRequestRecord,
        | 'status'
        | 'assignedReviewerId'
        | 'reviewedBy'
        | 'decisionNote'
        | 'changeRequestNote'
        | 'executionSummary'
        | 'actionSummary'
        | 'proposedPreview'
        | 'comparison'
        | 'sourceIntegrationApprovalId'
        | 'sourceTaskId'
        | 'sourceStepId'
        | 'aiConfidenceScore'
        | 'uncertaintyLevel'
        | 'aiExplanation'
        | 'supportingReferences'
        | 'canExecuteOnApprove'
      >
    >
  ): ApprovalRequestRecord {
    const existing = this.getRequest(organizationId, approvalId);
    const updated: ApprovalRequestRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.requests.set(approvalId, updated);
    this.saveToDisk();
    return updated;
  }

  appendComment(params: {
    organizationId: string;
    approvalId: string;
    authorId: string;
    authorName: string;
    authorRole: OrganizationRole;
    commentType: ApprovalCommentType;
    body: string;
  }): ApprovalCommentRecord {
    this.getRequest(params.organizationId, params.approvalId);
    const record: ApprovalCommentRecord = {
      id: `apcmt_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      authorId: params.authorId,
      authorName: params.authorName.trim().slice(0, 120) || params.authorId,
      authorRole: params.authorRole,
      commentType: params.commentType,
      body: params.body.trim().slice(0, 2000),
      createdAt: new Date().toISOString(),
    };
    const existing = this.commentsByApproval.get(params.approvalId) || [];
    const next = [...existing, record];
    this.commentsByApproval.set(params.approvalId, next);
    this.saveToDisk();
    return record;
  }

  listComments(organizationId: string, approvalId: string): ApprovalCommentRecord[] {
    this.getRequest(organizationId, approvalId);
    return [...(this.commentsByApproval.get(approvalId) || [])];
  }

  /**
   * Append-only immutable audit log writer. Records can never be updated or deleted.
   */
  appendAuditRecord(params: {
    organizationId: string;
    approvalId: string;
    actorId: string;
    actorEmail: string;
    actorRole: OrganizationRole | 'system';
    eventType: ApprovalAuditEventType;
    fromStatus: string;
    toStatus: string;
    note: string;
  }): ApprovalAuditRecord {
    const record: ApprovalAuditRecord = {
      id: `apaud_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      actorId: params.actorId,
      actorEmail: params.actorEmail.slice(0, 254),
      actorRole: params.actorRole,
      eventType: params.eventType,
      fromStatus: params.fromStatus.slice(0, 40),
      toStatus: params.toStatus.slice(0, 40),
      note: params.note.slice(0, 1000),
      createdAt: new Date().toISOString(),
    };
    const existing = this.auditByApproval.get(params.approvalId) || [];
    this.auditByApproval.set(params.approvalId, [...existing, record]);
    this.saveToDisk();

    const linkedReq = this.requests.get(params.approvalId);
    const titleBase = linkedReq?.title || 'Approval request';
    const actStatus =
      record.eventType === 'execution_failed'
        ? 'error'
        : record.eventType === 'rejected' ||
            record.eventType === 'changes_requested' ||
            record.eventType === 'created'
          ? 'warning'
          : 'success';

    analyticsStore.recordActivityEvent({
      organizationId: record.organizationId,
      dedupeKey: `appr_aud:${record.id}`,
      category: 'approvals',
      eventType: `approval_${record.eventType}`,
      status: actStatus,
      actorUserId: record.actorId,
      actorEmail: record.actorEmail,
      title: `${titleBase} · ${record.eventType.replace(/_/g, ' ')}`,
      summary: record.note || `${record.fromStatus} -> ${record.toStatus}`,
      resourceType: 'approval',
      resourceId: record.approvalId,
      metadata: {
        fromStatus: record.fromStatus,
        toStatus: record.toStatus,
        riskLevel: linkedReq?.riskLevel || 'low',
      },
      createdAt: record.createdAt,
    });

    if (
      linkedReq &&
      (linkedReq.riskLevel === 'high' || linkedReq.riskLevel === 'critical') &&
      (record.eventType === 'approved' ||
        record.eventType === 'rejected' ||
        record.eventType === 'executed' ||
        record.eventType === 'execution_failed' ||
        record.eventType === 'assigned')
    ) {
      analyticsStore.recordSecurityAudit({
        organizationId: record.organizationId,
        dedupeKey: `appr_sec:${record.id}`,
        category: 'governance',
        eventType: `high_risk_approval_${record.eventType}`,
        severity: linkedReq.riskLevel === 'critical' ? 'critical' : 'high',
        actorUserId: record.actorId,
        actorEmail: record.actorEmail,
        actorRole: record.actorRole,
        targetId: linkedReq.id,
        summary: `[${linkedReq.riskLevel.toUpperCase()}] ${linkedReq.title}: ${record.eventType.replace(/_/g, ' ')}${record.note ? ` — ${record.note}` : ''}`,
        metadata: {
          riskLevel: linkedReq.riskLevel,
          sourceType: linkedReq.sourceType,
          toStatus: record.toStatus,
        },
        createdAt: record.createdAt,
      });
    }

    return Object.freeze({ ...record });
  }

  listAuditHistory(organizationId: string, approvalId: string): ApprovalAuditRecord[] {
    this.getRequest(organizationId, approvalId);
    return (this.auditByApproval.get(approvalId) || []).map((a) => ({ ...a }));
  }

  listAuditHistoryForOrg(
    organizationId: string
  ): Array<ApprovalAuditRecord & { title: string; riskLevel: string; sourceType: string }> {
    assertValidTenantId(organizationId, 'organizationId');
    const items: Array<
      ApprovalAuditRecord & { title: string; riskLevel: string; sourceType: string }
    > = [];
    for (const [approvalId, records] of this.auditByApproval.entries()) {
      const req = this.requests.get(approvalId);
      for (const rec of records) {
        if (rec.organizationId !== organizationId) continue;
        items.push({
          ...rec,
          title: req?.title || 'Approval request',
          riskLevel: req?.riskLevel || 'low',
          sourceType: req?.sourceType || 'manual',
        });
      }
    }
    return items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  createNotification(params: {
    organizationId: string;
    approvalId: string;
    recipientUserId: string;
    eventType: ApprovalNotificationEventType;
    title: string;
    message: string;
    severity: ApprovalNotificationSeverity;
  }): ApprovalNotificationRecord {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.recipientUserId, 'recipientUserId');
    const now = new Date().toISOString();
    const record: ApprovalNotificationRecord = {
      id: `apntf_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      recipientUserId: params.recipientUserId,
      eventType: params.eventType,
      title: params.title.trim().slice(0, 160),
      message: params.message.trim().slice(0, 500),
      severity: params.severity,
      read: false,
      createdAt: now,
      updatedAt: now,
    };
    const list = this.notificationsByOrg.get(params.organizationId) || [];
    const next = [record, ...list].slice(0, MAX_NOTIFICATIONS_PER_ORG);
    this.notificationsByOrg.set(params.organizationId, next);
    this.saveToDisk();
    return record;
  }

  listNotificationsForUser(
    organizationId: string,
    userId: string
  ): ApprovalNotificationRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(userId, 'userId');
    return (this.notificationsByOrg.get(organizationId) || [])
      .filter((n) => n.recipientUserId === userId)
      .sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  markNotificationRead(params: {
    organizationId: string;
    userId: string;
    notificationId?: string;
    markAll?: boolean;
  }): { updatedCount: number; notifications: ApprovalNotificationRecord[] } {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.userId, 'userId');

    const list = this.notificationsByOrg.get(params.organizationId) || [];
    const now = new Date().toISOString();
    let updatedCount = 0;

    if (params.markAll) {
      const next = list.map((n) => {
        if (n.recipientUserId === params.userId && !n.read) {
          updatedCount += 1;
          return { ...n, read: true, updatedAt: now };
        }
        return n;
      });
      this.notificationsByOrg.set(params.organizationId, next);
      this.saveToDisk();
      return {
        updatedCount,
        notifications: this.listNotificationsForUser(params.organizationId, params.userId),
      };
    }

    if (!params.notificationId) {
      return {
        updatedCount: 0,
        notifications: this.listNotificationsForUser(params.organizationId, params.userId),
      };
    }

    const found = list.find((n) => n.id === params.notificationId);
    if (!found) {
      throw new NotFoundError('Notification not found.');
    }
    if (found.recipientUserId !== params.userId) {
      throw new TenantIsolationError(
        'Access denied: you cannot update another user’s notification.'
      );
    }

    const next = list.map((n) => {
      if (n.id === params.notificationId && !n.read) {
        updatedCount += 1;
        return { ...n, read: true, updatedAt: now };
      }
      return n;
    });
    this.notificationsByOrg.set(params.organizationId, next);
    this.saveToDisk();

    return {
      updatedCount,
      notifications: this.listNotificationsForUser(params.organizationId, params.userId),
    };
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.requests.clear();
    this.commentsByApproval.clear();
    this.auditByApproval.clear();
    this.notificationsByOrg.clear();
  }
}

export const approvalStore = new ApprovalStore();
