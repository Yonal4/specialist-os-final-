import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  History,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  PageHeader,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  markApprovalNotificationsReadInFirestore,
  syncApprovalRequestToFirestore,
} from '../lib/firebase';
import type {
  ApprovalAuditEventType,
  ApprovalDetailResponse,
  ApprovalNotificationRecord,
  ApprovalOverviewResponse,
  ApprovalRequestRecord,
  ApprovalRiskLevel,
  ApprovalSourceType,
  ApprovalStatus,
  RouteId,
  TagStatus,
} from '../types';

type QueueFilter =
  | 'needs_attention'
  | 'all'
  | 'assigned_to_me'
  | 'pending'
  | 'in_review'
  | 'changes_requested'
  | 'executed'
  | 'rejected'
  | 'execution_failed';

type DetailTab = 'comparison' | 'comments' | 'audit' | 'notifications';

interface ApprovalsPageProps {
  onNavigate?: (route: RouteId) => void;
}

const SOURCE_LABELS: Record<ApprovalSourceType, string> = {
  orchestrator: 'AI Orchestrator',
  integration: 'Integration Action',
  specialist_agent: 'Specialist Agent',
  document_intelligence: 'Document Intelligence',
  workflow: 'Workflow Gate',
  manual: 'Manual Request',
};

const AUDIT_LABELS: Record<ApprovalAuditEventType, string> = {
  created: 'Created',
  assigned: 'Reviewer Assigned',
  commented: 'Comment Added',
  changes_requested: 'Changes Requested',
  resubmitted: 'Resubmitted',
  approved: 'Approved',
  rejected: 'Rejected',
  executed: 'Executed',
  execution_failed: 'Execution Failed',
  cancelled: 'Cancelled',
};

function getApprovalStatusBadge(status: ApprovalStatus): {
  tag: TagStatus;
  label: string;
} {
  switch (status) {
    case 'pending':
      return { tag: 'wa', label: 'Pending' };
    case 'in_review':
      return { tag: 'wa', label: 'In Review' };
    case 'changes_requested':
      return { tag: 'wa', label: 'Changes Requested' };
    case 'approved':
      return { tag: 'ok', label: 'Approved' };
    case 'executed':
      return { tag: 'ok', label: 'Executed' };
    case 'rejected':
      return { tag: 'off', label: 'Rejected' };
    case 'execution_failed':
      return { tag: 'off', label: 'Execution Failed' };
    case 'cancelled':
      return { tag: 'off', label: 'Cancelled' };
    default:
      return { tag: 'wa', label: status };
  }
}

