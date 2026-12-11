import type {
  ApprovalAuditRecord,
  ApprovalCommentRecord,
  ApprovalDashboardSummary,
  ApprovalNotificationRecord,
  ApprovalRequestRecord,
  ApprovalReviewerCandidate,
  ApprovalRiskLevel,
  ApprovalSourceType,
  ApprovalStatus,
} from '../lib/approvals/types.ts';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../lib/errors.ts';
import type { FetchLike } from '../lib/integrations/providers.ts';
import { logger } from '../lib/logger.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import {
  buildComparisonAndReferences,
  createApprovalRequestRecord,
  listReviewerCandidates,
  notifyEligibleReviewers,
} from './approvalFactory.ts';
import { approvalStore } from './approvalStore.ts';
import { documentStore } from './documentStore.ts';
import { decideIntegrationApprovalService } from './integrationExecution.ts';
import { decideOrchestratorEscalation } from './orchestratorEngine.ts';
import { orchestratorStore } from './orchestratorStore.ts';
import { teamStore } from './teamStore.ts';
import { decideWorkflowApprovalService } from './workflowEngine.ts';

const TERMINAL_STATUSES = new Set<ApprovalStatus>([
  'rejected',
  'executed',
  'cancelled',
]);

export function evaluateReviewerPermissions(params: {
  organizationId: string;
  userId: string;
  approval: ApprovalRequestRecord;
}): {
  userRole: OrganizationRole;
  canReview: boolean;
  canAssign: boolean;
  canResubmit: boolean;
  blockReason: string;
} {
  const perms = teamStore.resolveMemberPermissions(
    params.organizationId,
    params.userId
  );
  const { approval } = params;

  const isReviewerRole = perms.effectivePermissions.includes('approvals:review');
  const canReviewHighRisk = perms.effectivePermissions.includes(
    'approvals:review_high_risk'
  );
  const meetsRequiredRole =
    approval.requiredReviewerRole === 'admin'
      ? isReviewerRole && canReviewHighRisk
      : isReviewerRole;

  const isAssigneeOrUnassignedOrAdmin =
    !approval.assignedReviewerId ||
    approval.assignedReviewerId === params.userId ||
    canReviewHighRisk;

  const isTerminal =
    TERMINAL_STATUSES.has(approval.status) || approval.status === 'approved';

  let blockReason = '';
  if (isTerminal) {
    blockReason = `This request is already in "${approval.status}" state.`;
  } else if (!isReviewerRole) {
    blockReason =
      'Your role does not include "approvals:review" permission to approve, reject, or request changes.';
  } else if (!meetsRequiredRole) {
    blockReason =
      'This high-risk request requires "approvals:review_high_risk" permission (Owner / Admin or granted override).';
  } else if (!isAssigneeOrUnassignedOrAdmin) {
    blockReason =
      'This request is currently assigned to another reviewer. A high-risk reviewer can reassign or override it.';
  }

  const canReview = !isTerminal && meetsRequiredRole && isAssigneeOrUnassignedOrAdmin;
  const canAssign = !isTerminal && isReviewerRole;
  const canResubmit =
    approval.status === 'changes_requested' &&
    (approval.requestedBy === params.userId || canReview);

  return {
    userRole: perms.effectiveRole,
    canReview,
    canAssign,
    canResubmit,
    blockReason,
  };
}

export function assertReviewerAuthorized(
  organizationId: string,
  userId: string,
  approval: ApprovalRequestRecord
): { userRole: OrganizationRole } {
  const perms = evaluateReviewerPermissions({
    organizationId,
    userId,
    approval,
  });

  if (TERMINAL_STATUSES.has(approval.status) || approval.status === 'approved') {
    throw new ConflictError(
      `Approval request has already been ${approval.status} and cannot be modified.`
    );
  }
  if (!perms.canReview) {
    throw new ForbiddenError(
      perms.blockReason || 'You are not authorized to review this approval request.'
    );
  }

  return { userRole: perms.userRole };
}

