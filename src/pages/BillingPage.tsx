import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileText,
  History,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  PageHeader,
  ProgressBar,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import { safeExternalHttpUrl } from '../lib/urls';
import type {
  BillingInterval,
  BillingOverviewResponse,
  BillingPlanDefinition,
  OrganizationPlan,
  RouteId,
  SubscriptionStatus,
  TagStatus,
} from '../types';

interface BillingPageProps {
  onNavigate?: (route: RouteId) => void;
}

type BillingLowerTab = 'comparison' | 'invoices' | 'payment_methods' | 'history';

function formatCurrencyUsd(amountUsd: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: amountUsd % 1 === 0 ? 0 : 2,
  }).format(amountUsd);
}

function formatCents(cents: number, currency = 'usd'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: (currency || 'usd').toUpperCase(),
  }).format((cents || 0) / 100);
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function subscriptionStatusTag(status: SubscriptionStatus): {
  tag: TagStatus;
  label: string;
} {
  switch (status) {
    case 'active':
      return { tag: 'ok', label: 'Active' };
    case 'trialing':
      return { tag: 'ok', label: 'Trialing' };
    case 'past_due':
      return { tag: 'wa', label: 'Past due' };
    case 'unpaid':
      return { tag: 'wa', label: 'Unpaid' };
    case 'incomplete':
      return { tag: 'wa', label: 'Incomplete' };
    case 'paused':
      return { tag: 'off', label: 'Paused' };
    case 'canceled':
    default:
      return { tag: 'off', label: 'Canceled' };
  }
}

function invoiceStatusTag(status: string): TagStatus {
  if (status === 'paid') return 'ok';
  if (status === 'open' || status === 'uncollectible') return 'wa';
  return 'off';
}

function billingEventStatusTag(status: string): TagStatus {
  if (status === 'success') return 'ok';
  if (status === 'warning' || status === 'error') return 'wa';
  return 'off';
}

function billingSourceLabel(source: string): string {
  switch (source) {
    case 'stripe_webhook':
      return 'Stripe Webhook';
    case 'stripe_sync':
      return 'Verified Sync';
    case 'quota_enforcement':
      return 'Usage Guard';
    default:
      return 'Billing API';
  }
}

function readBillingQueryParams(): {
  checkout: string | null;
  sessionId: string | null;
  portal: string | null;
} {
  const hash = window.location.hash || '';
  const hashQuery = hash.includes('?') ? hash.split('?')[1] : '';
  const hashParams = new URLSearchParams(hashQuery);
  const searchParams = new URLSearchParams(window.location.search || '');
  return {
    checkout: hashParams.get('checkout') ?? searchParams.get('checkout'),
    sessionId: hashParams.get('session_id') ?? searchParams.get('session_id'),
    portal: hashParams.get('portal') ?? searchParams.get('portal'),
  };
}

function clearBillingQueryParams() {
  if (window.location.search) {
    window.history.replaceState(null, '', `${window.location.pathname}#billing`);
  } else if (window.location.hash.includes('?')) {
    window.history.replaceState(null, '', '#billing');
  }
}