function getRiskLabel(risk: ApprovalRiskLevel): string {
  if (risk === 'critical') return 'Critical risk';
  if (risk === 'high') return 'High risk';
  if (risk === 'medium') return 'Medium risk';
  return 'Low risk';
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ApprovalsPage({ onNavigate }: ApprovalsPageProps) {
  const { activeBundle, activeOrganizationId, setCreateModalOpen } = useWorkspace();
  const currentUserId = activeBundle?.membership.userId || '';

  const [overview, setOverview] = useState<ApprovalOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  const [selectedApprovalId, setSelectedApprovalId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ApprovalDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [queueFilter, setQueueFilter] = useState<QueueFilter>('needs_attention');
  const [sourceFilter, setSourceFilter] = useState<ApprovalSourceType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<DetailTab>('comparison');

  // Reviewer assignment state
  const [assignReviewerId, setAssignReviewerId] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);

  // Decision state
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionBusy, setDecisionBusy] = useState<
    'approve' | 'reject' | 'request_changes' | null
  >(null);

  // Comment composer state
  const [commentBody, setCommentBody] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);

  // Resubmission state
  const [resubmitSummary, setResubmitSummary] = useState('');
  const [resubmitPreview, setResubmitPreview] = useState('');
  const [resubmitNote, setResubmitNote] = useState('');
  const [resubmitBusy, setResubmitBusy] = useState(false);

  // Create request modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSourceType, setNewSourceType] = useState<ApprovalSourceType>('manual');
  const [newRiskLevel, setNewRiskLevel] = useState<ApprovalRiskLevel>('medium');
  const [newRequiredRole, setNewRequiredRole] = useState<'admin' | 'specialist_or_admin'>(
    'specialist_or_admin'
  );
  const [newAssigneeId, setNewAssigneeId] = useState('');
  const [newActionSummary, setNewActionSummary] = useState('');
  const [newOriginalPreview, setNewOriginalPreview] = useState('');
  const [newProposedPreview, setNewProposedPreview] = useState('');
  const [newAiExplanation, setNewAiExplanation] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!activeOrganizationId) {
        setOverview(null);
        setLoadingOverview(false);
        return;
      }
      if (!silent) {
        setLoadingOverview(true);
        setPageError(null);
      }
      try {
        const res = await apiClient.approvals.overview(activeOrganizationId);
        setOverview(res);
        setSelectedApprovalId((prev) => {
          if (prev && res.requests.some((r) => r.id === prev)) return prev;
          return res.requests[0]?.id ?? null;
        });
      } catch (err) {
        if (!silent) {
          setPageError(
            err instanceof ApiClientError
              ? err.message
              : 'Unable to load Human Approval Center.'
          );
        }
      } finally {
        if (!silent) setLoadingOverview(false);
      }
    },
    [activeOrganizationId]
  );

  const loadDetail = useCallback(
    async (approvalId: string, silent = false) => {
      if (!activeOrganizationId) return;
      if (!silent) {
        setLoadingDetail(true);
        setDetailError(null);
      }
      try {
        const res = await apiClient.approvals.getDetail(
          activeOrganizationId,
          approvalId
        );
        setDetail(res);
        setAssignReviewerId(res.approval.assignedReviewerId || '');
        setResubmitSummary(res.approval.actionSummary || '');
        setResubmitPreview(res.approval.proposedPreview || '');
      } catch (err) {
        if (!silent) {
          setDetailError(
            err instanceof ApiClientError
              ? err.message
              : 'Unable to load approval request details.'
          );
        }
      } finally {
        if (!silent) setLoadingDetail(false);
      }
    },
    [activeOrganizationId]
  );

  useEffect(() => {
    setSelectedApprovalId(null);
    setDetail(null);
    setDecisionNote('');
    setCommentBody('');
    setResubmitNote('');
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!selectedApprovalId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedApprovalId);
  }, [selectedApprovalId, loadDetail]);

  const filteredRequests = useMemo(() => {
    const requests = overview?.requests || [];
    const q = searchQuery.trim().toLowerCase();

    return requests.filter((req) => {
      if (sourceFilter !== 'all' && req.sourceType !== sourceFilter) return false;
      if (queueFilter === 'needs_attention') {
        if (
          req.status !== 'pending' &&
          req.status !== 'in_review' &&
          req.status !== 'changes_requested' &&
          req.status !== 'execution_failed'
        ) {
          return false;
        }
      } else if (queueFilter === 'assigned_to_me') {
        if (req.assignedReviewerId !== currentUserId) return false;
      } else if (queueFilter !== 'all' && req.status !== queueFilter) {
        return false;
      }

      if (!q) return true;
      return (
        req.title.toLowerCase().includes(q) ||
        req.actionSummary.toLowerCase().includes(q) ||
        req.requestedByEmail.toLowerCase().includes(q) ||
        SOURCE_LABELS[req.sourceType].toLowerCase().includes(q) ||
        req.id.toLowerCase().includes(q)
      );
    });
  }, [overview, queueFilter, sourceFilter, searchQuery, currentUserId]);

  const handleAssignReviewer = async () => {
    if (!activeOrganizationId || !detail) return;
    setAssignBusy(true);
    setDetailError(null);
    try {
      const res = await apiClient.approvals.assign(detail.approval.id, {
        organizationId: activeOrganizationId,
        assignedReviewerId: assignReviewerId,
      });
      void syncApprovalRequestToFirestore({
        approval: res.approval,
        auditRecords: [res.latestAudit],
      }).catch((err) => console.warn('Firestore approval assign sync deferred:', err));

      setPageNotice(
        res.approval.assignedReviewerId
          ? 'Reviewer assigned and notified.'
          : 'Reviewer assignment cleared back to shared queue.'
      );
      await Promise.all([loadOverview(true), loadDetail(detail.approval.id, true)]);
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError ? err.message : 'Unable to assign reviewer.'
      );
    } finally {
      setAssignBusy(false);
    }
  };

  const handleDecision = async (decision: 'approve' | 'reject' | 'request_changes') => {
    if (!activeOrganizationId || !detail) return;
    if (decision === 'request_changes' && !decisionNote.trim()) {
      setDetailError(
        'Enter a clear note explaining what changes are required before returning this request.'
      );
      return;
    }

    setDecisionBusy(decision);
    setDetailError(null);
    try {
      const res = await apiClient.approvals.decide(detail.approval.id, {
        organizationId: activeOrganizationId,
        decision,
        note: decisionNote.trim() || undefined,
      });

      const freshDetail = await apiClient.approvals.getDetail(
        activeOrganizationId,
        detail.approval.id
      );
      setDetail(freshDetail);
      void syncApprovalRequestToFirestore({
        approval: freshDetail.approval,
        comments: freshDetail.comments,
        auditRecords: freshDetail.auditHistory,
      }).catch((err) => console.warn('Firestore approval decision sync deferred:', err));

      setDecisionNote('');
      if (res.executionFailed) {
        setDetailError(
          res.executionError ||
            'Approval was recorded, but post-approval execution reported an error.'
        );
      } else if (decision === 'approve') {
        setPageNotice(
          res.executionResult?.summary ||
            'Request approved and recorded in the immutable audit log.'
        );
      } else if (decision === 'reject') {
        setPageNotice('Request rejected. Sensitive action was blocked and never executed.');
      } else {
        setPageNotice('Returned to requester with change instructions.');
      }
      await loadOverview(true);
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to record approval decision.'
      );
    } finally {
      setDecisionBusy(null);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId || !detail || !commentBody.trim()) return;
    setCommentBusy(true);
    setDetailError(null);
    try {
      const res = await apiClient.approvals.addComment(detail.approval.id, {
        organizationId: activeOrganizationId,
        body: commentBody.trim(),
      });
      void syncApprovalRequestToFirestore({
        approval: detail.approval,
        comments: [res.comment],
        auditRecords: [res.latestAudit],
      }).catch((err) => console.warn('Firestore comment sync deferred:', err));
      setCommentBody('');
      await Promise.all([loadOverview(true), loadDetail(detail.approval.id, true)]);
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError ? err.message : 'Unable to post comment.'
      );
    } finally {
      setCommentBusy(false);
    }
  };

  const handleResubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId || !detail || !resubmitNote.trim()) {
      setDetailError('Provide a summary of your revisions before resubmitting.');
      return;
    }
    setResubmitBusy(true);
    setDetailError(null);
    try {
      const res = await apiClient.approvals.resubmit(detail.approval.id, {
        organizationId: activeOrganizationId,
        actionSummary: resubmitSummary.trim() || undefined,
        proposedPreview: resubmitPreview.trim() || undefined,
        note: resubmitNote.trim(),
      });
      void syncApprovalRequestToFirestore({
        approval: res.approval,
        comments: [res.comment],
        auditRecords: [res.latestAudit],
      }).catch((err) => console.warn('Firestore resubmit sync deferred:', err));
      setResubmitNote('');
      setPageNotice('Revision submitted and returned to the review queue.');
      await Promise.all([loadOverview(true), loadDetail(detail.approval.id, true)]);
    } catch (err) {
      setDetailError(
        err instanceof ApiClientError ? err.message : 'Unable to resubmit request.'
      );
    } finally {
      setResubmitBusy(false);
    }
  };

  const handleMarkNotificationRead = async (
    notif?: ApprovalNotificationRecord,
    markAll = false
  ) => {
    if (!activeOrganizationId) return;
    try {
      const res = await apiClient.approvals.markNotificationsRead({
        organizationId: activeOrganizationId,
        notificationId: notif?.id,
        markAll,
      });
      void markApprovalNotificationsReadInFirestore(
        activeOrganizationId,
        res.notifications
      ).catch(() => {});
      await loadOverview(true);
      if (notif?.approvalId) {
        setSelectedApprovalId(notif.approvalId);
        setActiveTab('comparison');
      }
    } catch (err) {
      setPageError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to update notification status.'
      );
    }
  };

  const handleCreateApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId) return;
    if (!newTitle.trim() || !newActionSummary.trim()) {
      setCreateError('Title and action summary are required.');
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      const res = await apiClient.approvals.create({
        organizationId: activeOrganizationId,
        sourceType: newSourceType,
        title: newTitle.trim(),
        actionSummary: newActionSummary.trim(),
        riskLevel: newRiskLevel,
        requiredReviewerRole: newRequiredRole,
        assignedReviewerId: newAssigneeId || undefined,
        originalPreview: newOriginalPreview.trim() || undefined,
        proposedPreview: newProposedPreview.trim() || undefined,
        aiExplanation: newAiExplanation.trim() || undefined,
      });
      void syncApprovalRequestToFirestore({
        approval: res.approval,
        auditRecords: res.auditHistory,
        notifications: res.notifications,
      }).catch((err) => console.warn('Firestore approval create sync deferred:', err));

      setCreateOpen(false);
      setNewTitle('');
      setNewActionSummary('');
      setNewOriginalPreview('');
      setNewProposedPreview('');
      setNewAiExplanation('');
      setNewAssigneeId('');
      setQueueFilter('needs_attention');
      setSelectedApprovalId(res.approval.id);
      setPageNotice('Approval request queued for human review.');
      await loadOverview(true);
    } catch (err) {
      setCreateError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to create approval request.'
      );
    } finally {
      setCreateBusy(false);
    }
  };

  if (!activeBundle) {
    return (
      <div>
        <PageHeader
          title="Approvals"
          subtitle="Central Human Approval Center for AI actions, integrations, compliance sign-offs, and workflow gates."
        />
        <EmptyState
          icon={<ShieldCheck size={20} />}
          title="Company workspace required"
          description="Human approvals, reviewer assignments, and audit trails are strictly isolated per organization. Create or select a company workspace first."
          actionLabel="Create Company Workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  const summary = overview?.summary;
  const activeReq: ApprovalRequestRecord | null = detail?.approval ?? null;
  const perms = detail?.permissions ?? null;
  const reviewers = detail?.reviewers || overview?.reviewers || [];
  const notifications = overview?.notifications || [];

  return (
    <div>
      <PageHeader
        title="Approvals"
        subtitle={`Human Approval Center for ${activeBundle.organization.name} — verify AI reasoning, compare original context against proposed actions, and keep every sensitive step gated until approved.`}
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadOverview()}
              disabled={loadingOverview}
            >
              <RefreshCw size={14} />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
            >
              <Plus size={14} />
              New Approval Request
            </Button>
          </div>
        }
      />

      {pageNotice && (
        <div className="sos-int-notice-banner" role="status">
          <span>{pageNotice}</span>
          <button
            type="button"
            className="btn sm o"
            onClick={() => setPageNotice(null)}
            aria-label="Dismiss notification"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {pageError && (
        <GlassCard style={{ marginBottom: 16 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                color: '#991b1b',
                fontSize: 13.5,
                fontWeight: 600,
              }}
            >
              <AlertCircle size={16} />
              <span>{pageError}</span>
            </div>
            <Button size="sm" variant="outline" onClick={() => void loadOverview()}>
              Retry
            </Button>
          </div>
        </GlassCard>
      )}

      {loadingOverview ? (
        <div style={{ display: 'grid', gap: 16 }}>
          <SkeletonCard lines={2} />
          <div className="sos-doc-layout">
            <SkeletonCard lines={5} />
            <SkeletonCard lines={7} />
          </div>
        </div>
      ) : (
        <>
          {summary && (
            <GlassCard style={{ marginBottom: 18 }}>
              <div className="sos-agent-stat-grid">
                <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                  <small>Pending Review</small>
                  <strong className="sos-tabular">
                    {summary.pendingCount + summary.inReviewCount}
                  </strong>
                </div>
                <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                  <small>Assigned to Me</small>
                  <strong className="sos-tabular">{summary.assignedToMeCount}</strong>
                </div>
                <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                  <small>Changes Requested</small>
                  <strong className="sos-tabular">{summary.changesRequestedCount}</strong>
                </div>
                <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                  <small>Executed</small>
                  <strong className="sos-tabular">{summary.executedCount}</strong>
                </div>
                <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                  <small>Rejected</small>
                  <strong className="sos-tabular">{summary.rejectedCount}</strong>
                </div>
                <div className="sos-agent-stat-cell" style={{ borderTop: 0, paddingTop: 0 }}>
                  <small>Unread Alerts</small>
                  <strong className="sos-tabular">{summary.unreadNotificationCount}</strong>
                </div>
              </div>
            </GlassCard>
          )}

          {overview && overview.requests.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck size={20} />}
              title="No approval requests yet"
              description="Whenever AI Orchestrator escalates a sensitive decision, an Integration action requires authorization, or you submit a document/workflow gate for sign-off, it appears here before anything executes."
              actionLabel="Create Approval Request"
              onAction={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
            />
          ) : (
            <div className="sos-doc-layout">
              {/* Left Master Queue */}
              <GlassCard className="sos-doc-library" title="Approval Queue">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, requester, source..."
                    leftIcon={<Search size={14} />}
                  />

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(
                      [
                        { id: 'needs_attention', label: 'Needs Action' },
                        { id: 'assigned_to_me', label: 'Mine' },
                        { id: 'all', label: 'All' },
                        { id: 'executed', label: 'Executed' },
                        { id: 'rejected', label: 'Rejected' },
                      ] as const
                    ).map((f) => (
                      <Button
                        key={f.id}
                        size="sm"
                        variant={queueFilter === f.id ? 'primary' : 'outline'}
                        onClick={() => setQueueFilter(f.id)}
                      >
                        {f.label}
                      </Button>
                    ))}
                  </div>

                  <select
                    aria-label="Filter by source type"
                    className="sos-select"
                    value={sourceFilter}
                    onChange={(e) =>
                      setSourceFilter(e.target.value as ApprovalSourceType | 'all')
                    }
                  >
                    <option value="all">All sources</option>
                    <option value="orchestrator">AI Orchestrator</option>
                    <option value="integration">Integration Actions</option>
                    <option value="document_intelligence">Document Intelligence</option>
                    <option value="specialist_agent">Specialist Agents</option>
                    <option value="workflow">Workflow Gates</option>
                    <option value="manual">Manual Sign-offs</option>
                  </select>

                  {filteredRequests.length === 0 ? (
                    <div
                      style={{
                        padding: '18px 10px',
                        textAlign: 'center',
                        fontSize: 13,
                        color: 'var(--t2)',
                      }}
                    >
                      No approval requests match your current filter.
                    </div>
                  ) : (
                    <div className="sos-doc-list">
                      {filteredRequests.map((req) => {
                        const badge = getApprovalStatusBadge(req.status);
                        const selected = req.id === selectedApprovalId;
                        const assignedToMe = req.assignedReviewerId === currentUserId;
                        return (
                          <button
                            key={req.id}
                            type="button"
                            className={`sos-doc-list-item ${selected ? 'on' : ''}`}
                            onClick={() => {
                              setSelectedApprovalId(req.id);
                              setDetailError(null);
                            }}
                          >
                            <div className="sos-doc-item-top">
                              <span className="sos-doc-item-title">{req.title}</span>
                              <StatusTag status={badge.tag} label={badge.label} />
                            </div>
                            <div className="sos-doc-item-meta">
                              {SOURCE_LABELS[req.sourceType]} · {getRiskLabel(req.riskLevel)}
                              {assignedToMe ? ' · Assigned to you' : ''}
                            </div>
                            <div className="sos-doc-item-meta sos-tabular">
                              {req.requestedByEmail || req.requestedBy.slice(0, 10)} ·{' '}
                              {formatDateTime(req.updatedAt)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </GlassCard>

              {/* Right Detail & Decision Center */}
              <div style={{ minWidth: 0 }}>
                {loadingDetail && !activeReq ? (
                  <SkeletonCard lines={8} />
                ) : detailError && !activeReq ? (
                  <GlassCard>
                    <div className="sos-doc-banner-err">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <AlertCircle size={16} />
                        <span>{detailError}</span>
                      </div>
                      {selectedApprovalId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void loadDetail(selectedApprovalId)}
                        >
                          Retry
                        </Button>
                      )}
                    </div>
                  </GlassCard>
                ) : !activeReq ? (
                  <GlassCard>
                    <EmptyState
                      icon={<ShieldCheck size={20} />}
                      title="Select an approval request"
                      description="Choose a request from the queue to inspect original context, compare proposed AI changes, verify policy references, or record a review decision."
                    />
                  </GlassCard>
                ) : (
                  <GlassCard>
                    {/* Header */}
                    <div className="sos-doc-detail-head">
                      <div style={{ minWidth: 0, flex: '1 1 320px' }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            flexWrap: 'wrap',
                          }}
                        >
                          <h2 className="sos-h2" style={{ margin: 0 }}>
                            {activeReq.title}
                          </h2>
                          <StatusTag
                            status={getApprovalStatusBadge(activeReq.status).tag}
                            label={getApprovalStatusBadge(activeReq.status).label}
                          />
                        </div>
                        <div
                          className="sub sos-tabular"
                          style={{ margin: '6px 0 0', fontSize: 12.5 }}
                        >
                          {SOURCE_LABELS[activeReq.sourceType]} ·{' '}
                          {getRiskLabel(activeReq.riskLevel)} · Required Reviewer:{' '}
                          {activeReq.requiredReviewerRole === 'admin'
                            ? 'Organization Admin'
                            : 'Specialist or Admin'}{' '}
                          · Confidence: {activeReq.aiConfidenceScore}% (
                          {activeReq.uncertaintyLevel} uncertainty)
                        </div>
                        <div className="sub sos-tabular" style={{ margin: '2px 0 0', fontSize: 12 }}>
                          Requested by {activeReq.requestedByEmail || activeReq.requestedBy} ·{' '}
                          Created {formatDateTime(activeReq.createdAt)}
                        </div>
                      </div>

                      <div className="sos-doc-actions-bar">
                        {activeReq.sourceDocumentId && onNavigate && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onNavigate('documents')}
                          >
                            <FileText size={13} />
                            Open Documents
                          </Button>
                        )}
                        {activeReq.sourceTaskId && onNavigate && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onNavigate('ai-workspace')}
                          >
                            <ExternalLink size={13} />
                            AI Workspace
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void loadDetail(activeReq.id)}
                          disabled={loadingDetail}
                        >
                          <RefreshCw size={13} />
                          Refresh
                        </Button>
                      </div>
                    </div>

                    {detailError && (
                      <div className="sos-doc-banner-err">
                        <span>{detailError}</span>
                      </div>
                    )}

                    {/* Status & Safety Gate Banners */}
                    {(activeReq.status === 'pending' ||
                      activeReq.status === 'in_review') && (
                      <div className="sos-doc-banner-warn">
                        <Clock size={16} style={{ marginTop: 2, flexShrink: 0 }} />
                        <div>
                          <strong>
                            {activeReq.canExecuteOnApprove
                              ? 'Sensitive action paused — NOT executed yet.'
                              : 'Awaiting authorized human sign-off.'}
                          </strong>{' '}
                          {perms?.canReview
                            ? 'Inspect the original context and proposed result below before approving, requesting changes, or rejecting.'
                            : perms?.blockReason ||
                              'You have read-only visibility on this request.'}
                        </div>
                      </div>
                    )}

                    {activeReq.status === 'changes_requested' && (
                      <div className="sos-doc-banner-warn">
                        <RotateCcw size={16} style={{ marginTop: 2, flexShrink: 0 }} />
                        <div>
                          <strong>Changes requested by reviewer:</strong>{' '}
                          {activeReq.changeRequestNote ||
                            'Reviewer asked for adjustments before approval.'}
                        </div>
                      </div>
                    )}

                    {activeReq.status === 'executed' && (
                      <div className="sos-doc-banner-ok">
                        <CheckCircle2 size={16} style={{ marginTop: 2, flexShrink: 0 }} />
                        <div>
                          <strong>Approved & Executed</strong> —{' '}
                          {activeReq.executionSummary ||
                            'Approved action completed cleanly.'}
                        </div>
                      </div>
                    )}

                    {activeReq.status === 'approved' && (
                      <div className="sos-doc-banner-ok">
                        <CheckCircle2 size={16} style={{ marginTop: 2, flexShrink: 0 }} />
                        <div>
                          <strong>Approved by Human Reviewer</strong>
                          {activeReq.decisionNote ? ` — ${activeReq.decisionNote}` : '.'}
                        </div>
                      </div>
                    )}

                    {activeReq.status === 'rejected' && (
                      <div className="sos-doc-banner-err">
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                          <XCircle size={16} style={{ marginTop: 2, flexShrink: 0 }} />
                          <div>
                            <strong style={{ display: 'block', marginBottom: 2 }}>
                              Rejected — Action Blocked
                            </strong>
                            <span>
                              {activeReq.decisionNote ||
                                'Rejected by human reviewer. The proposed action was permanently blocked and never executed.'}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {activeReq.status === 'execution_failed' && (
                      <div className="sos-doc-banner-err">
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                          <AlertCircle size={16} style={{ marginTop: 2, flexShrink: 0 }} />
                          <div>
                            <strong style={{ display: 'block', marginBottom: 2 }}>
                              Post-Approval Execution Failed
                            </strong>
                            <span>
                              {activeReq.executionSummary ||
                                'Approval was granted, but executing the downstream action failed.'}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Reviewer Assignment Bar */}
                    {perms?.canAssign && (
                      <div className="sos-appr-assign-bar">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <UserCheck size={15} style={{ color: 'var(--p)' }} />
                          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t)' }}>
                            Assigned Reviewer
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                            flex: '1 1 260px',
                            justifyContent: 'flex-end',
                          }}
                        >
                          <select
                            aria-label="Select assigned reviewer"
                            className="sos-select"
                            style={{ maxWidth: 280 }}
                            value={assignReviewerId}
                            onChange={(e) => setAssignReviewerId(e.target.value)}
                          >
                            <option value="">Unassigned (Shared reviewer queue)</option>
                            {reviewers
                              .filter((r) =>
                                activeReq.requiredReviewerRole === 'admin'
                                  ? (r.canReviewHighRisk ??
                                    (r.role === 'owner' || r.role === 'admin'))
                                  : true
                              )
                              .map((r) => (
                                <option key={r.userId} value={r.userId}>
                                  {r.displayLabel}
                                </option>
                              ))}
                          </select>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleAssignReviewer()}
                            loading={assignBusy}
                            disabled={
                              assignReviewerId === (activeReq.assignedReviewerId || '')
                            }
                          >
                            Save Assignment
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Tabs */}
                    <div className="sos-doc-tabs">
                      <Button
                        size="sm"
                        variant={activeTab === 'comparison' ? 'primary' : 'outline'}
                        onClick={() => setActiveTab('comparison')}
                      >
                        <ShieldCheck size={13} />
                        Comparison & Decision
                      </Button>
                      <Button
                        size="sm"
                        variant={activeTab === 'comments' ? 'primary' : 'outline'}
                        onClick={() => setActiveTab('comments')}
                      >
                        <MessageSquare size={13} />
                        Comments ({detail?.comments.length ?? 0})
                      </Button>
                      <Button
                        size="sm"
                        variant={activeTab === 'audit' ? 'primary' : 'outline'}
                        onClick={() => setActiveTab('audit')}
                      >
                        <History size={13} />
                        Audit History ({detail?.auditHistory.length ?? 0})
                      </Button>
                      <Button
                        size="sm"
                        variant={activeTab === 'notifications' ? 'primary' : 'outline'}
                        onClick={() => setActiveTab('notifications')}
                      >
                        <Bell size={13} />
                        Alerts ({summary?.unreadNotificationCount ?? 0})
                      </Button>
                    </div>

                    {/* Tab 1: Comparison, Context & Decision */}
                    {activeTab === 'comparison' && (
                      <div style={{ paddingTop: 14, display: 'grid', gap: 18 }}>
                        {/* Action Summary & AI Explanation */}
                        <div>
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Requested Action & AI Reasoning
                            </span>
                            <span className="sos-tabular" style={{ fontSize: 12, color: 'var(--t2)' }}>
                              Confidence: {activeReq.aiConfidenceScore}% · Uncertainty:{' '}
                              {activeReq.uncertaintyLevel}
                            </span>
                          </div>
                          <div className="sos-appr-surface">
                            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--t)' }}>
                              {activeReq.actionSummary}
                            </div>
                            {activeReq.aiExplanation && (
                              <p
                                className="sub"
                                style={{ margin: '8px 0 0', fontSize: 13, lineHeight: 1.55 }}
                              >
                                {activeReq.aiExplanation}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Side-by-Side Comparison */}
                        <div>
                          <div className="sos-doc-section-label">
                            <span className="sos-doc-section-kicker">
                              Side-by-Side Comparison
                            </span>
                          </div>
                          <div className="sos-appr-compare-grid">
                            <div className="sos-appr-compare-col">
                              <div className="sos-appr-col-head">
                                {activeReq.comparison.originalLabel}
                              </div>
                              <pre className="sos-appr-pre">
                                {activeReq.comparison.originalSummary ||
                                  activeReq.originalPreview}
                              </pre>
                              {activeReq.comparison.originalFacts.length > 0 && (
                                <div style={{ marginTop: 12 }}>
                                  <div
                                    style={{
                                      fontSize: 11.5,
                                      fontWeight: 700,
                                      color: 'var(--t2)',
                                      marginBottom: 6,
                                    }}
                                  >
                                    Extracted Grounded Facts
                                  </div>
                                  <div className="sos-doc-fact-list">
                                    {activeReq.comparison.originalFacts.map((fact, idx) => (
                                      <div key={idx} className="sos-doc-fact-row">
                                        <div className="sos-doc-fact-key">{fact.key}</div>
                                        <div className="sos-doc-fact-value">{fact.value}</div>
                                        {fact.source && (
                                          <div style={{ fontSize: 11.5, color: 'var(--t2)' }}>
                                            Source: {fact.source}
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="sos-appr-compare-col">
                              <div className="sos-appr-col-head">
                                {activeReq.comparison.proposedLabel}
                              </div>
                              <pre className="sos-appr-pre">
                                {activeReq.comparison.proposedSummary ||
                                  activeReq.proposedPreview}
                              </pre>
                              {activeReq.comparison.proposedPayload && (
                                <div style={{ marginTop: 12 }}>
                                  <div
                                    style={{
                                      fontSize: 11.5,
                                      fontWeight: 700,
                                      color: 'var(--t2)',
                                      marginBottom: 6,
                                    }}
                                  >
                                    Structured Proposal Metadata
                                  </div>
                                  <pre className="sos-appr-json">
                                    {JSON.stringify(
                                      activeReq.comparison.proposedPayload,
                                      null,
                                      2
                                    )}
                                  </pre>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Highlighted Differences & Flagged Items */}
                        {activeReq.comparison.differences.length > 0 && (
                          <div>
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Key Differences & Gated Checks (
                                <span className="sos-tabular">
                                  {activeReq.comparison.differences.length}
                                </span>
                                )
                              </span>
                            </div>
                            <div className="sos-doc-table-wrap">
                              <table className="sos-doc-table">
                                <thead>
                                  <tr>
                                    <th>Item / Field</th>
                                    <th>Current / Original</th>
                                    <th>Proposed / Flagged</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {activeReq.comparison.differences.map((diff, idx) => (
                                    <tr key={idx}>
                                      <td style={{ fontWeight: 700 }}>{diff.field}</td>
                                      <td>{diff.originalValue}</td>
                                      <td>
                                        <div>{diff.proposedValue}</div>
                                        {diff.note && (
                                          <div
                                            style={{
                                              fontSize: 11.5,
                                              color: 'var(--t2)',
                                              marginTop: 3,
                                            }}
                                          >
                                            {diff.note}
                                          </div>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {/* Supporting References */}
                        {activeReq.supportingReferences.length > 0 && (
                          <div>
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Supporting References (
                                <span className="sos-tabular">
                                  {activeReq.supportingReferences.length}
                                </span>
                                )
                              </span>
                            </div>
                            <div style={{ display: 'grid', gap: 8 }}>
                              {activeReq.supportingReferences.map((ref) => (
                                <div key={ref.id} className="sos-appr-surface">
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      gap: 8,
                                      flexWrap: 'wrap',
                                    }}
                                  >
                                    <strong style={{ fontSize: 13 }}>{ref.title}</strong>
                                    <span style={{ fontSize: 11.5, color: 'var(--t2)' }}>
                                      {ref.type.replace(/_/g, ' ')}
                                    </span>
                                  </div>
                                  <div
                                    style={{
                                      fontSize: 12.5,
                                      color: 'var(--t2)',
                                      marginTop: 4,
                                      lineHeight: 1.45,
                                    }}
                                  >
                                    {ref.detail}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Resubmission Form (when changes_requested and user can resubmit) */}
                        {perms?.canResubmit && (
                          <div className="sos-appr-decision-box">
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Revise & Resubmit Request
                              </span>
                            </div>
                            <form
                              onSubmit={(e) => void handleResubmit(e)}
                              style={{ display: 'grid', gap: 10 }}
                            >
                              <div className="sos-field">
                                <label className="sos-label" htmlFor="appr-resubmit-summary">
                                  Updated Action Summary
                                </label>
                                <input
                                  id="appr-resubmit-summary"
                                  className="sos-input-raw"
                                  value={resubmitSummary}
                                  onChange={(e) => setResubmitSummary(e.target.value)}
                                />
                              </div>
                              <div className="sos-field">
                                <label className="sos-label" htmlFor="appr-resubmit-preview">
                                  Updated Proposed Action / Payload
                                </label>
                                <textarea
                                  id="appr-resubmit-preview"
                                  className="sos-textarea"
                                  rows={3}
                                  value={resubmitPreview}
                                  onChange={(e) => setResubmitPreview(e.target.value)}
                                />
                              </div>
                              <div className="sos-field">
                                <label className="sos-label" htmlFor="appr-resubmit-note">
                                  Revision Note for Reviewer
                                </label>
                                <textarea
                                  id="appr-resubmit-note"
                                  className="sos-textarea"
                                  rows={2}
                                  value={resubmitNote}
                                  onChange={(e) => setResubmitNote(e.target.value)}
                                  placeholder="Explain what you updated to address the reviewer's feedback..."
                                  required
                                />
                              </div>
                              <div>
                                <Button
                                  type="submit"
                                  size="sm"
                                  loading={resubmitBusy}
                                  disabled={!resubmitNote.trim()}
                                >
                                  <RotateCcw size={13} />
                                  Resubmit for Approval
                                </Button>
                              </div>
                            </form>
                          </div>
                        )}

                        {/* Human Reviewer Decision Controls */}
                        {perms?.canReview ? (
                          <div className="sos-appr-decision-box">
                            <div className="sos-doc-section-label">
                              <span className="sos-doc-section-kicker">
                                Human Reviewer Decision
                              </span>
                              <span style={{ fontSize: 12, color: 'var(--t2)' }}>
                                Acting as {perms.userRole}
                              </span>
                            </div>
                            <div className="sos-field" style={{ marginBottom: 12 }}>
                              <label className="sos-label" htmlFor="appr-decision-note">
                                Decision Note or Change Instructions
                              </label>
                              <textarea
                                id="appr-decision-note"
                                className="sos-textarea"
                                rows={3}
                                value={decisionNote}
                                onChange={(e) => setDecisionNote(e.target.value)}
                                placeholder="Record approval rationale, rejection reason, or required changes (required when requesting changes)..."
                              />
                            </div>
                            <div className="sos-appr-decision-actions">
                              <Button
                                size="sm"
                                onClick={() => void handleDecision('approve')}
                                loading={decisionBusy === 'approve'}
                                disabled={Boolean(decisionBusy)}
                              >
                                <CheckCircle2 size={14} />
                                {activeReq.canExecuteOnApprove
                                  ? 'Approve & Execute'
                                  : 'Approve'}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void handleDecision('request_changes')}
                                loading={decisionBusy === 'request_changes'}
                                disabled={Boolean(decisionBusy)}
                              >
                                <RotateCcw size={14} />
                                Request Changes
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                style={{
                                  color: '#b91c1c',
                                  borderColor: 'rgba(220, 38, 38, 0.28)',
                                }}
                                onClick={() => void handleDecision('reject')}
                                loading={decisionBusy === 'reject'}
                                disabled={Boolean(decisionBusy)}
                              >
                                <XCircle size={14} />
                                Reject & Block
                              </Button>
                            </div>
                          </div>
                        ) : (
                          perms?.blockReason && (
                            <div className="sos-appr-surface" style={{ fontSize: 13, color: 'var(--t2)' }}>
                              <ShieldAlert
                                size={14}
                                style={{
                                  display: 'inline',
                                  verticalAlign: '-2px',
                                  marginRight: 6,
                                  color: 'var(--p)',
                                }}
                              />
                              {perms.blockReason}
                            </div>
                          )
                        )}
                      </div>
                    )}

                    {/* Tab 2: Comments */}
                    {activeTab === 'comments' && (
                      <div style={{ paddingTop: 14, display: 'grid', gap: 14 }}>
                        <form
                          onSubmit={(e) => void handleAddComment(e)}
                          style={{ display: 'grid', gap: 8 }}
                        >
                          <label className="sos-label" htmlFor="appr-comment-input">
                            Add Review Comment
                          </label>
                          <textarea
                            id="appr-comment-input"
                            className="sos-textarea"
                            rows={3}
                            value={commentBody}
                            onChange={(e) => setCommentBody(e.target.value)}
                            placeholder="Share questions, policy context, or verification notes with your team..."
                          />
                          <div>
                            <Button
                              type="submit"
                              size="sm"
                              loading={commentBusy}
                              disabled={!commentBody.trim()}
                            >
                              <Send size={13} />
                              Post Comment
                            </Button>
                          </div>
                        </form>

                        {detail?.comments.length === 0 ? (
                          <div style={{ fontSize: 13, color: 'var(--t2)', padding: '8px 0' }}>
                            No comments posted on this approval request yet.
                          </div>
                        ) : (
                          <div style={{ display: 'grid', gap: 10 }}>
                            {detail?.comments.map((cmt) => (
                              <div key={cmt.id} className="sos-appr-surface">
                                <div
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    gap: 8,
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  <strong style={{ fontSize: 13 }}>{cmt.authorName}</strong>
                                  <span
                                    className="sos-tabular"
                                    style={{ fontSize: 11.5, color: 'var(--t2)' }}
                                  >
                                    {cmt.authorRole} · {cmt.commentType.replace(/_/g, ' ')} ·{' '}
                                    {formatDateTime(cmt.createdAt)}
                                  </span>
                                </div>
                                <div
                                  style={{
                                    marginTop: 6,
                                    fontSize: 13.5,
                                    lineHeight: 1.5,
                                    whiteSpace: 'pre-wrap',
                                  }}
                                >
                                  {cmt.body}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Tab 3: Immutable Audit History */}
                    {activeTab === 'audit' && (
                      <div style={{ paddingTop: 14 }}>
                        <div className="sos-doc-section-label">
                          <span className="sos-doc-section-kicker">
                            Immutable Audit Trail
                          </span>
                          <span style={{ fontSize: 12, color: 'var(--t2)' }}>
                            Append-only record of every assignment, revision, and decision
                          </span>
                        </div>
                        {detail?.auditHistory.length === 0 ? (
                          <div style={{ fontSize: 13, color: 'var(--t2)' }}>
                            No audit entries recorded yet.
                          </div>
                        ) : (
                          <div className="sos-doc-table-wrap">
                            <table className="sos-doc-table">
                              <thead>
                                <tr>
                                  <th>Timestamp</th>
                                  <th>Event</th>
                                  <th>Transition</th>
                                  <th>Actor</th>
                                  <th>Note</th>
                                </tr>
                              </thead>
                              <tbody>
                                {detail?.auditHistory.map((audit) => (
                                  <tr key={audit.id}>
                                    <td className="sos-tabular">
                                      {formatDateTime(audit.createdAt)}
                                    </td>
                                    <td style={{ fontWeight: 700 }}>
                                      {AUDIT_LABELS[audit.eventType]}
                                    </td>
                                    <td>
                                      {audit.fromStatus ? (
                                        <span>
                                          {audit.fromStatus}{' '}
                                          <ArrowRight
                                            size={12}
                                            style={{ display: 'inline', verticalAlign: '-1px' }}
                                          />{' '}
                                          {audit.toStatus}
                                        </span>
                                      ) : (
                                        audit.toStatus
                                      )}
                                    </td>
                                    <td>
                                      {audit.actorEmail || audit.actorId.slice(0, 10)} (
                                      {audit.actorRole})
                                    </td>
                                    <td>{audit.note || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Tab 4: Notifications */}
                    {activeTab === 'notifications' && (
                      <div style={{ paddingTop: 14, display: 'grid', gap: 12 }}>
                        <div className="sos-doc-section-label">
                          <span className="sos-doc-section-kicker">
                            Approval Notifications (
                            <span className="sos-tabular">{notifications.length}</span>)
                          </span>
                          {notifications.some((n) => !n.read) && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleMarkNotificationRead(undefined, true)}
                            >
                              Mark All Read
                            </Button>
                          )}
                        </div>
                        {notifications.length === 0 ? (
                          <div style={{ fontSize: 13, color: 'var(--t2)' }}>
                            No approval alerts for your account yet.
                          </div>
                        ) : (
                          <div style={{ display: 'grid', gap: 8 }}>
                            {notifications.map((n) => (
                              <button
                                key={n.id}
                                type="button"
                                className={`sos-doc-list-item ${!n.read ? 'on' : ''}`}
                                onClick={() => void handleMarkNotificationRead(n, false)}
                              >
                                <div className="sos-doc-item-top">
                                  <span className="sos-doc-item-title">{n.title}</span>
                                  <StatusTag
                                    status={n.read ? 'off' : 'wa'}
                                    label={n.read ? 'Read' : 'Unread'}
                                  />
                                </div>
                                <div className="sos-doc-item-meta">{n.message}</div>
                                <div className="sos-doc-item-meta sos-tabular">
                                  {n.eventType.replace(/_/g, ' ')} ·{' '}
                                  {formatDateTime(n.createdAt)}
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </GlassCard>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Create Approval Request Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => !createBusy && setCreateOpen(false)}
        title="New Human Approval Request"
        subtitle={`Queue an action or policy sign-off inside ${activeBundle.organization.name}.`}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setCreateOpen(false)}
              disabled={createBusy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="sos-appr-create-form"
              loading={createBusy}
              disabled={!newTitle.trim() || !newActionSummary.trim()}
            >
              Submit for Approval
            </Button>
          </>
        }
      >
        <form
          id="sos-appr-create-form"
          onSubmit={(e) => void handleCreateApproval(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          {createError && (
            <div className="sos-doc-banner-err" style={{ marginTop: 0 }}>
              <span>{createError}</span>
            </div>
          )}

          <Input
            label="Title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="e.g., Approve Q4 Vendor MSA Amendment"
            required
          />

          <div className="sos-grid-2">
            <div className="sos-field">
              <label className="sos-label" htmlFor="appr-create-source">
                Source
              </label>
              <select
                id="appr-create-source"
                className="sos-select"
                value={newSourceType}
                onChange={(e) => setNewSourceType(e.target.value as ApprovalSourceType)}
              >
                <option value="manual">Manual Sign-off</option>
                <option value="workflow">Workflow Gate</option>
                <option value="document_intelligence">Document Review</option>
                <option value="specialist_agent">Specialist Agent Gate</option>
              </select>
            </div>

            <div className="sos-field">
              <label className="sos-label" htmlFor="appr-create-risk">
                Risk Level
              </label>
              <select
                id="appr-create-risk"
                className="sos-select"
                value={newRiskLevel}
                onChange={(e) => {
                  const next = e.target.value as ApprovalRiskLevel;
                  setNewRiskLevel(next);
                  if (next === 'critical') setNewRequiredRole('admin');
                }}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical (Admin only)</option>
              </select>
            </div>
          </div>

          <div className="sos-grid-2">
            <div className="sos-field">
              <label className="sos-label" htmlFor="appr-create-role">
                Required Reviewer Role
              </label>
              <select
                id="appr-create-role"
                className="sos-select"
                value={newRequiredRole}
                onChange={(e) =>
                  setNewRequiredRole(e.target.value as 'admin' | 'specialist_or_admin')
                }
              >
                <option value="specialist_or_admin">Specialist or Admin</option>
                <option value="admin">Organization Admin Only</option>
              </select>
            </div>

            <div className="sos-field">
              <label className="sos-label" htmlFor="appr-create-assignee">
                Assign Reviewer (optional)
              </label>
              <select
                id="appr-create-assignee"
                className="sos-select"
                value={newAssigneeId}
                onChange={(e) => setNewAssigneeId(e.target.value)}
              >
                <option value="">Shared reviewer queue</option>
                {reviewers
                  .filter((r) =>
                    newRequiredRole === 'admin'
                      ? (r.canReviewHighRisk ??
                        (r.role === 'owner' || r.role === 'admin'))
                      : true
                  )
                  .map((r) => (
                    <option key={r.userId} value={r.userId}>
                      {r.displayLabel}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="sos-field">
            <label className="sos-label" htmlFor="appr-create-summary">
              Action Summary
            </label>
            <textarea
              id="appr-create-summary"
              className="sos-textarea"
              rows={2}
              value={newActionSummary}
              onChange={(e) => setNewActionSummary(e.target.value)}
              placeholder="Summarize exactly what action requires human sign-off..."
              required
            />
          </div>

          <div className="sos-field">
            <label className="sos-label" htmlFor="appr-create-orig">
              Original Context (optional)
            </label>
            <textarea
              id="appr-create-orig"
              className="sos-textarea"
              rows={2}
              value={newOriginalPreview}
              onChange={(e) => setNewOriginalPreview(e.target.value)}
              placeholder="Original baseline terms, data, or request..."
            />
          </div>

          <div className="sos-field">
            <label className="sos-label" htmlFor="appr-create-prop">
              Proposed Action / Output (optional)
            </label>
            <textarea
              id="appr-create-prop"
              className="sos-textarea"
              rows={2}
              value={newProposedPreview}
              onChange={(e) => setNewProposedPreview(e.target.value)}
              placeholder="Proposed updated terms, external payload, or action output..."
            />
          </div>

          <div className="sos-field">
            <label className="sos-label" htmlFor="appr-create-why">
              Explanation / Notes (optional)
            </label>
            <textarea
              id="appr-create-why"
              className="sos-textarea"
              rows={2}
              value={newAiExplanation}
              onChange={(e) => setNewAiExplanation(e.target.value)}
              placeholder="Explain why human review is required..."
            />
          </div>

          {newRiskLevel === 'critical' && (
            <div className="sos-doc-banner-warn" style={{ marginTop: 0 }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Critical risk requests require an Organization Admin to approve.</span>
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
