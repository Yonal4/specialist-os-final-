import { getEffectiveLimitPlan, getPlanLimits } from '../lib/billing/plans.ts';
import type {
  BillingUsageSummary,
  UsageMetricKey,
  UsageMetricStatus,
  UsageWarningLevel,
} from '../lib/billing/types.ts';
import { QuotaExceededError } from '../lib/errors.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import { agentStore } from './agentStore.ts';
import { analyticsStore } from './analyticsStore.ts';
import { billingStore, getCurrentCalendarBillingPeriod } from './billingStore.ts';
import { documentStore } from './documentStore.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';
import { workflowStore } from './workflowStore.ts';

interface MetricMeta {
  key: UsageMetricKey;
  label: string;
  unit: string;
}

const METRIC_META: MetricMeta[] = [
  { key: 'teamMembers', label: 'Team seats', unit: 'seats' },
  { key: 'aiRequests', label: 'AI & Orchestrator requests', unit: 'requests' },
  { key: 'aiTokens', label: 'AI token consumption', unit: 'tokens' },
  { key: 'agentRuns', label: 'Specialist Agent runs', unit: 'runs' },
  { key: 'workflowRuns', label: 'Workflow executions', unit: 'runs' },
  { key: 'documents', label: 'Document Intelligence analyses', unit: 'documents' },
];

function computeWarningLevel(used: number, limit: number): UsageWarningLevel {
  if (limit <= 0) return used > 0 ? 'exceeded' : 'ok';
  if (used >= limit) return 'exceeded';
  if (used / limit >= 0.8) return 'warning';
  return 'ok';
}

function buildMetricStatus(
  meta: MetricMeta,
  used: number,
  limit: number
): UsageMetricStatus {
  const safeUsed = Math.max(0, Math.round(used));
  const safeLimit = Math.max(0, Math.round(limit));
  const remaining = Math.max(0, safeLimit - safeUsed);
  const percentUsed =
    safeLimit > 0 ? Math.min(100, Math.round((safeUsed / safeLimit) * 100)) : 100;
  const warningLevel = computeWarningLevel(safeUsed, safeLimit);

  return {
    metric: meta.key,
    label: meta.label,
    unit: meta.unit,
    used: safeUsed,
    limit: safeLimit,
    remaining,
    percentUsed,
    warningLevel,
  };
}

function resolvePeriodBounds(
  periodStartIso?: string,
  periodEndIso?: string
): { periodStart: string; periodEnd: string; startMs: number; endMs: number } {
  const fallback = getCurrentCalendarBillingPeriod();
  const startCandidate = Date.parse(periodStartIso || '');
  const endCandidate = Date.parse(periodEndIso || '');
  if (
    Number.isFinite(startCandidate) &&
    Number.isFinite(endCandidate) &&
    endCandidate > startCandidate
  ) {
    return {
      periodStart: new Date(startCandidate).toISOString(),
      periodEnd: new Date(endCandidate).toISOString(),
      startMs: startCandidate,
      endMs: endCandidate,
    };
  }
  return {
    periodStart: fallback.periodStart,
    periodEnd: fallback.periodEnd,
    startMs: Date.parse(fallback.periodStart),
    endMs: Date.parse(fallback.periodEnd),
  };
}