export function buildApprovalOverview(params: {
  organizationId: string;
  userId: string;
  status?: ApprovalStatus;
  sourceType?: ApprovalSourceType;
}): {
  organizationId: string;
  userRole: OrganizationRole;
  summary: ApprovalDashboardSummary;
  requests: ApprovalRequestRecord[];
  reviewers: ApprovalReviewerCandidate[];
  notifications: ApprovalNotificationRecord[];
} {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'approvals:view',
    'You do not have permission to view approval requests in this organization.'
  );

  const allRequests = approvalStore.listRequests(params.organizationId);
  const filteredRequests =
    params.status || params.sourceType
      ? allRequests.filter((r) => {
          if (params.status && r.status !== params.status) return false;
          if (params.sourceType && r.sourceType !== params.sourceType) return false;
          return true;
        })
      : allRequests;

  const notifications = approvalStore.listNotificationsForUser(
    params.organizationId,
    params.userId
  );

  const summary: ApprovalDashboardSummary = {
    totalRequests: allRequests.length,
    pendingCount: allRequests.filter((r) => r.status === 'pending').length,
    inReviewCount: allRequests.filter((r) => r.status === 'in_review').length,
    changesRequestedCount: allRequests.filter(
      (r) => r.status === 'changes_requested'
    ).length,
    approvedCount: allRequests.filter((r) => r.status === 'approved').length,
    executedCount: allRequests.filter((r) => r.status === 'executed').length,
    executionFailedCount: allRequests.filter(
      (r) => r.status === 'execution_failed'
    ).length,
    rejectedCount: allRequests.filter((r) => r.status === 'rejected').length,
    assignedToMeCount: allRequests.filter(
      (r) =>
        r.assignedReviewerId === params.userId &&
        (r.status === 'pending' ||
          r.status === 'in_review' ||
          r.status === 'changes_requested')
    ).length,
    unreadNotificationCount: notifications.filter((n) => !n.read).length,
  };

  return {
    organizationId: params.organizationId,
    userRole: perms.effectiveRole,
    summary,
    requests: filteredRequests,
    reviewers: listReviewerCandidates(params.organizationId, params.userId),
    notifications: notifications.slice(0, 60),
  };
}

export function createApprovalRequestService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  sourceType: ApprovalSourceType;
  sourceTaskId?: string;
  sourceStepId?: string;
  sourceDocumentId?: string;
  sourceExecutionId?: string;
  sourceIntegrationApprovalId?: string;
  sourceWorkflowRunId?: string;
  title: string;
  actionSummary: string;
  riskLevel: ApprovalRiskLevel;
  requiredReviewerRole?: 'admin' | 'specialist_or_admin';
  assignedReviewerId?: string;
  aiConfidenceScore?: number;
  uncertaintyLevel?: 'low' | 'medium' | 'high';
  aiExplanation?: string;
  originalPreview?: string;
  proposedPreview?: string;
  supportingReferences?: ApprovalRequestRecord['supportingReferences'];
}): {
  approval: ApprovalRequestRecord;
  auditHistory: ApprovalAuditRecord[];
  comments: ApprovalCommentRecord[];
  notifications: ApprovalNotificationRecord[];
} {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'approvals:create',
    'You do not have permission to submit approval requests in this organization.'
  );

  // Verify referenced document/task belongs strictly to the same organization
  if (params.sourceDocumentId) {
    documentStore.getDocumentDetail({
      organizationId: params.organizationId,
      documentId: params.sourceDocumentId,
      userId: params.userId,
    });
  }
  if (params.sourceTaskId) {
    orchestratorStore.assertTaskAccess(params.sourceTaskId, params.userId, {
      allowReviewer: true,
      expectedOrganizationId: params.organizationId,
    });
  }

  if (params.assignedReviewerId) {
    const reviewers = listReviewerCandidates(params.organizationId, params.userId);
    const match = reviewers.find((r) => r.userId === params.assignedReviewerId);
    if (!match) {
      throw new ValidationError(
        'Assigned reviewer must be an active member with approval review permission in this organization.'
      );
    }
  }

  const approval = createApprovalRequestRecord({
    organizationId: params.organizationId,
    requestedBy: params.userId,
    requestedByEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    sourceType: params.sourceType,
    sourceTaskId: params.sourceTaskId,
    sourceStepId: params.sourceStepId,
    sourceDocumentId: params.sourceDocumentId,
    sourceExecutionId: params.sourceExecutionId,
    sourceIntegrationApprovalId: params.sourceIntegrationApprovalId,
    sourceWorkflowRunId: params.sourceWorkflowRunId,
    title: params.title,
    actionSummary: params.actionSummary,
    riskLevel: params.riskLevel,
    requiredReviewerRole: params.requiredReviewerRole,
    assignedReviewerId: params.assignedReviewerId,
    aiConfidenceScore: params.aiConfidenceScore,
    uncertaintyLevel: params.uncertaintyLevel,
    aiExplanation: params.aiExplanation,
    originalPreview: params.originalPreview,
    proposedPreview: params.proposedPreview,
    supportingReferences: params.supportingReferences,
    canExecuteOnApprove: Boolean(
      params.sourceIntegrationApprovalId ||
        params.sourceTaskId ||
        params.sourceWorkflowRunId
    ),
  });

  logger.info('Approval request created (gated before execution)', {
    organizationId: params.organizationId,
    approvalId: approval.id,
    sourceType: approval.sourceType,
    riskLevel: approval.riskLevel,
    requestedBy: params.userId,
  });

  return {
    approval,
    auditHistory: approvalStore.listAuditHistory(params.organizationId, approval.id),
    comments: approvalStore.listComments(params.organizationId, approval.id),
    notifications: approvalStore.listNotificationsForUser(
      params.organizationId,
      params.userId
    ),
  };
}

