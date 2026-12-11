import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type {
  OrchestrationStepRecord,
  OrchestrationStepStatus,
  OrchestrationTaskBundle,
  OrchestrationTaskRecord,
  OrganizationRole,
} from '../../types';
import { Button } from '../ui';

interface OrchestratorTaskPanelProps {
  bundle: OrchestrationTaskBundle;
  userRole: OrganizationRole;
  isOrganizationScope: boolean;
  onRetryTask: (taskId: string) => Promise<void>;
  onDecideEscalation: (
    taskId: string,
    decision: 'approve' | 'decline',
    note?: string
  ) => Promise<void>;
  onDismiss?: (taskId: string) => void;
  busy?: boolean;
}

const FRIENDLY_STEP_LABELS: Record<string, string> = {
  'workspace:read_context': 'Checking workspace context',
  'attachments:inspect_input': 'Reviewing attached files',
  'knowledge:search': 'Searching company knowledge',
  'documents:search': 'Checking analyzed documents',
  'integration:google-drive:list_files': 'Checking Google Drive files',
  'integration:gmail:list_messages': 'Checking Gmail messages',
  'integration:gmail:send_email': 'Preparing email for approval',
  'integration:slack:list_channels': 'Checking Slack channels',
  'integration:slack:post_message': 'Preparing Slack update for approval',
  'integration:shopify:get_shop': 'Checking Shopify store details',
  'integration:shopify:list_orders': 'Checking Shopify orders',
  'integration:dhl:track_shipment': 'Checking shipment tracking',
};

function getFriendlyStepTitle(step: OrchestrationStepRecord): string {
  if (FRIENDLY_STEP_LABELS[step.toolId]) {
    return step.title?.trim() || FRIENDLY_STEP_LABELS[step.toolId]!;
  }
  return step.title?.trim() || 'Analyzing your request';
}

function getLiveStatusHeadline(
  task: OrchestrationTaskRecord,
  steps: OrchestrationStepRecord[]
): string {
  if (task.status === 'queued' || task.status === 'planning') {
    return 'Reviewing your request and planning the next steps…';
  }
  const activeStep = steps.find((s) => s.status === 'running');
  if (activeStep) {
    return `${getFriendlyStepTitle(activeStep)}…`;
  }
  if (task.totalSteps > 0 && task.completedSteps >= task.totalSteps) {
    return 'Combining findings into one clear answer…';
  }
  return 'Working on your request…';
}

function renderStepIcon(status: OrchestrationStepStatus) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 size={14} style={{ color: '#15803d', flexShrink: 0 }} />;
    case 'running':
      return <Activity size={14} style={{ color: 'var(--p)', flexShrink: 0 }} />;
    case 'awaiting_approval':
      return <ShieldAlert size={14} style={{ color: '#b45309', flexShrink: 0 }} />;
    case 'failed':
      return <XCircle size={14} style={{ color: '#dc2626', flexShrink: 0 }} />;
    case 'skipped':
    case 'pending':
    default:
      return <Clock size={14} style={{ color: 'var(--t2)', flexShrink: 0 }} />;
  }
}