export function getOrganizationBillingUsage(
  organizationId: string
): BillingUsageSummary {
  assertValidTenantId(organizationId, 'organizationId');

  const sub = billingStore.getOrInitializeSubscription(organizationId);
  const effectivePlan = getEffectiveLimitPlan(sub.plan, sub.status);
  const limits = getPlanLimits(effectivePlan);
  const { periodStart, periodEnd, startMs, endMs } = resolvePeriodBounds(
    sub.currentPeriodStart,
    sub.currentPeriodEnd
  );

  // 1. Active team members + pending invitations
  const activeMembers = organizationStore
    .listAllMembershipsInternal(organizationId)
    .filter((m) => m.status === 'active').length;
  const pendingInvites = teamStore.countPendingInvitations(organizationId);
  const teamMembersUsed = activeMembers + pendingInvites;

  // 2. AI requests & total tokens in active billing window
  const usageEvents = analyticsStore.listUsageEvents(organizationId);
  let aiRequestsUsed = 0;
  let aiTokensUsed = 0;
  for (const ev of usageEvents) {
    const ts = Date.parse(ev.createdAt);
    if (!Number.isFinite(ts) || ts < startMs || ts >= endMs) continue;
    aiRequestsUsed += 1;
    aiTokensUsed += Math.max(0, ev.totalTokens || 0);
  }

  // 3. Specialist agent executions in active billing window
  const agentRunsUsed = agentStore
    .listOrgExecutionsForAnalytics(organizationId)
    .filter((ex) => {
      const ts = Date.parse(ex.createdAt);
      return Number.isFinite(ts) && ts >= startMs && ts < endMs;
    }).length;

  // 4. Workflow runs in active billing window
  const workflowRunsUsed = workflowStore
    .listRuns(organizationId)
    .filter((run) => {
      const ts = Date.parse(run.createdAt);
      return Number.isFinite(ts) && ts >= startMs && ts < endMs;
    }).length;

  // 5. Document Intelligence analyses in active billing window
  const documentsUsed = documentStore.countProcessingJobsForPeriod(
    organizationId,
    startMs,
    endMs
  );

  const usedByMetric: Record<UsageMetricKey, number> = {
    teamMembers: teamMembersUsed,
    aiRequests: aiRequestsUsed,
    aiTokens: aiTokensUsed,
    agentRuns: agentRunsUsed,
    workflowRuns: workflowRunsUsed,
    documents: documentsUsed,
  };

  const metrics = METRIC_META.map((meta) =>
    buildMetricStatus(meta, usedByMetric[meta.key], limits[meta.key])
  );

  const warnings: BillingUsageSummary['warnings'] = [];
  for (const item of metrics) {
    if (item.warningLevel === 'exceeded') {
      warnings.push({
        metric: item.metric,
        level: 'exceeded',
        message: `${item.label} limit reached (${item.used.toLocaleString()} / ${item.limit.toLocaleString()} ${item.unit}). Upgrade your plan to continue.`,
      });
    } else if (item.warningLevel === 'warning') {
      warnings.push({
        metric: item.metric,
        level: 'warning',
        message: `${item.label} is at ${item.percentUsed}% of your ${effectivePlan} plan quota (${item.used.toLocaleString()} / ${item.limit.toLocaleString()} ${item.unit}).`,
      });
    }
  }

  return {
    organizationId,
    periodStart,
    periodEnd,
    effectivePlan,
    metrics,
    warnings,
    hasWarnings: warnings.some((w) => w.level === 'warning'),
    hasExceeded: warnings.some((w) => w.level === 'exceeded'),
  };
}

export function assertWithinUsageLimit(
  organizationId: string | undefined | null,
  metric: UsageMetricKey,
  options?: {
    actorUserId?: string;
    activeMembersOnly?: boolean;
  }
): void {
  if (!organizationId || organizationId === 'personal') {
    return;
  }

  const sub = billingStore.getOrInitializeSubscription(organizationId);
  const summary = getOrganizationBillingUsage(organizationId);
  const metricStatus = summary.metrics.find((m) => m.metric === metric);
  if (!metricStatus) return;

  let currentUsed = metricStatus.used;
  if (metric === 'teamMembers' && options?.activeMembersOnly) {
    currentUsed = organizationStore
      .listAllMembershipsInternal(organizationId)
      .filter((m) => m.status === 'active').length;
  }

  if (currentUsed >= metricStatus.limit) {
    billingStore.appendBillingEvent({
      organizationId,
      eventType: 'usage_limit_blocked',
      status: 'warning',
      source: 'quota_enforcement',
      actorUserId: options?.actorUserId || 'system',
      summary: `Blocked ${metricStatus.label.toLowerCase()} action: reached ${currentUsed.toLocaleString()}/${metricStatus.limit.toLocaleString()} ${metricStatus.unit} on ${summary.effectivePlan} plan.`,
      metadata: {
        metric,
        used: currentUsed,
        limit: metricStatus.limit,
        effectivePlan: summary.effectivePlan,
        subscriptionStatus: sub.status,
      },
    });

    throw new QuotaExceededError(
      `${metricStatus.label} limit reached for your ${summary.effectivePlan} plan (${currentUsed.toLocaleString()} / ${metricStatus.limit.toLocaleString()} ${metricStatus.unit}). Upgrade your subscription in Billing to continue.`,
      {
        organizationId,
        metric,
        used: currentUsed,
        limit: metricStatus.limit,
        currentPlan: sub.plan,
        effectivePlan: summary.effectivePlan,
        subscriptionStatus: sub.status,
        upgradeRoute: 'billing',
      }
    );
  }
}
