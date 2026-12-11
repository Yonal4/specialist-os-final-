import { z } from 'zod';
import type { OrganizationRole } from '../tenant.ts';

export const APPROVAL_SOURCE_TYPES = [
  'orchestrator',
  'integration',
  'specialist_agent',
  'document_intelligence',
  'workflow',
  'manual',
] as const;

export type ApprovalSourceType = (typeof APPROVAL_SOURCE_TYPES)[number];

export const APPROVAL_RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type ApprovalRiskLevel = (typeof APPROVAL_RISK_LEVELS)[number];

export type ApprovalReviewerRoleRequirement = 'admin' | 'specialist_or_admin';

export const APPROVAL_STATUSES = [
  'pending',
  'in_review',
  'changes_requested',
  'approved',
  'rejected',
  'executed',
  'execution_failed',
  'cancelled',
] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export type ApprovalAuditEventType =
  | 'created'
  | 'assigned'
  | 'commented'
  | 'changes_requested'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'execution_failed'
  | 'cancelled';

export type ApprovalCommentType =
  | 'comment'
  | 'change_request'
  | 'resubmission'
  | 'decision_note';

export type ApprovalNotificationEventType =
  | 'approval_requested'
  | 'reviewer_assigned'
  | 'changes_requested'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'execution_failed'
  | 'comment_added';

export type ApprovalNotificationSeverity = 'info' | 'warning' | 'success' | 'error';

export interface ApprovalSupportingReference {
  id: string;
  type:
    | 'knowledge_source'
    | 'document'
    | 'orchestrator_step'
    | 'agent_execution'
    | 'integration_action'
    | 'policy_rule';
  title: string;
  detail: string;
  sourceId?: string;
}

export interface ApprovalComparisonDiff {
  field: string;
  originalValue: string;
  proposedValue: string;
  note?: string;
}

export interface ApprovalComparisonFact {
  key: string;
  value: string;
  source?: string;
}

export interface ApprovalComparisonSection {
  originalLabel: string;
  originalSummary: string;
  originalFacts: ApprovalComparisonFact[];
  proposedLabel: string;
  proposedSummary: string;
  proposedPayload: Record<string, unknown> | null;
  differences: ApprovalComparisonDiff[];
}

export interface ApprovalRequestRecord {
  id: string;
  organizationId: string;
  sourceType: ApprovalSourceType;
  sourceTaskId: string;
  sourceStepId: string;
  sourceDocumentId: string;
  sourceExecutionId: string;
  sourceIntegrationApprovalId: string;
  sourceWorkflowRunId: string;
  title: string;
  actionSummary: string;
  riskLevel: ApprovalRiskLevel;
  requiredReviewerRole: ApprovalReviewerRoleRequirement;
  status: ApprovalStatus;
  requestedBy: string;
  requestedByEmail: string;
  assignedReviewerId: string;
  reviewedBy: string;
  aiConfidenceScore: number;
  uncertaintyLevel: 'low' | 'medium' | 'high';
  aiExplanation: string;
  originalPreview: string;
  proposedPreview: string;
  comparison: ApprovalComparisonSection;
  supportingReferences: ApprovalSupportingReference[];
  decisionNote: string;
  changeRequestNote: string;
  executionSummary: string;
  canExecuteOnApprove: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalCommentRecord {
  id: string;
  organizationId: string;
  approvalId: string;
  authorId: string;
  authorName: string;
  authorRole: OrganizationRole;
  commentType: ApprovalCommentType;
  body: string;
  createdAt: string;
}

export interface ApprovalAuditRecord {
  id: string;
  organizationId: string;
  approvalId: string;
  actorId: string;
  actorEmail: string;
  actorRole: OrganizationRole | 'system';
  eventType: ApprovalAuditEventType;
  fromStatus: string;
  toStatus: string;
  note: string;
  createdAt: string;
}

export interface ApprovalNotificationRecord {
  id: string;
  organizationId: string;
  approvalId: string;
  recipientUserId: string;
  eventType: ApprovalNotificationEventType;
  title: string;
  message: string;
  severity: ApprovalNotificationSeverity;
  read: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalDashboardSummary {
  totalRequests: number;
  pendingCount: number;
  inReviewCount: number;
  changesRequestedCount: number;
  approvedCount: number;
  executedCount: number;
  executionFailedCount: number;
  rejectedCount: number;
  assignedToMeCount: number;
  unreadNotificationCount: number;
}

export interface ApprovalReviewerCandidate {
  userId: string;
  role: OrganizationRole;
  status: 'active' | 'invited' | 'suspended';
  displayLabel: string;
  email?: string;
  roleLabel?: string;
  canReviewHighRisk?: boolean;
}

export const createApprovalSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  sourceType: z.enum(APPROVAL_SOURCE_TYPES).default('manual'),
  sourceTaskId: z.string().trim().max(128).optional().default(''),
  sourceStepId: z.string().trim().max(128).optional().default(''),
  sourceDocumentId: z.string().trim().max(128).optional().default(''),
  sourceExecutionId: z.string().trim().max(128).optional().default(''),
  sourceIntegrationApprovalId: z.string().trim().max(128).optional().default(''),
  sourceWorkflowRunId: z.string().trim().max(128).optional().default(''),
  title: z.string().trim().min(2).max(180),
  actionSummary: z.string().trim().min(2).max(600),
  riskLevel: z.enum(APPROVAL_RISK_LEVELS).default('medium'),
  requiredReviewerRole: z.enum(['admin', 'specialist_or_admin']).optional(),
  assignedReviewerId: z.string().trim().max(128).optional().default(''),
  aiConfidenceScore: z.number().int().min(0).max(100).optional(),
  uncertaintyLevel: z.enum(['low', 'medium', 'high']).optional(),
  aiExplanation: z.string().trim().max(2000).optional().default(''),
  originalPreview: z.string().trim().max(2000).optional().default(''),
  proposedPreview: z.string().trim().max(2000).optional().default(''),
  supportingReferences: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128),
        type: z.enum([
          'knowledge_source',
          'document',
          'orchestrator_step',
          'agent_execution',
          'integration_action',
          'policy_rule',
        ]),
        title: z.string().trim().min(1).max(180),
        detail: z.string().trim().max(600),
        sourceId: z.string().trim().max(128).optional(),
      })
    )
    .max(20)
    .optional(),
});

export const assignApprovalSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  assignedReviewerId: z.string().trim().max(128).default(''),
  note: z.string().trim().max(500).optional().default(''),
});

export const decisionApprovalSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  decision: z.enum(['approve', 'reject', 'request_changes']),
  note: z.string().trim().max(1000).optional().default(''),
});

export const resubmitApprovalSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  actionSummary: z.string().trim().min(2).max(600).optional(),
  proposedPreview: z.string().trim().min(2).max(2000).optional(),
  note: z.string().trim().min(2).max(1000),
});

export const commentApprovalSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  body: z.string().trim().min(1).max(2000),
});

export const markNotificationsReadSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  notificationId: z.string().trim().max(128).optional(),
  markAll: z.boolean().optional(),
});