export function OrchestratorTaskPanel({
  bundle,
  userRole,
  isOrganizationScope,
  onRetryTask,
  onDecideEscalation,
  onDismiss,
  busy = false,
}: OrchestratorTaskPanelProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState<'approve' | 'decline' | null>(
    null
  );
  const [retrying, setRetrying] = useState(false);

  const { task, steps } = bundle;
  const canReviewEscalation =
    !isOrganizationScope ||
    userRole === 'owner' ||
    userRole === 'admin' ||
    userRole === 'manager' ||
    userRole === 'reviewer' ||
    userRole === 'specialist';

  const isInFlight =
    task.status === 'queued' || task.status === 'planning' || task.status === 'executing';
  const isPendingApproval =
    task.escalationStatus === 'pending' &&
    (task.requiresHumanEscalation ||
      task.status === 'awaiting_approval' ||
      task.status === 'escalated');
  const isReviewedOutcome =
    task.escalationStatus === 'approved' || task.escalationStatus === 'declined';
  const isFailed = task.status === 'failed' && task.escalationStatus !== 'declined';

  const progressPct =
    task.totalSteps > 0
      ? Math.round((task.completedSteps / task.totalSteps) * 100)
      : isInFlight
        ? 25
        : 100;

  const handleDecision = async (decision: 'approve' | 'decline') => {
    if (submittingDecision || busy) return;
    setSubmittingDecision(decision);
    try {
      await onDecideEscalation(task.id, decision, decisionNote.trim() || undefined);
      setDecisionNote('');
    } finally {
      setSubmittingDecision(null);
    }
  };

  const handleRetry = async () => {
    if (retrying || busy) return;
    setRetrying(true);
    try {
      await onRetryTask(task.id);
    } finally {
      setRetrying(false);
    }
  };

  if (isInFlight) {
    return (
      <section
        className="glass sos-orch-panel sos-orch-panel-compact"
        aria-label="Assistant progress"
      >
        <div className="sos-orch-head">
          <div className="sos-orch-head-main">
            <div className="sos-orch-icon" aria-hidden="true">
              <Sparkles size={15} />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="sos-orch-title-row">
                <strong className="sos-orch-title">
                  {getLiveStatusHeadline(task, steps)}
                </strong>
              </div>
              {task.totalSteps > 0 && (
                <div className="sos-orch-progress-wrap">
                  <div className="bar" style={{ flex: 1, height: 5 }}>
                    <i style={{ width: `${Math.min(100, Math.max(12, progressPct))}%` }} />
                  </div>
                  <span className="sos-orch-progress-label">
                    {task.completedSteps} of {task.totalSteps} steps
                  </span>
                </div>
              )}
            </div>
          </div>

          {steps.length > 0 && (
            <button
              type="button"
              className="sos-mini-action"
              onClick={() => setDetailsOpen((prev) => !prev)}
              aria-expanded={detailsOpen}
            >
              {detailsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              <span>{detailsOpen ? 'Hide steps' : 'View steps'}</span>
            </button>
          )}
        </div>

        {detailsOpen && steps.length > 0 && (
          <div className="sos-orch-body">
            <div className="sos-orch-steps">
              {steps.map((step) => (
                <div key={step.id} className="sos-orch-step-row">
                  <div className="sos-orch-step-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      {renderStepIcon(step.status)}
                      <span className="sos-orch-step-title">
                        {getFriendlyStepTitle(step)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    );
  }

  if (isPendingApproval) {
    return (
      <section
        className="glass sos-orch-panel"
        aria-label="Approval required"
      >
        <div className="sos-orch-escalation-box" role="region" aria-label="Human approval review">
          <div className="sos-orch-escalation-head">
            <ShieldAlert size={16} style={{ color: '#b45309', flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1 }}>
              <strong>Approval needed before continuing</strong>
              <p style={{ margin: '3px 0 0', fontSize: 12.5, color: '#78350f' }}>
                {task.escalationReason ||
                  'This action requires your authorization before it can be completed.'}
              </p>
            </div>
          </div>

          {canReviewEscalation ? (
            <div className="sos-orch-escalation-actions">
              <input
                type="text"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="Optional note…"
                aria-label="Approval note"
                maxLength={500}
                className="sos-orch-note-input"
              />
              <Button
                size="sm"
                onClick={() => void handleDecision('approve')}
                loading={submittingDecision === 'approve'}
                disabled={Boolean(submittingDecision) || busy}
              >
                <ShieldCheck size={14} />
                <span>Approve</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void handleDecision('decline')}
                loading={submittingDecision === 'decline'}
                disabled={Boolean(submittingDecision) || busy}
              >
                <span>Decline</span>
              </Button>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: '#92400e', fontWeight: 600 }}>
              An organization Admin or Reviewer must approve this action before it can proceed.
            </div>
          )}
        </div>
      </section>
    );
  }

  if (isFailed) {
    return (
      <section
        className="glass sos-orch-panel sos-orch-panel-compact"
        aria-label="Task attention needed"
      >
        <div className="sos-orch-head" style={{ alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
            <AlertCircle size={16} style={{ color: '#dc2626', flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: '#991b1b' }}>
              {task.errorMessage || 'Unable to finish this task completely. You can try again.'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {task.retryCount < task.maxRetries && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void handleRetry()}
                loading={retrying}
                disabled={busy}
              >
                <RotateCcw size={13} />
                <span>Try again</span>
              </Button>
            )}
            {onDismiss && (
              <button
                type="button"
                className="sos-mini-icon-btn"
                onClick={() => onDismiss(task.id)}
                aria-label="Dismiss notice"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (isReviewedOutcome) {
    return (
      <section
        className="glass sos-orch-panel sos-orch-panel-compact"
        aria-label="Approval decision recorded"
      >
        <div className="sos-orch-head" style={{ alignItems: 'center' }}>
          <div className="sos-orch-decision-pill" style={{ flex: 1, border: 0, background: 'transparent', padding: 0 }}>
            Action{' '}
            <strong>
              {task.escalationStatus === 'approved' ? 'Approved' : 'Declined'}
            </strong>
            {task.decisionNote ? ` · "${task.decisionNote}"` : ''}
          </div>
          {onDismiss && (
            <button
              type="button"
              className="sos-mini-icon-btn"
              onClick={() => onDismiss(task.id)}
              aria-label="Dismiss confirmation"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </section>
    );
  }

  return null;
}