export function BillingPage({ onNavigate }: BillingPageProps) {
  const {
    activeBundle,
    activeOrganizationId,
    hasPermission,
    refreshWorkspaces,
    setCreateModalOpen,
  } = useWorkspace();

  const [overview, setOverview] = useState<BillingOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [deniedMessage, setDeniedMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<{
    type: 'success' | 'info' | 'warning';
    message: string;
  } | null>(null);

  const [selectedInterval, setSelectedInterval] = useState<BillingInterval>('monthly');
  const [lowerTab, setLowerTab] = useState<BillingLowerTab>('comparison');

  const [stripeLaunchModal, setStripeLaunchModal] = useState<{
    kind: 'checkout' | 'portal';
    title: string;
    subtitle: string;
    url: string;
    sessionId?: string;
  } | null>(null);

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const handledReturnKeyRef = useRef<string | null>(null);

  const canViewBilling = hasPermission('billing:view');
  const canManageBilling = hasPermission('billing:manage');

  const loadOverview = useCallback(async () => {
    if (!activeOrganizationId) {
      setOverview(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorBanner(null);
    setDeniedMessage(null);

    try {
      const res = await apiClient.billing.overview(activeOrganizationId);
      setOverview(res);
      setSelectedInterval(res.subscription.billingInterval || 'monthly');
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setDeniedMessage(err.message);
      } else {
        setErrorBanner(
          err instanceof Error ? err.message : 'Unable to load billing overview.'
        );
      }
      setOverview(null);
    } finally {
      setLoading(false);
    }
  }, [activeOrganizationId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Verify Stripe Checkout / Portal return parameters via server-side Stripe API
  useEffect(() => {
    if (!activeOrganizationId) return;
    const { checkout, sessionId, portal } = readBillingQueryParams();
    if (!checkout && !portal) return;

    const dedupeKey = `${activeOrganizationId}:${checkout || ''}:${sessionId || ''}:${portal || ''}`;
    if (handledReturnKeyRef.current === dedupeKey) return;
    handledReturnKeyRef.current = dedupeKey;

    clearBillingQueryParams();

    if (checkout === 'canceled') {
      setNoticeBanner({
        type: 'info',
        message: 'Stripe checkout was canceled. No charges or plan changes were made.',
      });
      return;
    }

    if (checkout === 'success' || portal === 'return') {
      setBusyAction('sync');
      void apiClient.billing
        .sync({
          organizationId: activeOrganizationId,
          checkoutSessionId: sessionId || undefined,
        })
        .then(async (syncRes) => {
          setOverview(syncRes.overview);
          setSelectedInterval(syncRes.overview.subscription.billingInterval);
          setNoticeBanner({
            type: syncRes.verified ? 'success' : 'warning',
            message: syncRes.message,
          });
          await refreshWorkspaces();
        })
        .catch((err) => {
          setErrorBanner(
            err instanceof Error
              ? err.message
              : 'Unable to verify subscription status with Stripe.'
          );
        })
        .finally(() => {
          setBusyAction(null);
        });
    }
  }, [activeOrganizationId, refreshWorkspaces]);

  const handleManualSync = async () => {
    if (!activeOrganizationId || busyAction) return;
    setBusyAction('sync');
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const res = await apiClient.billing.sync({
        organizationId: activeOrganizationId,
        checkoutSessionId: stripeLaunchModal?.sessionId,
      });
      setOverview(res.overview);
      setSelectedInterval(res.overview.subscription.billingInterval);
      setNoticeBanner({
        type: res.verified ? 'success' : 'info',
        message: res.message,
      });
      if (res.verified) {
        setStripeLaunchModal(null);
      }
      await refreshWorkspaces();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to verify billing sync.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPortal = async () => {
    if (!activeOrganizationId || busyAction) return;
    setBusyAction('portal');
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const session = await apiClient.billing.createPortalSession({
        organizationId: activeOrganizationId,
        returnPath: '/#billing?portal=return',
      });
      setStripeLaunchModal({
        kind: 'portal',
        title: 'Stripe Customer Billing Portal',
        subtitle:
          'Manage payment methods, download tax receipts, and review upcoming renewals securely on Stripe.',
        url: session.url,
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to launch Stripe Billing Portal.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handlePlanSelect = async (plan: BillingPlanDefinition) => {
    if (!activeOrganizationId || !overview || busyAction) return;
    setBusyAction(`plan:${plan.id}`);
    setErrorBanner(null);
    setNoticeBanner(null);

    try {
      const current = overview.subscription;
      const isStarterTarget = plan.id === 'starter';
      const hasActiveStripeSub = Boolean(
        current.stripeSubscriptionId &&
          current.status !== 'canceled' &&
          current.status !== 'incomplete'
      );

      if (!isStarterTarget && !hasActiveStripeSub) {
        const checkout = await apiClient.billing.createCheckoutSession({
          organizationId: activeOrganizationId,
          plan: plan.id as Exclude<OrganizationPlan, 'starter'>,
          billingInterval: selectedInterval,
          successPath: '/#billing?checkout=success',
          cancelPath: '/#billing?checkout=canceled',
        });
        setStripeLaunchModal({
          kind: 'checkout',
          title: `Upgrade to ${plan.name} (${selectedInterval})`,
          subtitle:
            'Complete checkout securely on Stripe. Specialist OS activates paid quotas only after verifying your payment with Stripe.',
          url: checkout.url,
          sessionId: checkout.sessionId,
        });
        return;
      }

      const res = await apiClient.billing.changePlan({
        organizationId: activeOrganizationId,
        targetPlan: plan.id,
        billingInterval: selectedInterval,
      });
      setOverview(res.overview);
      if (res.action === 'checkout_required' && res.checkoutUrl) {
        setStripeLaunchModal({
          kind: 'checkout',
          title: `Upgrade to ${plan.name} (${selectedInterval})`,
          subtitle: res.message,
          url: res.checkoutUrl,
          sessionId: res.sessionId,
        });
      } else {
        setNoticeBanner({
          type: 'success',
          message: res.message,
        });
        await refreshWorkspaces();
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to update subscription plan.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId || busyAction) return;
    setBusyAction('cancel');
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const res = await apiClient.billing.cancelSubscription({
        organizationId: activeOrganizationId,
        reason: cancelReason.trim() || undefined,
      });
      setOverview(res.overview);
      setCancelModalOpen(false);
      setCancelReason('');
      setNoticeBanner({
        type: 'info',
        message: `Subscription scheduled to cancel on ${formatDate(res.overview.subscription.currentPeriodEnd)}. Access remains active until then.`,
      });
      await refreshWorkspaces();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to cancel subscription.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleReactivate = async () => {
    if (!activeOrganizationId || busyAction) return;
    setBusyAction('reactivate');
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const res = await apiClient.billing.reactivateSubscription({
        organizationId: activeOrganizationId,
      });
      setOverview(res.overview);
      setNoticeBanner({
        type: 'success',
        message: 'Subscription renewal reactivated.',
      });
      await refreshWorkspaces();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to reactivate subscription.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const currentPlanDef = useMemo(() => {
    if (!overview) return null;
    return (
      overview.plans.find((p) => p.id === overview.subscription.plan) ||
      overview.plans[0] ||
      null
    );
  }, [overview]);

  if (!activeOrganizationId || !activeBundle) {
    return (
      <div>
        <PageHeader
          title="Billing & Subscription"
          subtitle="Manage workspace subscription tiers, Stripe payment methods, invoices, and usage quotas."
        />
        <GlassCard>
          <EmptyState
            icon={<Building2 size={22} />}
            title="No company workspace selected"
            description="Create or select a company workspace to manage its subscription plan, payment methods, and usage limits."
            actionLabel="Create company workspace"
            onAction={() => setCreateModalOpen(true)}
          />
        </GlassCard>
      </div>
    );
  }

  if (loading && !overview) {
    return (
      <div className="sos-bil-root">
        <PageHeader
          title="Billing & Subscription"
          subtitle={`Subscription lifecycle and usage quotas for ${activeBundle.organization.name}.`}
        />
        <SkeletonCard lines={4} />
        <SkeletonCard lines={6} />
      </div>
    );
  }

  if (deniedMessage || !canViewBilling) {
    return (
      <div className="sos-bil-root">
        <PageHeader
          title="Billing & Subscription"
          subtitle={`Subscription management for ${activeBundle.organization.name}.`}
        />
        <GlassCard>
          <EmptyState
            icon={<Lock size={22} />}
            title="Billing access is restricted"
            description={
              deniedMessage ||
              'Your workspace role does not include billing visibility. Contact an organization Owner or Admin.'
            }
            actionLabel={onNavigate ? 'Return to Dashboard' : undefined}
            onAction={onNavigate ? () => onNavigate('dashboard') : undefined}
          />
        </GlassCard>
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="sos-bil-root">
        <PageHeader
          title="Billing & Subscription"
          subtitle={`Subscription management for ${activeBundle.organization.name}.`}
        />
        {errorBanner && <div className="sos-bil-banner err">{errorBanner}</div>}
        <GlassCard>
          <EmptyState
            icon={<AlertTriangle size={22} />}
            title="Unable to load billing overview"
            description="Please verify your connection and try refreshing billing state."
            actionLabel="Retry"
            onAction={() => void loadOverview()}
          />
        </GlassCard>
      </div>
    );
  }

  const { subscription, providerStatus, usage, plans, comparisonRows, paymentMethods, invoices, billingEvents } = overview;
  const statusBadge = subscriptionStatusTag(subscription.status);
  const currentCyclePriceUsd = currentPlanDef
    ? subscription.billingInterval === 'annual'
      ? currentPlanDef.annualPriceUsd
      : currentPlanDef.monthlyPriceUsd
    : 0;
  const hasPaidStripeSub = Boolean(
    subscription.stripeSubscriptionId && subscription.plan !== 'starter'
  );
  const isPaymentDelinquent =
    subscription.status === 'past_due' || subscription.status === 'unpaid';

  return (
    <div className="sos-bil-root">
      <PageHeader
        title="Billing & Subscription"
        subtitle={`Plan management, verified Stripe billing, and real-time quota usage for ${overview.organizationName}.`}
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              size="sm"
              loading={busyAction === 'sync'}
              disabled={Boolean(busyAction)}
              onClick={() => void handleManualSync()}
            >
              <RefreshCw size={14} /> Verify sync
            </Button>
            {canManageBilling && subscription.stripeCustomerId && (
              <Button
                variant="outline"
                size="sm"
                loading={busyAction === 'portal'}
                disabled={Boolean(busyAction) || !providerStatus.configured}
                onClick={() => void handleOpenPortal()}
              >
                <CreditCard size={14} /> Manage in Stripe Portal
              </Button>
            )}
          </div>
        }
      />

      {/* Global Error / Verified Notices */}
      {errorBanner && (
        <div className="sos-bil-banner err" role="alert">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1 }}>{errorBanner}</div>
          <button
            type="button"
            className="btn sm o"
            onClick={() => setErrorBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {noticeBanner && (
        <div
          className={`sos-bil-banner ${
            noticeBanner.type === 'success'
              ? 'ok'
              : noticeBanner.type === 'warning'
                ? 'warn'
                : 'info'
          }`}
          role="status"
        >
          {noticeBanner.type === 'success' ? (
            <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          ) : (
            <Sparkles size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          )}
          <div style={{ flex: 1 }}>{noticeBanner.message}</div>
          <button
            type="button"
            className="btn sm o"
            onClick={() => setNoticeBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Delinquent / Past-Due Recovery Alert */}
      {isPaymentDelinquent && (
        <div className="sos-bil-banner err" role="alert">
          <XCircle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1 }}>
            <strong>
              Payment {subscription.status === 'past_due' ? 'past due' : 'unpaid'} — action required
            </strong>
            <div style={{ marginTop: 3 }}>
              {subscription.latestPaymentError ||
                'Your most recent renewal invoice failed. Update your payment method in Stripe to avoid falling back to Starter limits.'}
              {subscription.pastDueSince
                ? ` (Since ${formatDate(subscription.pastDueSince)})`
                : ''}
            </div>
          </div>
          {canManageBilling && providerStatus.configured && subscription.stripeCustomerId && (
            <Button
              size="sm"
              loading={busyAction === 'portal'}
              onClick={() => void handleOpenPortal()}
            >
              Update payment method
            </Button>
          )}
        </div>
      )}

      {/* Pending Cancellation Alert */}
      {subscription.cancelAtPeriodEnd && subscription.status !== 'canceled' && (
        <div className="sos-bil-banner warn" role="status">
          <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1 }}>
            <strong>Subscription scheduled for cancellation</strong>
            <div style={{ marginTop: 3 }}>
              Your {currentPlanDef?.name || subscription.plan} plan remains active through{' '}
              <strong>{formatDate(subscription.currentPeriodEnd)}</strong>, after which the
              workspace reverts to Starter limits.
            </div>
          </div>
          {canManageBilling && (
            <Button
              size="sm"
              loading={busyAction === 'reactivate'}
              disabled={Boolean(busyAction)}
              onClick={() => void handleReactivate()}
            >
              Reactivate renewal
            </Button>
          )}
        </div>
      )}

      {/* Honest Stripe Configuration State Banner */}
      {!providerStatus.configured && (
        <div className="sos-bil-banner warn" role="status">
          <ShieldCheck size={17} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1 }}>
            <strong>Stripe payment provider is not configured on this server</strong>
            <div style={{ marginTop: 3 }}>
              Paid checkout, billing portal launches, and plan upgrades require a valid{' '}
              <code>STRIPE_SECRET_KEY</code> and configured Stripe Price IDs. Specialist OS
              enforces live Starter quotas without simulating fake payments.
              {providerStatus.missingEnvVars.length > 0 && (
                <span>
                  {' '}
                  Missing env vars: <code>{providerStatus.missingEnvVars.join(', ')}</code>
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Read-only role notice */}
      {!canManageBilling && (
        <div className="sos-bil-banner info" role="status">
          <Lock size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            You have read-only billing visibility. Workspace Owners or Admins are required to
            upgrade plans, manage Stripe payment methods, or cancel subscriptions.
          </div>
        </div>
      )}

      {/* Billing Overview KPI Strip */}
      <div className="sos-bil-kpi-grid">
        <GlassCard>
          <div className="sos-bil-kpi-label">Current tier</div>
          <div
            className="sos-bil-kpi-value"
            style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
          >
            <span>{currentPlanDef?.name || subscription.plan}</span>
            <StatusTag status={statusBadge.tag} label={statusBadge.label} />
          </div>
          <div className="sos-bil-kpi-meta">
            Effective limits: <strong>{subscription.effectiveLimitPlan}</strong>
          </div>
        </GlassCard>

        <GlassCard>
          <div className="sos-bil-kpi-label">Subscription rate</div>
          <div className="sos-bil-kpi-value sos-num">
            {formatCurrencyUsd(currentCyclePriceUsd)}
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--t2)' }}>
              /{subscription.billingInterval === 'annual' ? 'yr' : 'mo'}
            </span>
          </div>
          <div className="sos-bil-kpi-meta">
            {subscription.provider === 'stripe'
              ? `Verified via Stripe (${subscription.billingInterval})`
              : 'Free Starter tier · No card required'}
          </div>
        </GlassCard>

        <GlassCard>
          <div className="sos-bil-kpi-label">Active billing period</div>
          <div className="sos-bil-kpi-value sos-num" style={{ fontSize: 17 }}>
            {formatDate(subscription.currentPeriodStart)} — {formatDate(subscription.currentPeriodEnd)}
          </div>
          <div className="sos-bil-kpi-meta">
            {subscription.lastVerifiedSyncAt
              ? `Synced ${formatDateTime(subscription.lastVerifiedSyncAt)}`
              : 'Usage metered across active period'}
          </div>
        </GlassCard>

        <GlassCard>
          <div className="sos-bil-kpi-label">Quota health</div>
          <div className="sos-bil-kpi-value" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>
              {usage.hasExceeded
                ? 'Limit reached'
                : usage.hasWarnings
                  ? 'Approaching limit'
                  : 'Within limits'}
            </span>
            <StatusTag
              status={usage.hasExceeded || usage.hasWarnings ? 'wa' : 'ok'}
              label={
                usage.hasExceeded
                  ? 'Action needed'
                  : usage.hasWarnings
                    ? `${usage.warnings.length} alert${usage.warnings.length === 1 ? '' : 's'}`
                    : 'Healthy'
              }
            />
          </div>
          <div className="sos-bil-kpi-meta">
            {usage.metrics.length} metered resource quotas
          </div>
        </GlassCard>
      </div>

      {/* Current Subscription & Tokenized Payment Method Summary */}
      <div className="sos-bil-two-col">
        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">Current subscription</h2>
            <StatusTag status={statusBadge.tag} label={statusBadge.label} />
          </div>
          <p className="sub" style={{ marginTop: 4 }}>
            {currentPlanDef?.description}
          </p>

          <div className="sos-bil-detail-list">
            <div className="sos-bil-detail-row">
              <span>Plan &amp; billing cadence</span>
              <strong>
                {currentPlanDef?.name || subscription.plan} · {subscription.billingInterval}
              </strong>
            </div>
            <div className="sos-bil-detail-row">
              <span>Renewal / cycle end</span>
              <strong className="sos-num">{formatDate(subscription.currentPeriodEnd)}</strong>
            </div>
            <div className="sos-bil-detail-row">
              <span>Provider status</span>
              <strong>
                {subscription.provider === 'stripe'
                  ? `Stripe${subscription.stripeSubscriptionId ? ` (${subscription.stripeSubscriptionId.slice(0, 14)}…)` : ''}`
                  : 'Local Starter'}
              </strong>
            </div>
          </div>

          {canManageBilling && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
              {subscription.stripeCustomerId && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={busyAction === 'portal'}
                  disabled={Boolean(busyAction) || !providerStatus.configured}
                  onClick={() => void handleOpenPortal()}
                >
                  <ExternalLink size={14} /> Open Stripe Portal
                </Button>
              )}

              {hasPaidStripeSub && !subscription.cancelAtPeriodEnd && (
                <Button
                  variant="outline"
                  size="sm"
                  style={{
                    borderColor: 'rgba(185, 28, 28, 0.35)',
                    color: '#b91c1c',
                  }}
                  disabled={Boolean(busyAction)}
                  onClick={() => setCancelModalOpen(true)}
                >
                  Cancel subscription
                </Button>
              )}

              {hasPaidStripeSub && subscription.cancelAtPeriodEnd && (
                <Button
                  size="sm"
                  loading={busyAction === 'reactivate'}
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleReactivate()}
                >
                  Reactivate subscription
                </Button>
              )}
            </div>
          )}
        </GlassCard>

        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">Payment method</h2>
            <StatusTag
              status={subscription.defaultPaymentMethod ? 'ok' : 'off'}
              label={subscription.defaultPaymentMethod ? 'Tokenized card' : 'None on file'}
            />
          </div>
          <p className="sub" style={{ marginTop: 4 }}>
            Cardholder credentials are never collected or stored by Specialist OS. Only Stripe-verified
            non-sensitive metadata is displayed.
          </p>

          {subscription.defaultPaymentMethod ? (
            <div className="sos-bil-pm-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div className="sos-bil-pm-icon" aria-hidden="true">
                  <CreditCard size={18} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--t)', textTransform: 'capitalize' }}>
                    {subscription.defaultPaymentMethod.brand} •••• {subscription.defaultPaymentMethod.last4}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                    Expires {String(subscription.defaultPaymentMethod.expMonth).padStart(2, '0')}/
                    {subscription.defaultPaymentMethod.expYear} · {subscription.defaultPaymentMethod.funding || 'card'}
                  </div>
                </div>
              </div>
              {subscription.defaultPaymentMethod.isDefault && (
                <StatusTag status="ok" label="Default" />
              )}
            </div>
          ) : (
            <div className="sos-bil-pm-empty">
              No payment method stored. Add or update a card securely through Stripe Checkout or
              the Stripe Customer Portal when upgrading to a paid tier.
            </div>
          )}

          {canManageBilling && (
            <div style={{ marginTop: 14 }}>
              <Button
                variant="outline"
                size="sm"
                loading={busyAction === 'portal'}
                disabled={
                  Boolean(busyAction) ||
                  !providerStatus.configured ||
                  !subscription.stripeCustomerId
                }
                onClick={() => void handleOpenPortal()}
              >
                <CreditCard size={14} />
                {subscription.stripeCustomerId
                  ? 'Manage payment methods in Stripe'
                  : 'Upgrade to attach a payment method'}
              </Button>
            </div>
          )}
        </GlassCard>
      </div>

      {/* Live Usage Limits & Warnings */}
      <GlassCard>
        <div className="ch" style={{ marginBottom: 12 }}>
          <div>
            <h2 className="sos-h2">Usage limits &amp; active period consumption</h2>
            <p className="sub" style={{ marginTop: 3 }}>
              Enforced server-side from persisted workspace usage across{' '}
              <span className="sos-num">
                {formatDate(usage.periodStart)} — {formatDate(usage.periodEnd)}
              </span>
              .
            </p>
          </div>
          <StatusTag
            status={usage.hasExceeded || usage.hasWarnings ? 'wa' : 'ok'}
            label={`Quota tier: ${usage.effectivePlan}`}
          />
        </div>

        {usage.warnings.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
            {usage.warnings.map((w) => (
              <div
                key={w.metric}
                className={`sos-bil-banner ${w.level === 'exceeded' ? 'err' : 'warn'}`}
                role="status"
              >
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{w.message}</span>
              </div>
            ))}
          </div>
        )}

        <div className="sos-bil-usage-grid">
          {usage.metrics.map((metric) => (
            <div key={metric.metric} className="sos-bil-usage-card">
              <div className="sos-bil-usage-head">
                <span className="sos-bil-usage-label">{metric.label}</span>
                <StatusTag
                  status={
                    metric.warningLevel === 'exceeded' || metric.warningLevel === 'warning'
                      ? 'wa'
                      : 'ok'
                  }
                  label={
                    metric.warningLevel === 'exceeded'
                      ? 'Limit reached'
                      : metric.warningLevel === 'warning'
                        ? `${metric.percentUsed}% used`
                        : `${metric.percentUsed}%`
                  }
                />
              </div>
              <div className="sos-bil-usage-nums sos-num">
                <strong>{metric.used.toLocaleString()}</strong>
                <span>
                  {' '}
                  / {metric.limit.toLocaleString()} {metric.unit}
                </span>
              </div>
              <ProgressBar percent={metric.percentUsed} />
              <div className="sos-bil-usage-rem sos-num">
                {metric.remaining.toLocaleString()} {metric.unit} remaining
              </div>
            </div>
          ))}
        </div>
      </GlassCard>

      {/* Pricing Plans & Upgrade / Downgrade Selector */}
      <GlassCard>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            marginBottom: 16,
          }}
        >
          <div>
            <h2 className="sos-h2">Subscription plans</h2>
            <p className="sub" style={{ marginTop: 3 }}>
              Upgrade via verified Stripe Checkout or schedule a downgrade at the end of your
              current cycle.
            </p>
          </div>

          <div className="sos-wf-seg" role="group" aria-label="Billing interval">
            <button
              type="button"
              className={`sos-wf-seg-btn ${selectedInterval === 'monthly' ? 'on' : ''}`}
              onClick={() => setSelectedInterval('monthly')}
            >
              Monthly billing
            </button>
            <button
              type="button"
              className={`sos-wf-seg-btn ${selectedInterval === 'annual' ? 'on' : ''}`}
              onClick={() => setSelectedInterval('annual')}
            >
              Annual billing (Save 20%)
            </button>
          </div>
        </div>

        <div className="sos-bil-plan-grid">
          {plans.map((plan) => {
            const isCurrentTier = subscription.plan === plan.id;
            const isExactCurrent =
              isCurrentTier &&
              (plan.id === 'starter' ||
                subscription.billingInterval === selectedInterval);

            const displayPrice =
              plan.id === 'starter'
                ? 0
                : selectedInterval === 'annual'
                  ? Math.round(plan.annualPriceUsd / 12)
                  : plan.monthlyPriceUsd;

            const stripePriceReady =
              plan.id === 'starter' ||
              (selectedInterval === 'annual'
                ? plan.stripeAnnualConfigured
                : plan.stripeMonthlyConfigured);

            const isPaidDowngradeToStarter =
              plan.id === 'starter' && subscription.plan !== 'starter';

            const currentTierRank =
              subscription.plan === 'starter'
                ? 0
                : subscription.plan === 'business'
                  ? 1
                  : 2;
            const targetTierRank =
              plan.id === 'starter' ? 0 : plan.id === 'business' ? 1 : 2;

            let actionLabel = 'Select plan';
            if (isExactCurrent) {
              actionLabel = 'Current plan';
            } else if (isCurrentTier && plan.id !== 'starter') {
              actionLabel = `Switch to ${selectedInterval}`;
            } else if (isPaidDowngradeToStarter) {
              actionLabel = subscription.cancelAtPeriodEnd
                ? 'Downgrade scheduled'
                : 'Downgrade to Starter';
            } else if (targetTierRank > currentTierRank) {
              actionLabel = `Upgrade to ${plan.name}`;
            } else {
              actionLabel = `Switch to ${plan.name}`;
            }

            const disabledReason = !canManageBilling
              ? 'Requires billing:manage permission'
              : isExactCurrent
                ? 'Active tier'
                : isPaidDowngradeToStarter && subscription.cancelAtPeriodEnd
                  ? 'Already scheduled'
                  : !isPaidDowngradeToStarter &&
                      plan.id !== 'starter' &&
                      (!providerStatus.configured || !stripePriceReady)
                    ? 'Stripe price not configured'
                    : null;

            return (
              <div
                key={plan.id}
                className={`sos-bil-plan-card ${plan.highlighted ? 'featured' : ''} ${
                  isCurrentTier ? 'current' : ''
                }`}
              >
                <div className="sos-bil-plan-head">
                  <div>
                    <div className="sos-bil-plan-name">{plan.name}</div>
                    <div className="sos-bil-plan-tag">{plan.tagline}</div>
                  </div>
                  {isCurrentTier ? (
                    <StatusTag status="ok" label="Current" />
                  ) : plan.badge ? (
                    <StatusTag status="ok" label={plan.badge} />
                  ) : null}
                </div>

                <div className="sos-bil-price-row sos-num">
                  <span className="sos-bil-price-val">
                    {formatCurrencyUsd(displayPrice)}
                  </span>
                  <span className="sos-bil-price-unit">
                    {plan.id === 'starter'
                      ? 'forever'
                      : selectedInterval === 'annual'
                        ? `/mo billed ${formatCurrencyUsd(plan.annualPriceUsd)}/yr`
                        : '/month'}
                  </span>
                </div>

                <p className="sos-bil-plan-desc">{plan.description}</p>

                <ul className="sos-bil-feature-list">
                  {plan.features.map((feat) => (
                    <li key={feat}>
                      <Check size={14} style={{ color: 'var(--p)', flexShrink: 0, marginTop: 2 }} />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <div style={{ marginTop: 'auto', paddingTop: 12 }}>
                  <Button
                    variant={plan.highlighted && !isExactCurrent ? 'primary' : 'outline'}
                    style={{ width: '100%' }}
                    loading={busyAction === `plan:${plan.id}`}
                    disabled={Boolean(busyAction) || Boolean(disabledReason)}
                    onClick={() => void handlePlanSelect(plan)}
                  >
                    {disabledReason === 'Stripe price not configured' ? (
                      'Stripe price not configured'
                    ) : (
                      <>
                        <span>{actionLabel}</span>
                        {!disabledReason && plan.id !== 'starter' && (
                          <ArrowUpRight size={14} />
                        )}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </GlassCard>

      {/* Lower Section: Plan Comparison, Invoices, Payment Methods, Billing History */}
      <GlassCard>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            marginBottom: 16,
          }}
        >
          <div className="sos-wf-seg" role="tablist" aria-label="Billing details">
            {(
              [
                { id: 'comparison', label: 'Plan comparison' },
                { id: 'invoices', label: `Invoices (${invoices.length})` },
                {
                  id: 'payment_methods',
                  label: `Payment methods (${paymentMethods.length})`,
                },
                { id: 'history', label: `Billing history (${billingEvents.length})` },
              ] as Array<{ id: BillingLowerTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={lowerTab === t.id}
                className={`sos-wf-seg-btn ${lowerTab === t.id ? 'on' : ''}`}
                onClick={() => setLowerTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {lowerTab === 'comparison' && (
          <div className="sos-ana-table-wrap">
            <table className="sos-ana-table">
              <thead>
                <tr>
                  <th>Capability / Quota</th>
                  <th>Category</th>
                  <th className={subscription.plan === 'starter' ? 'sos-bil-col-cur' : ''}>
                    Starter ($0)
                  </th>
                  <th className={subscription.plan === 'business' ? 'sos-bil-col-cur' : ''}>
                    Business ($49/mo)
                  </th>
                  <th className={subscription.plan === 'enterprise' ? 'sos-bil-col-cur' : ''}>
                    Enterprise ($199/mo)
                  </th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.label}</strong>
                    </td>
                    <td style={{ color: 'var(--t2)' }}>{row.category}</td>
                    <td
                      className={`sos-num ${
                        subscription.plan === 'starter' ? 'sos-bil-col-cur' : ''
                      }`}
                    >
                      {row.starter}
                    </td>
                    <td
                      className={`sos-num ${
                        subscription.plan === 'business' ? 'sos-bil-col-cur' : ''
                      }`}
                    >
                      {row.business}
                    </td>
                    <td
                      className={`sos-num ${
                        subscription.plan === 'enterprise' ? 'sos-bil-col-cur' : ''
                      }`}
                    >
                      {row.enterprise}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {lowerTab === 'invoices' && (
          <>
            {invoices.length === 0 ? (
              <EmptyState
                icon={<FileText size={20} />}
                title="No invoices recorded yet"
                description="Verified Stripe invoices will appear automatically once your workspace subscribes to Business or Enterprise."
              />
            ) : (
              <div className="sos-ana-table-wrap">
                <table className="sos-ana-table">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Status</th>
                      <th>Billing period</th>
                      <th className="num">Amount due</th>
                      <th className="num">Amount paid</th>
                      <th>Issued</th>
                      <th>Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td>
                          <strong>{inv.number || inv.stripeInvoiceId}</strong>
                          <div style={{ fontSize: 11.5, color: 'var(--t2)' }}>
                            {inv.billingReason.replace(/_/g, ' ')}
                          </div>
                        </td>
                        <td>
                          <StatusTag status={invoiceStatusTag(inv.status)} label={inv.status} />
                        </td>
                        <td className="sos-num">
                          {inv.periodStart
                            ? `${formatDate(inv.periodStart)} — ${formatDate(inv.periodEnd)}`
                            : '—'}
                        </td>
                        <td className="num">{formatCents(inv.amountDueCents, inv.currency)}</td>
                        <td className="num">{formatCents(inv.amountPaidCents, inv.currency)}</td>
                        <td className="sos-num">{formatDate(inv.createdAt)}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {(() => {
                              const hostedUrl = safeExternalHttpUrl(inv.hostedInvoiceUrl);
                              const pdfUrl = safeExternalHttpUrl(inv.invoicePdfUrl);
                              return (
                                <>
                                  {hostedUrl && (
                                    <a
                                      href={hostedUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="btn sm o"
                                    >
                                      View <ExternalLink size={12} />
                                    </a>
                                  )}
                                  {pdfUrl && (
                                    <a
                                      href={pdfUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="btn sm o"
                                    >
                                      PDF
                                    </a>
                                  )}
                                  {!hostedUrl && !pdfUrl && (
                                    <span style={{ fontSize: 12, color: 'var(--t2)' }}>—</span>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {lowerTab === 'payment_methods' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="sos-bil-banner info">
              <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                Specialist OS uses tokenized Stripe payment method references only. Raw card
                numbers, expiration inputs, and CVC security codes are never processed or saved by
                this application.
              </div>
            </div>

            {paymentMethods.length === 0 ? (
              <EmptyState
                icon={<CreditCard size={20} />}
                title="No tokenized payment methods saved"
                description="Payment methods added during Stripe Checkout or in the Stripe Billing Portal appear here automatically after webhook verification."
                actionLabel={
                  canManageBilling &&
                  providerStatus.configured &&
                  subscription.stripeCustomerId
                    ? 'Open Stripe Billing Portal'
                    : undefined
                }
                onAction={
                  canManageBilling &&
                  providerStatus.configured &&
                  subscription.stripeCustomerId
                    ? () => void handleOpenPortal()
                    : undefined
                }
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {paymentMethods.map((pm) => (
                  <div key={pm.id} className="sos-bil-pm-card">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div className="sos-bil-pm-icon" aria-hidden="true">
                        <CreditCard size={18} />
                      </div>
                      <div>
                        <div
                          style={{
                            fontWeight: 700,
                            fontSize: 14,
                            color: 'var(--t)',
                            textTransform: 'capitalize',
                          }}
                        >
                          {pm.brand} •••• {pm.last4}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                          Expires {String(pm.expMonth).padStart(2, '0')}/{pm.expYear} ·{' '}
                          {pm.funding || 'card'}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {pm.isDefault && <StatusTag status="ok" label="Default" />}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {lowerTab === 'history' && (
          <>
            {billingEvents.length === 0 ? (
              <EmptyState
                icon={<History size={20} />}
                title="No billing events recorded yet"
                description="Checkout launches, verified webhook arrivals, quota blocks, and plan changes are logged here for this organization."
              />
            ) : (
              <div className="sos-act-feed">
                {billingEvents.map((ev) => (
                  <div key={ev.id} className="sos-act-item">
                    <div className="sos-act-item-top">
                      <div className="sos-act-item-title">
                        <StatusTag
                          status={billingEventStatusTag(ev.status)}
                          label={ev.status}
                        />
                        <span>{ev.summary}</span>
                      </div>
                      <span className="sos-act-meta">{formatDateTime(ev.createdAt)}</span>
                    </div>
                    <div className="sos-act-meta">
                      <span>{billingSourceLabel(ev.source)}</span>
                      <span>·</span>
                      <span>{ev.eventType}</span>
                      {ev.actorEmail && (
                        <>
                          <span>·</span>
                          <span>{ev.actorEmail}</span>
                        </>
                      )}
                      {ev.stripeEventId && (
                        <>
                          <span>·</span>
                          <code>{ev.stripeEventId}</code>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </GlassCard>

      {/* Stripe Checkout / Billing Portal Launch Modal (no window.open) */}
      <Modal
        isOpen={Boolean(stripeLaunchModal)}
        onClose={() => setStripeLaunchModal(null)}
        title={stripeLaunchModal?.title || 'Continue to Stripe'}
        subtitle={stripeLaunchModal?.subtitle}
        maxWidth={500}
        footer={
          <>
            <Button variant="outline" onClick={() => setStripeLaunchModal(null)}>
              Close
            </Button>
            <Button
              variant="outline"
              loading={busyAction === 'sync'}
              onClick={() => void handleManualSync()}
            >
              <RefreshCw size={14} /> Verify billing sync
            </Button>
            {(() => {
              const safeLaunchUrl = stripeLaunchModal
                ? safeExternalHttpUrl(stripeLaunchModal.url)
                : null;
              return safeLaunchUrl ? (
                <a
                  href={safeLaunchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn"
                >
                  <span>
                    {stripeLaunchModal?.kind === 'checkout'
                      ? 'Continue to Stripe Checkout'
                      : 'Open Stripe Billing Portal'}
                  </span>
                  <ExternalLink size={14} />
                </a>
              ) : null;
            })()}
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="sos-bil-banner info">
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              Your Stripe session has been generated securely on the server. Click the Stripe
              button below to complete the flow in a new tab, then return here and click{' '}
              <strong>Verify billing sync</strong> if the page has not already refreshed.
            </div>
          </div>
          {stripeLaunchModal?.sessionId && (
            <div style={{ fontSize: 12, color: 'var(--t2)' }}>
              Checkout Session ID: <code>{stripeLaunchModal.sessionId}</code>
            </div>
          )}
        </div>
      </Modal>

      {/* Inline Subscription Cancellation Modal (no window.confirm) */}
      <Modal
        isOpen={cancelModalOpen}
        onClose={() => {
          if (!busyAction) setCancelModalOpen(false);
        }}
        title="Cancel paid subscription"
        subtitle={`Your ${currentPlanDef?.name || subscription.plan} plan will remain active until ${formatDate(subscription.currentPeriodEnd)}, then revert to Starter quotas.`}
        maxWidth={480}
        footer={
          <>
            <Button
              variant="outline"
              disabled={busyAction === 'cancel'}
              onClick={() => setCancelModalOpen(false)}
            >
              Keep subscription
            </Button>
            <Button
              variant="outline"
              type="submit"
              form="sos-cancel-subscription-form"
              style={{
                borderColor: 'rgba(185, 28, 28, 0.4)',
                background: 'rgba(254, 226, 226, 0.72)',
                color: '#991b1b',
              }}
              loading={busyAction === 'cancel'}
            >
              Confirm cancellation
            </Button>
          </>
        }
      >
        <form
          id="sos-cancel-subscription-form"
          onSubmit={handleConfirmCancel}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div className="sos-bil-banner warn">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              You can reactivate renewal anytime before{' '}
              <strong>{formatDate(subscription.currentPeriodEnd)}</strong>.
            </div>
          </div>
          <Input
            label="Reason for canceling (optional)"
            placeholder="e.g. Seasonal team scaling, switching plans..."
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            disabled={busyAction === 'cancel'}
          />
        </form>
      </Modal>
    </div>
  );
}