export function getApprovalDetailService(params: {
  organizationId: string;
  approvalId: string;
  userId: string;
}) {
  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'approvals:view',
    'You do not have permission to view approval request details.'
  );
  const approval = approvalStore.getRequest(params.organizationId, params.approvalId);
  const perms = evaluateReviewerPermissions({
    organizationId: params.organizationId,
    userId: params.userId,
    approval,
  });

  const comments = approvalStore.listComments(params.organizationId, params.approvalId);
  const auditHistory = approvalStore.listAuditHistory(
    params.organizationId,
    params.approvalId
  );
  const reviewers = listReviewerCandidates(params.organizationId, params.userId);

  let linkedDocument = null;
  if (approval.sourceDocumentId) {
    try {
      linkedDocument = documentStore.getDocumentDetail({
        organizationId: params.organizationId,
        documentId: approval.sourceDocumentId,
        userId: params.userId,
      }).document;
    } catch {
      linkedDocument = null;
    }
  }

  let linkedTaskBundle = null;
  if (approval.sourceTaskId) {
    try {
      linkedTaskBundle = orchestratorStore.getTaskBundle(
        approval.sourceTaskId,
        params.userId,
        { allowReviewer: true, expectedOrganizationId: params.organizationId }
      );
    } catch {
      linkedTaskBundle = null;
    }
  }

  return {
    approval,
    permissions: perms,
    comments,
    auditHistory,
    reviewers,
    linkedDocument,
    linkedTaskBundle,
  };
}

