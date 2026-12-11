import type {
  ApprovalComparisonSection,
  ApprovalNotificationEventType,
  ApprovalNotificationSeverity,
  ApprovalRequestRecord,
  ApprovalReviewerCandidate,
  ApprovalReviewerRoleRequirement,
  ApprovalRiskLevel,
  ApprovalSourceType,
  ApprovalSupportingReference,
} from '../lib/approvals/types.ts';
import { generateSecureToken } from '../lib/crypto.ts';
import { getRoleDefinition } from '../lib/rbac.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import { approvalStore } from './approvalStore.ts';
import { documentStore } from './documentStore.ts';
import { orchestratorStore } from './orchestratorStore.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';

export function listReviewerCandidates(
  organizationId: string,
  userId: string
): ApprovalReviewerCandidate[] {
  const members = organizationStore.listMemberships(organizationId, userId);
  const candidates: ApprovalReviewerCandidate[] = [];
  for (const m of members) {
    if (m.status !== 'active') continue;
    try {
      const resolved = teamStore.resolveMemberPermissions(organizationId, m.userId);
      const canReview = resolved.effectivePermissions.includes('approvals:review');
      if (!canReview) continue;
      const canReviewHighRisk = resolved.effectivePermissions.includes(
        'approvals:review_high_risk'
      );
      const roleDef = getRoleDefinition(resolved.effectiveRole);
      candidates.push({
        userId: m.userId,
        role: m.role,
        status: m.status,
        roleLabel: roleDef.label,
        canReviewHighRisk,
        displayLabel:
          m.userId === userId
            ? `${roleDef.label} (You · ${m.userId.slice(0, 8)})`
            : `${roleDef.label} (${m.userId.slice(0, 10)})`,
      });
    } catch {
      // Skip suspended or invalid members
    }
  }
  return candidates;
}

export function notifyEligibleReviewers(params: {
  organizationId: string;
  approval: ApprovalRequestRecord;
  actorUserId: string;
  eventType: ApprovalNotificationEventType;
  title: string;
  message: string;
  severity: ApprovalNotificationSeverity;
}) {
  const members = organizationStore.listMemberships(params.organizationId, params.actorUserId);
  const eligible = members.filter((m) => {
    if (m.status !== 'active') return false;
    try {
      const resolved = teamStore.resolveMemberPermissions(
        params.organizationId,
        m.userId
      );
      if (params.approval.requiredReviewerRole === 'admin') {
        return (
          resolved.effectivePermissions.includes('approvals:review') &&
          resolved.effectivePermissions.includes('approvals:review_high_risk')
        );
      }
      return resolved.effectivePermissions.includes('approvals:review');
    } catch {
      return false;
    }
  });

  const nonActorRecipients = eligible.filter((m) => m.userId !== params.actorUserId);
  const targets = nonActorRecipients.length > 0 ? nonActorRecipients : eligible;

  const created = [];
  for (const recipient of targets) {
    created.push(
      approvalStore.createNotification({
        organizationId: params.organizationId,
        approvalId: params.approval.id,
        recipientUserId: recipient.userId,
        eventType: params.eventType,
        title: params.title,
        message: params.message,
        severity: params.severity,
      })
    );
  }
  return created;
}