export function assignApprovalReviewerService(params: {
  organizationId: string;
  approvalId: string;
  actorUserId: string;
  actorEmail: string;
  assignedReviewerId: string;
  note?: string;
}) {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.actorUserId,
    'approvals:review',
    'You do not have permission to assign approval reviewers.'
  );

  const existing = approvalStore.getRequest(params.organizationId, params.approvalId);
  if (TERMINAL_STATUSES.has(existing.status) || existing.status === 'approved') {
    throw new ConflictError(
      `Cannot reassign approval request in "${existing.status}" status.`
    );
  }

  const nextAssignee = params.assignedReviewerId.trim();
  if (nextAssignee) {
    assertValidTenantId(nextAssignee, 'assignedReviewerId');
    const candidates = listReviewerCandidates(
      params.organizationId,
      params.actorUserId
    );
    const target = candidates.find((c) => c.userId === nextAssignee);
    if (!target) {
      throw new ValidationError(
        'Selected reviewer must be an active member with approval review permission in this organization.'
      );
    }
    if (existing.requiredReviewerRole === 'admin' && !target.canReviewHighRisk) {
      throw new ForbiddenError(
        'This approval request requires a reviewer with high-risk approval permission.'
      );
    }
  }

  const nextStatus: ApprovalStatus =
    nextAssignee && existing.status === 'pending'
      ? 'in_review'
      : !nextAssignee && existing.status === 'in_review'
        ? 'pending'
        : existing.status;

  const updated = approvalStore.updateRequest(
    params.organizationId,
    params.approvalId,
    {
      assignedReviewerId: nextAssignee,
      status: nextStatus,
    }
  );

  const audit = approvalStore.appendAuditRecord({
    organizationId: params.organizationId,
    approvalId: params.approvalId,
    actorId: params.actorUserId,
    actorEmail: params.actorEmail,
    actorRole: perms.effectiveRole,
    eventType: 'assigned',
    fromStatus: existing.status,
    toStatus: nextStatus,
    note:
      params.note?.trim() ||
      (nextAssignee
        ? `Assigned reviewer ${nextAssignee}.`
        : 'Cleared reviewer assignment back to shared review queue.'),
  });

  if (nextAssignee) {
    approvalStore.createNotification({
      organizationId: params.organizationId,
      approvalId: updated.id,
      recipientUserId: nextAssignee,
      eventType: 'reviewer_assigned',
      title: `Assigned for review: ${updated.title.slice(0, 80)}`,
      message: updated.actionSummary.slice(0, 300),
      severity: 'info',
    });
  }

  return { approval: updated, latestAudit: audit };
}

export function addApprovalCommentService(params: {
  organizationId: string;
  approvalId: string;
  userId: string;
  userName: string;
  userEmail: string;
  body: string;
}) {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'approvals:view',
    'You do not have permission to view or comment on approval requests.'
  );
  const existing = approvalStore.getRequest(params.organizationId, params.approvalId);

  const comment = approvalStore.appendComment({
    organizationId: params.organizationId,
    approvalId: params.approvalId,
    authorId: params.userId,
    authorName: params.userName || params.userEmail || params.userId,
    authorRole: perms.effectiveRole,
    commentType: 'comment',
    body: params.body,
  });

  const audit = approvalStore.appendAuditRecord({
    organizationId: params.organizationId,
    approvalId: params.approvalId,
    actorId: params.userId,
    actorEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    eventType: 'commented',
    fromStatus: existing.status,
    toStatus: existing.status,
    note: params.body.trim().slice(0, 280),
  });

  // Notify requester and/or assigned reviewer
  const recipients = new Set<string>();
  if (existing.requestedBy !== params.userId) recipients.add(existing.requestedBy);
  if (existing.assignedReviewerId && existing.assignedReviewerId !== params.userId) {
    recipients.add(existing.assignedReviewerId);
  }
  for (const uid of recipients) {
    approvalStore.createNotification({
      organizationId: params.organizationId,
      approvalId: existing.id,
      recipientUserId: uid,
      eventType: 'comment_added',
      title: `New comment on: ${existing.title.slice(0, 80)}`,
      message: params.body.trim().slice(0, 240),
      severity: 'info',
    });
  }

  return { comment, latestAudit: audit };
}

export function resubmitApprovalAfterChangesService(params: {
  organizationId: string;
  approvalId: string;
  userId: string;
  userName: string;
  userEmail: string;
  actionSummary?: string;
  proposedPreview?: string;
  note: string;
}) {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'approvals:create',
    'You do not have permission to resubmit approval requests.'
  );
  const existing = approvalStore.getRequest(params.organizationId, params.approvalId);

  if (existing.status !== 'changes_requested') {
    throw new ConflictError(
      'Only approval requests in "changes_requested" status can be resubmitted.'
    );
  }

  const isReviewer = perms.effectivePermissions.includes('approvals:review');
  if (existing.requestedBy !== params.userId && !isReviewer) {
    throw new ForbiddenError(
      'Only the original requester or an authorized reviewer can resubmit this request.'
    );
  }

  const nextActionSummary =
    params.actionSummary?.trim() || existing.actionSummary;
  const nextProposedPreview =
    params.proposedPreview?.trim() || existing.proposedPreview;

  const refreshedComparison = buildComparisonAndReferences({
    organizationId: params.organizationId,
    userId: params.userId,
    sourceType: existing.sourceType,
    sourceTaskId: existing.sourceTaskId,
    sourceDocumentId: existing.sourceDocumentId,
    sourceIntegrationApprovalId: existing.sourceIntegrationApprovalId,
    actionSummary: nextActionSummary,
    originalPreview: existing.originalPreview,
    proposedPreview: nextProposedPreview,
    aiExplanation: existing.aiExplanation,
    supportingReferences: existing.supportingReferences,
  });

  const updated = approvalStore.updateRequest(
    params.organizationId,
    params.approvalId,
    {
      status: 'pending',
      reviewedBy: '',
      actionSummary: nextActionSummary.slice(0, 600),
      proposedPreview: nextProposedPreview.slice(0, 2000),
      comparison: refreshedComparison.comparison,
    }
  );

  const comment = approvalStore.appendComment({
    organizationId: params.organizationId,
    approvalId: params.approvalId,
    authorId: params.userId,
    authorName: params.userName || params.userEmail || params.userId,
    authorRole: perms.effectiveRole,
    commentType: 'resubmission',
    body: params.note.trim(),
  });

  const audit = approvalStore.appendAuditRecord({
    organizationId: params.organizationId,
    approvalId: params.approvalId,
    actorId: params.userId,
    actorEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    eventType: 'resubmitted',
    fromStatus: existing.status,
    toStatus: 'pending',
    note: params.note.trim().slice(0, 1000),
  });

  notifyEligibleReviewers({
    organizationId: params.organizationId,
    approval: updated,
    actorUserId: params.userId,
    eventType: 'resubmitted',
    title: `Resubmitted for review: ${updated.title.slice(0, 80)}`,
    message: params.note.trim().slice(0, 280),
    severity: 'info',
  });

  return { approval: updated, comment, latestAudit: audit };
}