export function buildComparisonAndReferences(params: {
  organizationId: string;
  userId: string;
  sourceType: ApprovalSourceType;
  sourceTaskId?: string;
  sourceDocumentId?: string;
  sourceIntegrationApprovalId?: string;
  actionSummary: string;
  originalPreview?: string;
  proposedPreview?: string;
  aiExplanation?: string;
  supportingReferences?: ApprovalSupportingReference[];
}): {
  comparison: ApprovalComparisonSection;
  supportingReferences: ApprovalSupportingReference[];
  resolvedConfidenceScore?: number;
  resolvedUncertaintyLevel?: 'low' | 'medium' | 'high';
  originalPreview: string;
  proposedPreview: string;
} {
  const refs: ApprovalSupportingReference[] = [...(params.supportingReferences || [])];
  let resolvedConfidenceScore: number | undefined;
  let resolvedUncertaintyLevel: 'low' | 'medium' | 'high' | undefined;

  let originalLabel = 'Original Source / Request Context';
  let originalSummary = params.originalPreview?.trim() || '';
  const originalFacts: Array<{ key: string; value: string; source?: string }> = [];

  let proposedLabel = 'AI Result / Proposed Action';
  let proposedSummary = params.proposedPreview?.trim() || params.actionSummary;
  let proposedPayload: Record<string, unknown> | null = null;
  const differences: ApprovalComparisonSection['differences'] = [];

  // Enrich from Document Intelligence if linked
  if (params.sourceDocumentId) {
    try {
      const docDetail = documentStore.getDocumentDetail({
        organizationId: params.organizationId,
        documentId: params.sourceDocumentId,
        userId: params.userId,
      });
      const doc = docDetail.document;
      originalLabel = `Original Document (${doc.fileName})`;
      if (!originalSummary) {
        originalSummary =
          doc.rawExtractedTextPreview ||
          doc.fullExtractedText.slice(0, 1400) ||
          `Document "${doc.title}" (${doc.mimeType}, ${doc.sizeBytes} bytes)`;
      }
      for (const fact of doc.extractedFacts.slice(0, 12)) {
        originalFacts.push({
          key: fact.key,
          value: fact.value,
          source: fact.pageOrSection,
        });
      }

      if (doc.aiAnalysis) {
        proposedLabel = `AI Analysis & Validation (${doc.aiAnalysis.documentType})`;
        if (!params.proposedPreview?.trim()) {
          proposedSummary = [
            doc.aiAnalysis.summary,
            doc.validationResult?.summary
              ? `Validation: ${doc.validationResult.summary}`
              : '',
          ]
            .filter(Boolean)
            .join('\n\n');
        }
        resolvedConfidenceScore = doc.aiAnalysis.overallConfidence;
        resolvedUncertaintyLevel =
          doc.aiAnalysis.uncertaintyScore >= 60
            ? 'high'
            : doc.aiAnalysis.uncertaintyScore >= 30
              ? 'medium'
              : 'low';
        proposedPayload = {
          documentType: doc.aiAnalysis.documentType,
          complianceStatus: doc.validationResult?.complianceStatus || 'not_applicable',
          confidence: doc.aiAnalysis.overallConfidence,
          uncertaintyScore: doc.aiAnalysis.uncertaintyScore,
          keyRisks: doc.aiAnalysis.keyRisks,
          missingFields: doc.missingInformation.map((m) => m.field),
        };
      }

      for (const missing of doc.missingInformation.slice(0, 6)) {
        differences.push({
          field: missing.field,
          originalValue: 'Missing or unreadable in original document',
          proposedValue: `Flagged (${missing.severity}): ${missing.reason}`,
          note: 'Missing data cannot be auto-filled by AI.',
        });
      }

      for (const check of (doc.validationResult?.checks || []).slice(0, 6)) {
        if (check.status !== 'passed') {
          differences.push({
            field: check.rule,
            originalValue: check.evidenceQuote || 'No matching clause quoted',
            proposedValue: `${check.status.toUpperCase()}: ${check.detail}`,
            note: check.knowledgeSourceTitle
              ? `Checked against ${check.knowledgeSourceTitle}`
              : undefined,
          });
        }
      }

      if (!refs.some((r) => r.sourceId === doc.id)) {
        refs.push({
          id: `ref_doc_${doc.id}`,
          type: 'document',
          title: doc.title,
          detail: `${doc.fileName} · ${doc.extractedFacts.length} extracted fact(s) · Compliance: ${
            doc.validationResult?.complianceStatus || 'pending'
          }`,
          sourceId: doc.id,
        });
      }
      for (const cit of doc.validationResult?.knowledgeCitations || []) {
        if (!refs.some((r) => r.sourceId === cit.sourceId)) {
          refs.push({
            id: `ref_kb_${cit.chunkId}`,
            type: 'knowledge_source',
            title: cit.sourceTitle,
            detail: `${cit.collectionName}: ${cit.snippet.slice(0, 220)}`,
            sourceId: cit.sourceId,
          });
        }
      }
    } catch {
      // Ignore if document is unavailable; preserve caller previews
    }
  }

  // Enrich from Orchestrator Task if linked
  if (params.sourceTaskId) {
    try {
      const taskBundle = orchestratorStore.getTaskBundle(
        params.sourceTaskId,
        params.userId,
        { allowReviewer: true, expectedOrganizationId: params.organizationId }
      );
      const { task, steps } = taskBundle;
      if (!params.sourceDocumentId) {
        originalLabel = 'Original Employee Request';
        if (!originalSummary) {
          originalSummary = [
            task.userPrompt,
            task.attachmentsSummary ? `Attachments: ${task.attachmentsSummary}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');
        }
        originalFacts.push(
          { key: 'Intent Category', value: task.intentCategory.replace(/_/g, ' ') },
          { key: 'Selected Specialist Target', value: task.selectedAgentLabel },
          { key: 'AI Confidence', value: `${task.confidenceScore}%` },
          { key: 'Uncertainty Level', value: task.uncertaintyLevel }
        );
      }

      if (!params.proposedPreview?.trim() && task.finalSummary) {
        proposedSummary = task.finalSummary.slice(0, 1800);
      }
      if (resolvedConfidenceScore === undefined) {
        resolvedConfidenceScore = task.confidenceScore;
        resolvedUncertaintyLevel = task.uncertaintyLevel;
      }

      const gatedSteps = steps.filter(
        (s) => s.permissionStatus === 'approval_required' || s.status === 'awaiting_approval'
      );
      for (const s of gatedSteps) {
        differences.push({
          field: `Step ${s.stepIndex + 1}: ${s.title}`,
          originalValue: 'Not yet executed (held by Human Approval policy gate)',
          proposedValue: `${s.toolId} — ${s.description}`,
          note: Object.keys(s.toolInput).length > 0 ? JSON.stringify(s.toolInput) : undefined,
        });
      }

      for (const s of steps) {
        if (!refs.some((r) => r.sourceId === s.id)) {
          refs.push({
            id: `ref_step_${s.id}`,
            type: 'orchestrator_step',
            title: `Step ${s.stepIndex + 1}: ${s.title}`,
            detail: `${s.status.toUpperCase()} · ${s.outputSummary || s.description}`.slice(0, 320),
            sourceId: s.id,
          });
        }
      }
    } catch {
      // Ignore if task is unavailable
    }
  }

  if (!originalSummary) {
    originalSummary =
      'No raw source document attached. Review the requested action summary and supporting context before deciding.';
  }

  const boundedOriginalPreview = originalSummary.slice(0, 2000);
  const boundedProposedPreview = proposedSummary.slice(0, 2000);

  return {
    comparison: {
      originalLabel,
      originalSummary: boundedOriginalPreview,
      originalFacts,
      proposedLabel,
      proposedSummary: boundedProposedPreview,
      proposedPayload,
      differences,
    },
    supportingReferences: refs.slice(0, 20),
    resolvedConfidenceScore,
    resolvedUncertaintyLevel,
    originalPreview: boundedOriginalPreview,
    proposedPreview: boundedProposedPreview,
  };
}

export function createApprovalRequestRecord(params: {
  organizationId: string;
  requestedBy: string;
  requestedByEmail: string;
  actorRole: OrganizationRole;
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
  requiredReviewerRole?: ApprovalReviewerRoleRequirement;
  assignedReviewerId?: string;
  aiConfidenceScore?: number;
  uncertaintyLevel?: 'low' | 'medium' | 'high';
  aiExplanation?: string;
  originalPreview?: string;
  proposedPreview?: string;
  supportingReferences?: ApprovalSupportingReference[];
  canExecuteOnApprove?: boolean;
}): ApprovalRequestRecord {
  assertValidTenantId(params.organizationId, 'organizationId');
  assertValidTenantId(params.requestedBy, 'requestedBy');

  const requiredReviewerRole: ApprovalReviewerRoleRequirement =
    params.requiredReviewerRole ||
    (params.sourceType === 'integration' || params.riskLevel === 'critical'
      ? 'admin'
      : 'specialist_or_admin');

  const enriched = buildComparisonAndReferences({
    organizationId: params.organizationId,
    userId: params.requestedBy,
    sourceType: params.sourceType,
    sourceTaskId: params.sourceTaskId,
    sourceDocumentId: params.sourceDocumentId,
    sourceIntegrationApprovalId: params.sourceIntegrationApprovalId,
    actionSummary: params.actionSummary,
    originalPreview: params.originalPreview,
    proposedPreview: params.proposedPreview,
    aiExplanation: params.aiExplanation,
    supportingReferences: params.supportingReferences,
  });

  const now = new Date().toISOString();
  const record: ApprovalRequestRecord = {
    id: `appr_${generateSecureToken(10)}`,
    organizationId: params.organizationId,
    sourceType: params.sourceType,
    sourceTaskId: params.sourceTaskId || '',
    sourceStepId: params.sourceStepId || '',
    sourceDocumentId: params.sourceDocumentId || '',
    sourceExecutionId: params.sourceExecutionId || '',
    sourceIntegrationApprovalId: params.sourceIntegrationApprovalId || '',
    sourceWorkflowRunId: params.sourceWorkflowRunId || '',
    title: params.title.trim().slice(0, 180),
    actionSummary: params.actionSummary.trim().slice(0, 600),
    riskLevel: params.riskLevel,
    requiredReviewerRole,
    status: 'pending',
    requestedBy: params.requestedBy,
    requestedByEmail: (params.requestedByEmail || '').slice(0, 254),
    assignedReviewerId: params.assignedReviewerId || '',
    reviewedBy: '',
    aiConfidenceScore:
      params.aiConfidenceScore ?? enriched.resolvedConfidenceScore ?? 75,
    uncertaintyLevel:
      params.uncertaintyLevel ?? enriched.resolvedUncertaintyLevel ?? 'medium',
    aiExplanation: (params.aiExplanation || '').trim().slice(0, 2000),
    originalPreview: enriched.originalPreview,
    proposedPreview: enriched.proposedPreview,
    comparison: enriched.comparison,
    supportingReferences: enriched.supportingReferences,
    decisionNote: '',
    changeRequestNote: '',
    executionSummary: '',
    canExecuteOnApprove: Boolean(params.canExecuteOnApprove),
    createdAt: now,
    updatedAt: now,
  };

  approvalStore.saveNewRequest(record);

  approvalStore.appendAuditRecord({
    organizationId: record.organizationId,
    approvalId: record.id,
    actorId: params.requestedBy,
    actorEmail: params.requestedByEmail,
    actorRole: params.actorRole,
    eventType: 'created',
    fromStatus: '',
    toStatus: 'pending',
    note: `Created approval request (${record.sourceType}, risk: ${record.riskLevel}). Action paused pending human review.`,
  });

  notifyEligibleReviewers({
    organizationId: record.organizationId,
    approval: record,
    actorUserId: params.requestedBy,
    eventType: 'approval_requested',
    title: `Approval needed: ${record.title.slice(0, 80)}`,
    message: record.actionSummary.slice(0, 300),
    severity:
      record.riskLevel === 'critical' || record.riskLevel === 'high'
        ? 'warning'
        : 'info',
  });

  return record;
}