export async function decideApprovalRequestService(params: {
  organizationId: string;
  approvalId: string;
  reviewerUserId: string;
  reviewerName: string;
  reviewerEmail: string;
  decision: 'approve' | 'reject' | 'request_changes';
  note?: string;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
}): Promise<{
  approval: ApprovalRequestRecord;
  executionResult?: { summary: string; data?: unknown };
  executionFailed?: boolean;
  executionError?: string;
}> {
  const existing = approvalStore.getRequest(params.organizationId, params.approvalId);
  const { userRole } = assertReviewerAuthorized(
    params.organizationId,
    params.reviewerUserId,
    existing
  );

  const trimmedNote = (params.note || '').trim().slice(0, 1000);

  if (params.decision === 'request_changes') {
    if (!trimmedNote) {
      throw new ValidationError(
        'Please specify what changes are required before returning this request.'
      );
    }

    const updated = approvalStore.updateRequest(
      params.organizationId,
      params.approvalId,
      {
        status: 'changes_requested',
        reviewedBy: params.reviewerUserId,
        changeRequestNote: trimmedNote,
      }
    );

    approvalStore.appendComment({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      authorId: params.reviewerUserId,
      authorName:
        params.reviewerName || params.reviewerEmail || params.reviewerUserId,
      authorRole: userRole,
      commentType: 'change_request',
      body: trimmedNote,
    });

    approvalStore.appendAuditRecord({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      actorId: params.reviewerUserId,
      actorEmail: params.reviewerEmail,
      actorRole: userRole,
      eventType: 'changes_requested',
      fromStatus: existing.status,
      toStatus: 'changes_requested',
      note: trimmedNote,
    });

    approvalStore.createNotification({
      organizationId: params.organizationId,
      approvalId: updated.id,
      recipientUserId: updated.requestedBy,
      eventType: 'changes_requested',
      title: `Changes requested: ${updated.title.slice(0, 80)}`,
      message: trimmedNote.slice(0, 300),
      severity: 'warning',
    });

    return { approval: updated };
  }

  if (params.decision === 'reject') {
    if (existing.sourceIntegrationApprovalId) {
      try {
        await decideIntegrationApprovalService({
          organizationId: params.organizationId,
          approvalId: existing.sourceIntegrationApprovalId,
          reviewerUserId: params.reviewerUserId,
          decision: 'decline',
          decisionNote: trimmedNote,
          skipApprovalMirror: true,
        });
      } catch {
        // Integration approval may already be declined
      }
    }

    if (existing.sourceTaskId) {
      try {
        await decideOrchestratorEscalation({
          taskId: existing.sourceTaskId,
          reviewerUserId: params.reviewerUserId,
          decision: 'decline',
          decisionNote: trimmedNote,
          skipApprovalMirror: true,
        });
      } catch {
        // Task escalation may already be resolved
      }
    }

    if (existing.sourceWorkflowRunId) {
      try {
        await decideWorkflowApprovalService({
          organizationId: params.organizationId,
          runId: existing.sourceWorkflowRunId,
          approvalId: existing.id,
          stepId: existing.sourceStepId || undefined,
          reviewerUserId: params.reviewerUserId,
          reviewerEmail: params.reviewerEmail,
          decision: 'reject',
          decisionNote: trimmedNote,
        });
      } catch {
        // Workflow run may already be resolved or cancelled
      }
    }

    const updated = approvalStore.updateRequest(
      params.organizationId,
      params.approvalId,
      {
        status: 'rejected',
        reviewedBy: params.reviewerUserId,
        decisionNote: trimmedNote,
      }
    );

    if (trimmedNote) {
      approvalStore.appendComment({
        organizationId: params.organizationId,
        approvalId: params.approvalId,
        authorId: params.reviewerUserId,
        authorName:
          params.reviewerName || params.reviewerEmail || params.reviewerUserId,
        authorRole: userRole,
        commentType: 'decision_note',
        body: `Rejected: ${trimmedNote}`,
      });
    }

    approvalStore.appendAuditRecord({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      actorId: params.reviewerUserId,
      actorEmail: params.reviewerEmail,
      actorRole: userRole,
      eventType: 'rejected',
      fromStatus: existing.status,
      toStatus: 'rejected',
      note:
        trimmedNote ||
        'Rejected by human reviewer. Sensitive action was blocked and never executed.',
    });

    approvalStore.createNotification({
      organizationId: params.organizationId,
      approvalId: updated.id,
      recipientUserId: updated.requestedBy,
      eventType: 'rejected',
      title: `Rejected: ${updated.title.slice(0, 80)}`,
      message:
        trimmedNote ||
        'Request rejected by reviewer; no sensitive action was executed.',
      severity: 'error',
    });

    return { approval: updated };
  }

  // APPROVE BRANCH — ONLY NOW MAY A GATED SENSITIVE ACTION EXECUTE
  const approvedRecord = approvalStore.updateRequest(
    params.organizationId,
    params.approvalId,
    {
      status: 'approved',
      reviewedBy: params.reviewerUserId,
      decisionNote: trimmedNote,
    }
  );

  if (trimmedNote) {
    approvalStore.appendComment({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      authorId: params.reviewerUserId,
      authorName:
        params.reviewerName || params.reviewerEmail || params.reviewerUserId,
      authorRole: userRole,
      commentType: 'decision_note',
      body: `Approved: ${trimmedNote}`,
    });
  }

  approvalStore.appendAuditRecord({
    organizationId: params.organizationId,
    approvalId: params.approvalId,
    actorId: params.reviewerUserId,
    actorEmail: params.reviewerEmail,
    actorRole: userRole,
    eventType: 'approved',
    fromStatus: existing.status,
    toStatus: 'approved',
    note: trimmedNote || 'Approved by authorized human reviewer.',
  });

  // Trigger gated execution AFTER approval is granted
  try {
    if (existing.sourceTaskId) {
      const taskBundle = await decideOrchestratorEscalation({
        taskId: existing.sourceTaskId,
        reviewerUserId: params.reviewerUserId,
        decision: 'approve',
        decisionNote: trimmedNote,
        googleAccessToken: params.googleAccessToken,
        fetchImpl: params.fetchImpl,
        skipApprovalMirror: true,
      });

      const failedTask = taskBundle.task.status === 'failed';
      const summaryMsg = failedTask
        ? taskBundle.task.errorMessage ||
          'Post-approval orchestrator execution encountered an error.'
        : 'Approved and executed orchestrator steps cleanly.';

      const finalApproval = approvalStore.updateRequest(
        params.organizationId,
        params.approvalId,
        {
          status: failedTask ? 'execution_failed' : 'executed',
          executionSummary: summaryMsg.slice(0, 1000),
        }
      );

      approvalStore.appendAuditRecord({
        organizationId: params.organizationId,
        approvalId: params.approvalId,
        actorId: params.reviewerUserId,
        actorEmail: params.reviewerEmail,
        actorRole: 'system',
        eventType: failedTask ? 'execution_failed' : 'executed',
        fromStatus: 'approved',
        toStatus: finalApproval.status,
        note: summaryMsg.slice(0, 1000),
      });

      approvalStore.createNotification({
        organizationId: params.organizationId,
        approvalId: finalApproval.id,
        recipientUserId: finalApproval.requestedBy,
        eventType: failedTask ? 'execution_failed' : 'executed',
        title: failedTask
          ? `Execution failed after approval: ${finalApproval.title.slice(0, 70)}`
          : `Approved & executed: ${finalApproval.title.slice(0, 80)}`,
        message: summaryMsg.slice(0, 300),
        severity: failedTask ? 'error' : 'success',
      });

      return {
        approval: finalApproval,
        executionResult: { summary: summaryMsg },
        executionFailed: failedTask,
        executionError: failedTask ? summaryMsg : undefined,
      };
    }

    if (existing.sourceIntegrationApprovalId) {
      const res = await decideIntegrationApprovalService({
        organizationId: params.organizationId,
        approvalId: existing.sourceIntegrationApprovalId,
        reviewerUserId: params.reviewerUserId,
        decision: 'approve',
        decisionNote: trimmedNote,
        googleAccessToken: params.googleAccessToken,
        fetchImpl: params.fetchImpl,
        skipApprovalMirror: true,
      });

      const summaryMsg =
        res.executionResult?.summary ||
        res.approval.resultSummary ||
        'Approved integration action executed.';

      const finalApproval = approvalStore.updateRequest(
        params.organizationId,
        params.approvalId,
        {
          status: 'executed',
          executionSummary: summaryMsg.slice(0, 1000),
        }
      );

      approvalStore.appendAuditRecord({
        organizationId: params.organizationId,
        approvalId: params.approvalId,
        actorId: params.reviewerUserId,
        actorEmail: params.reviewerEmail,
        actorRole: 'system',
        eventType: 'executed',
        fromStatus: 'approved',
        toStatus: 'executed',
        note: summaryMsg.slice(0, 1000),
      });

      approvalStore.createNotification({
        organizationId: params.organizationId,
        approvalId: finalApproval.id,
        recipientUserId: finalApproval.requestedBy,
        eventType: 'executed',
        title: `Approved & executed: ${finalApproval.title.slice(0, 80)}`,
        message: summaryMsg.slice(0, 300),
        severity: 'success',
      });

      return {
        approval: finalApproval,
        executionResult: res.executionResult || { summary: summaryMsg },
      };
    }

    if (existing.sourceWorkflowRunId || existing.sourceType === 'workflow') {
      let workflowSummary =
        'Human approval recorded. Workflow gate cleared and marked ready for workflow execution.';
      let executionFailed = false;

      if (existing.sourceWorkflowRunId) {
        const wfOutcome = await decideWorkflowApprovalService({
          organizationId: params.organizationId,
          runId: existing.sourceWorkflowRunId,
          approvalId: existing.id,
          stepId: existing.sourceStepId || undefined,
          reviewerUserId: params.reviewerUserId,
          reviewerEmail: params.reviewerEmail,
          decision: 'approve',
          decisionNote: trimmedNote,
        });
        workflowSummary = wfOutcome.summary;
        executionFailed = wfOutcome.run.status === 'failed';
      }

      const finalApproval = approvalStore.updateRequest(
        params.organizationId,
        params.approvalId,
        {
          status: executionFailed ? 'execution_failed' : 'executed',
          executionSummary: workflowSummary.slice(0, 1000),
        }
      );
      approvalStore.appendAuditRecord({
        organizationId: params.organizationId,
        approvalId: params.approvalId,
        actorId: params.reviewerUserId,
        actorEmail: params.reviewerEmail,
        actorRole: 'system',
        eventType: executionFailed ? 'execution_failed' : 'executed',
        fromStatus: 'approved',
        toStatus: finalApproval.status,
        note: workflowSummary.slice(0, 1000),
      });
      approvalStore.createNotification({
        organizationId: params.organizationId,
        approvalId: finalApproval.id,
        recipientUserId: finalApproval.requestedBy,
        eventType: executionFailed ? 'execution_failed' : 'executed',
        title: executionFailed
          ? `Workflow failed after approval: ${finalApproval.title.slice(0, 70)}`
          : `Workflow approved & resumed: ${finalApproval.title.slice(0, 72)}`,
        message: workflowSummary.slice(0, 300),
        severity: executionFailed ? 'error' : 'success',
      });
      return {
        approval: finalApproval,
        executionResult: { summary: workflowSummary },
        executionFailed,
        executionError: executionFailed ? workflowSummary : undefined,
      };
    }

    // Document review / Specialist sign-off / Manual approval without automated external API execution
    approvalStore.createNotification({
      organizationId: params.organizationId,
      approvalId: approvedRecord.id,
      recipientUserId: approvedRecord.requestedBy,
      eventType: 'approved',
      title: `Approved: ${approvedRecord.title.slice(0, 80)}`,
      message: trimmedNote || 'Your request has been approved by a human reviewer.',
      severity: 'success',
    });

    return { approval: approvedRecord };
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Post-approval execution failed.';
    const failedApproval = approvalStore.updateRequest(
      params.organizationId,
      params.approvalId,
      {
        status: 'execution_failed',
        executionSummary: errMsg.slice(0, 1000),
      }
    );

    approvalStore.appendAuditRecord({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      actorId: params.reviewerUserId,
      actorEmail: params.reviewerEmail,
      actorRole: 'system',
      eventType: 'execution_failed',
      fromStatus: 'approved',
      toStatus: 'execution_failed',
      note: errMsg.slice(0, 1000),
    });

    approvalStore.createNotification({
      organizationId: params.organizationId,
      approvalId: failedApproval.id,
      recipientUserId: failedApproval.requestedBy,
      eventType: 'execution_failed',
      title: `Execution failed after approval: ${failedApproval.title.slice(0, 70)}`,
      message: errMsg.slice(0, 300),
      severity: 'error',
    });

    return {
      approval: failedApproval,
      executionFailed: true,
      executionError: errMsg,
    };
  }
}

export function listApprovalNotificationsService(params: {
  organizationId: string;
  userId: string;
}) {
  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'approvals:view',
    'You do not have permission to view approval notifications.'
  );
  const notifications = approvalStore.listNotificationsForUser(
    params.organizationId,
    params.userId
  );
  return {
    organizationId: params.organizationId,
    unreadCount: notifications.filter((n) => !n.read).length,
    notifications,
  };
}

export function markApprovalNotificationsReadService(params: {
  organizationId: string;
  userId: string;
  notificationId?: string;
  markAll?: boolean;
}) {
  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'approvals:view',
    'You do not have permission to update approval notifications.'
  );
  const res = approvalStore.markNotificationRead(params);
  return {
    organizationId: params.organizationId,
    updatedCount: res.updatedCount,
    unreadCount: res.notifications.filter((n) => !n.read).length,
    notifications: res.notifications,
  };
}
