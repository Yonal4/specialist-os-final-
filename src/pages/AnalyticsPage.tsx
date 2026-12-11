import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  CheckCircle2,
  Download,
  FileText,
  GitBranch,
  Lock,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  Button,
  Dropdown,
  EmptyState,
  GlassCard,
  PageHeader,
  ProgressBar,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import type {
  AnalyticsDatePreset,
  AnalyticsExportFormat,
  AnalyticsExportScope,
  AnalyticsOverviewResponse,
  DailyUsageBucket,
  RouteId,
  UsageEventsResponse,
  UsageModule,
} from '../types';

interface AnalyticsPageProps {
  onNavigate?: (route: RouteId) => void;
}

type ChartMetricKey = 'aiRequests' | 'aiTokens' | 'operations';

function formatNumber(n: number): string {
  return Math.round(n).toLocaleString();
}

function formatUsd(n: number): string {
  if (!n || n <= 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDurationMinutes(minutes: number): string {
  if (!minutes || minutes <= 0) return '0m';
  if (minutes < 60) return `${minutes.toFixed(1)}m`;
  const hrs = minutes / 60;
  return `${hrs.toFixed(1)}h`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function UsageTrendSvgChart({
  buckets,
  metric,
}: {
  buckets: DailyUsageBucket[];
  metric: ChartMetricKey;
}) {
  const values = useMemo(
    () =>
      buckets.map((b) => {
        if (metric === 'aiTokens') return b.aiTokens;
        if (metric === 'operations') {
          return (
            b.orchestratorTasks +
            b.agentExecutions +
            b.workflowRuns +
            b.documentsProcessed +
            b.approvalsCreated
          );
        }
        return b.aiRequests;
      }),
    [buckets, metric]
  );

  const hasData = values.some((v) => v > 0);
  if (buckets.length === 0 || !hasData) {
    return (
      <div
        style={{
          padding: '28px 16px',
          textAlign: 'center',
          color: 'var(--t2)',
          fontSize: 13,
        }}
      >
        No recorded usage events in this date window yet. Real metrics appear automatically as your team runs AI Workspace, Agents, Workflows, and Document Intelligence.
      </div>
    );
  }

  const maxVal = Math.max(1, ...values);
  const svgWidth = 760;
  const svgHeight = 200;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 28;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const barSlot = plotW / buckets.length;
  const barW = Math.max(4, Math.min(26, barSlot * 0.62));
  const labelStride = Math.max(1, Math.ceil(buckets.length / 8));

  const yTicks = [0, 0.5, 1];

  return (
    <div className="sos-ana-chart-wrap">
      <svg
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        style={{ width: '100%', minWidth: 520, height: 210, display: 'block' }}
        role="img"
        aria-label={`Daily ${metric} chart across ${buckets.length} days`}
      >
        <defs>
          <linearGradient id="sosBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7047F5" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#438BFF" stopOpacity="0.72" />
          </linearGradient>
        </defs>

        {yTicks.map((ratio) => {
          const y = padTop + plotH * (1 - ratio);
          const tickVal = Math.round(maxVal * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padLeft}
                y1={y}
                x2={svgWidth - padRight}
                y2={y}
                stroke="rgba(119, 122, 150, 0.16)"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10.5"
                fill="#777A96"
              >
                {tickVal >= 1000 ? `${(tickVal / 1000).toFixed(1)}k` : tickVal}
              </text>
            </g>
          );
        })}

        {buckets.map((bucket, idx) => {
          const val = values[idx] || 0;
          const h = val > 0 ? Math.max(3, (val / maxVal) * plotH) : 0;
          const x = padLeft + idx * barSlot + (barSlot - barW) / 2;
          const y = padTop + plotH - h;
          const showLabel = idx % labelStride === 0 || idx === buckets.length - 1;

          return (
            <g key={bucket.date}>
              {h > 0 ? (
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx={Math.min(5, barW / 2)}
                  fill="url(#sosBarGrad)"
                >
                  <title>{`${bucket.label} (${bucket.date}): ${formatNumber(val)}`}</title>
                </rect>
              ) : (
                <rect
                  x={x}
                  y={padTop + plotH - 2}
                  width={barW}
                  height={2}
                  rx={1}
                  fill="rgba(119, 122, 150, 0.16)"
                >
                  <title>{`${bucket.label} (${bucket.date}): 0`}</title>
                </rect>
              )}
              {showLabel && (
                <text
                  x={padLeft + idx * barSlot + barSlot / 2}
                  y={svgHeight - 8}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="#777A96"
                >
                  {bucket.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function AnalyticsPage({ onNavigate }: AnalyticsPageProps) {
  const { activeBundle, activeOrganizationId, hasPermission, setCreateModalOpen } =
    useWorkspace();

  const [preset, setPreset] = useState<AnalyticsDatePreset>('30d');
  const [customStartInput, setCustomStartInput] = useState(() => {
    const d = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [customEndInput, setCustomEndInput] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [appliedCustom, setAppliedCustom] = useState<{
    startDate: string;
    endDate: string;
  } | null>(null);

  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState<string | null>(null);

  const [chartMetric, setChartMetric] = useState<ChartMetricKey>('aiRequests');

  // Usage log explorer state
  const [usageFeed, setUsageFeed] = useState<UsageEventsResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageModule, setUsageModule] = useState<UsageModule | 'all'>('all');
  const [usageStatus, setUsageStatus] = useState<'all' | 'success' | 'error' | 'timeout'>(
    'all'
  );
  const [usageSearch, setUsageSearch] = useState('');
  const [usagePage, setUsagePage] = useState(1);

  // Export state
  const [exportScope, setExportScope] = useState<AnalyticsExportScope>('summary');
  const [exportingFormat, setExportingFormat] = useState<AnalyticsExportFormat | null>(
    null
  );
  const [exportError, setExportError] = useState<string | null>(null);

  const canViewAnalytics = hasPermission('analytics:view');
  const canViewAudit = Boolean(overview?.canViewAudit ?? hasPermission('audit:view'));

  const effectiveDates = useMemo(() => {
    if (preset === 'custom') {
      return {
        startDate: appliedCustom?.startDate || customStartInput,
        endDate: appliedCustom?.endDate || customEndInput,
      };
    }
    return { startDate: undefined, endDate: undefined };
  }, [appliedCustom, customEndInput, customStartInput, preset]);

  const loadOverview = useCallback(async () => {
    if (!activeOrganizationId) {
      setOverview(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setAccessDenied(null);
    try {
      const data = await apiClient.analytics.overview({
        organizationId: activeOrganizationId,
        preset,
        startDate: effectiveDates.startDate,
        endDate: effectiveDates.endDate,
      });
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setAccessDenied(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load analytics.');
      }
    } finally {
      setLoading(false);
    }
  }, [activeOrganizationId, effectiveDates.endDate, effectiveDates.startDate, preset]);

  const loadUsageEvents = useCallback(async () => {
    if (!activeOrganizationId) {
      setUsageFeed(null);
      return;
    }
    setUsageLoading(true);
    try {
      const res = await apiClient.analytics.usage({
        organizationId: activeOrganizationId,
        preset,
        startDate: effectiveDates.startDate,
        endDate: effectiveDates.endDate,
        module: usageModule,
        status: usageStatus,
        q: usageSearch.trim() || undefined,
        page: usagePage,
        limit: 12,
      });
      setUsageFeed(res);
    } catch {
      setUsageFeed(null);
    } finally {
      setUsageLoading(false);
    }
  }, [
    activeOrganizationId,
    effectiveDates.endDate,
    effectiveDates.startDate,
    preset,
    usageModule,
    usagePage,
    usageSearch,
    usageStatus,
  ]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!accessDenied && activeOrganizationId) {
      void loadUsageEvents();
    }
  }, [accessDenied, activeOrganizationId, loadUsageEvents]);

  const handleSelectPreset = (next: AnalyticsDatePreset) => {
    setPreset(next);
    setUsagePage(1);
    if (next === 'custom' && !appliedCustom) {
      setAppliedCustom({
        startDate: customStartInput,
        endDate: customEndInput,
      });
    }
  };

  const handleApplyCustomDates = (e: React.FormEvent) => {
    e.preventDefault();
    setPreset('custom');
    setAppliedCustom({
      startDate: customStartInput,
      endDate: customEndInput,
    });
    setUsagePage(1);
  };

  const handleExport = async (format: AnalyticsExportFormat) => {
    if (!activeOrganizationId) return;
    setExportingFormat(format);
    setExportError(null);
    try {
      await apiClient.analytics.exportReport({
        organizationId: activeOrganizationId,
        format,
        scope: exportScope,
        preset,
        startDate: effectiveDates.startDate,
        endDate: effectiveDates.endDate,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to export analytics report.'
      );
    } finally {
      setExportingFormat(null);
    }
  };

  if (!activeOrganizationId || !activeBundle) {
    return (
      <div>
        <PageHeader
          title="Analytics"
          subtitle="Organization AI usage, automation efficiency, documents, and approval governance."
        />
        <EmptyState
          icon={<BarChart3 size={20} />}
          title="Select or create a company workspace"
          description="Analytics and usage telemetry are isolated per organization workspace."
          actionLabel="Create Company Workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  if (accessDenied || (!loading && !canViewAnalytics && !overview)) {
    return (
      <div>
        <PageHeader
          title="Analytics"
          subtitle={`${activeBundle.organization.name} operational and AI cost analytics.`}
        />
        <EmptyState
          icon={<Lock size={20} />}
          title="Analytics access restricted"
          description={
            accessDenied ||
            'Your role does not currently grant "analytics:view" permission in this organization.'
          }
          actionLabel={onNavigate ? 'Back to Dashboard' : undefined}
          onAction={onNavigate ? () => onNavigate('dashboard') : undefined}
        />
      </div>
    );
  }

  const exportScopeOptions = [
    { value: 'summary', label: 'Analytics Summary' },
    { value: 'activity', label: 'Operational Activity' },
    ...(canViewAudit
      ? [
          { value: 'audit', label: 'Security Audit Log' },
          { value: 'full', label: 'Full Report (+ Audit)' },
        ]
      : []),
  ];

  const maxModuleTokens = Math.max(
    1,
    ...(overview?.aiUsage.byModule.map((m) => m.totalTokens) || [0])
  );

  return (
    <div className="sos-ana-root">
      <PageHeader
        title="Analytics"
        subtitle={`${activeBundle.organization.name} · Verified real usage, execution performance, and cost telemetry`}
        actions={
          <>
            {onNavigate && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onNavigate('activity')}
              >
                <Activity size={14} />
                Activity history
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              loading={loading}
              onClick={() => {
                void loadOverview();
                void loadUsageEvents();
              }}
            >
              <RefreshCw size={14} />
              Refresh
            </Button>
          </>
        }
      />

      {/* Date Range & Report Export Bar */}
      <GlassCard>
        <div className="sos-ana-filter-bar">
          <div className="sos-ana-filter-group">
            <div className="sos-wf-seg" role="group" aria-label="Date range preset">
              {(
                [
                  { id: '7d', label: '7D' },
                  { id: '30d', label: '30D' },
                  { id: '90d', label: '90D' },
                  { id: 'all', label: 'All' },
                  { id: 'custom', label: 'Custom' },
                ] as Array<{ id: AnalyticsDatePreset; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`sos-wf-seg-btn ${preset === item.id ? 'on' : ''}`}
                  onClick={() => handleSelectPreset(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <form
                onSubmit={handleApplyCustomDates}
                className="sos-ana-filter-group"
              >
                <input
                  type="date"
                  className="sos-ana-date-input"
                  aria-label="Start date"
                  value={customStartInput}
                  onChange={(e) => setCustomStartInput(e.target.value)}
                  required
                />
                <span style={{ color: 'var(--t2)', fontSize: 12 }}>to</span>
                <input
                  type="date"
                  className="sos-ana-date-input"
                  aria-label="End date"
                  value={customEndInput}
                  onChange={(e) => setCustomEndInput(e.target.value)}
                  required
                />
                <Button type="submit" size="sm">
                  Apply
                </Button>
              </form>
            )}

            {overview && (
              <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                {overview.dateRange.startDate || 'Inception'} → {overview.dateRange.endDate}
              </span>
            )}
          </div>

          <div className="sos-ana-filter-group">
            <Dropdown
              label="Export"
              value={exportScope}
              onChange={(val) => setExportScope(val as AnalyticsExportScope)}
              options={exportScopeOptions}
            />
            <Button
              variant="outline"
              size="sm"
              loading={exportingFormat === 'csv'}
              onClick={() => void handleExport('csv')}
            >
              <Download size={13} />
              CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={exportingFormat === 'json'}
              onClick={() => void handleExport('json')}
            >
              <Download size={13} />
              JSON
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={exportingFormat === 'markdown'}
              onClick={() => void handleExport('markdown')}
            >
              <Download size={13} />
              Markdown
            </Button>
          </div>
        </div>

        {exportError && (
          <div className="sos-ana-banner" style={{ marginTop: 12 }}>
            {exportError}
          </div>
        )}
      </GlassCard>

      {error && (
        <div className="sos-ana-banner" role="alert">
          {error}
        </div>
      )}

      {loading && !overview ? (
        <div className="sos-ana-kpi-grid">
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </div>
      ) : overview ? (
        <>
          {/* Top Executive KPI Grid */}
          <div className="sos-ana-kpi-grid">
            <GlassCard>
              <div className="sos-wf-kpi-label">AI Usage & Est. Cost</div>
              <div className="sos-wf-kpi-value sos-num">
                {formatNumber(overview.summary.totalAiRequests)}
              </div>
              <div className="sos-wf-kpi-meta sos-num">
                {formatNumber(overview.summary.totalTokens)} tokens ·{' '}
                {formatUsd(overview.summary.estimatedCostUsd)} est.
              </div>
            </GlassCard>

            <GlassCard>
              <div className="sos-wf-kpi-label">Orchestrator & Agents</div>
              <div className="sos-wf-kpi-value sos-num">
                {overview.summary.totalTasks + overview.summary.totalAgentExecutions}
              </div>
              <div className="sos-wf-kpi-meta sos-num">
                {overview.summary.taskCompletionRatePct}% task completion ·{' '}
                {overview.summary.agentSuccessRatePct}% agent success
              </div>
            </GlassCard>

            <GlassCard>
              <div className="sos-wf-kpi-label">Workflows & Documents</div>
              <div className="sos-wf-kpi-value sos-num">
                {overview.summary.totalWorkflowRuns +
                  overview.summary.totalDocumentsProcessed}
              </div>
              <div className="sos-wf-kpi-meta sos-num">
                {overview.summary.workflowSuccessRatePct}% workflow pass ·{' '}
                {overview.summary.documentCompliancePassRatePct}% doc compliance
              </div>
            </GlassCard>

            <GlassCard>
              <div className="sos-wf-kpi-label">Approvals & Team</div>
              <div className="sos-wf-kpi-value sos-num">
                {overview.summary.pendingApprovals} open
              </div>
              <div className="sos-wf-kpi-meta sos-num">
                {overview.summary.approvalRatePct}% approved ({overview.summary.totalApprovals} total) ·{' '}
                {overview.summary.activeTeamMembers} active members
              </div>
            </GlassCard>
          </div>

          {/* Usage Charts */}
          <GlassCard>
            <div className="ch">
              <div>
                <h2 className="sos-h2">Usage Trend</h2>
                <p className="sub" style={{ margin: '2px 0 0' }}>
                  Daily activity aggregated strictly from persisted workspace records.
                </p>
              </div>
              <div className="sos-wf-seg" role="group" aria-label="Chart metric selector">
                {(
                  [
                    { id: 'aiRequests', label: 'AI Requests' },
                    { id: 'aiTokens', label: 'AI Tokens' },
                    { id: 'operations', label: 'Ops & Runs' },
                  ] as Array<{ id: ChartMetricKey; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`sos-wf-seg-btn ${chartMetric === m.id ? 'on' : ''}`}
                    onClick={() => setChartMetric(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <UsageTrendSvgChart buckets={overview.timeSeries} metric={chartMetric} />
          </GlassCard>

          {/* AI Usage & Cost Breakdown + Module Attribution */}
          <div className="sos-ana-two-col">
            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">
                  <Sparkles size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                  AI Usage & Cost
                </h2>
                <StatusTag
                  status={overview.aiUsage.failedRequests > 0 ? 'wa' : 'ok'}
                  label={`${overview.aiUsage.avgLatencyMs}ms avg latency`}
                />
              </div>

              <div className="sos-ana-stat-strip">
                <div className="sos-ana-stat-cell">
                  <small>Prompt Tokens</small>
                  <strong>{formatNumber(overview.aiUsage.promptTokens)}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Completion Tokens</small>
                  <strong>{formatNumber(overview.aiUsage.completionTokens)}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Estimated Cost</small>
                  <strong>{formatUsd(overview.aiUsage.estimatedCostUsd)}</strong>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: 'var(--t2)',
                    marginBottom: 8,
                  }}
                >
                  Usage by Workspace Module
                </div>
                {overview.aiUsage.byModule.length === 0 ? (
                  <p className="sub" style={{ margin: 0 }}>
                    No AI module usage recorded in this window.
                  </p>
                ) : (
                  <div className="sos-ana-metric-list">
                    {overview.aiUsage.byModule.map((mod) => (
                      <div key={mod.module} className="sos-ana-metric-row">
                        <div className="sos-ana-metric-head">
                          <span style={{ fontWeight: 600 }}>{mod.label}</span>
                          <span style={{ color: 'var(--t2)' }} className="sos-num">
                            {mod.requests} req · {formatNumber(mod.totalTokens)} tok ·{' '}
                            {formatUsd(mod.estimatedCostUsd)}
                          </span>
                        </div>
                        <ProgressBar
                          percent={Math.round((mod.totalTokens / maxModuleTokens) * 100)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </GlassCard>

            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">Model Breakdown & Pricing</h2>
                <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                  {overview.aiUsage.successfulRequests} ok ·{' '}
                  {overview.aiUsage.failedRequests + overview.aiUsage.timeoutRequests} err
                </span>
              </div>

              {overview.aiUsage.byModel.length === 0 ? (
                <p className="sub" style={{ margin: '0 0 12px' }}>
                  No model invocations recorded for the selected date range.
                </p>
              ) : (
                <div className="sos-ana-table-wrap">
                  <table className="sos-ana-table">
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th className="num">Req</th>
                        <th className="num">Tokens</th>
                        <th className="num">Latency</th>
                        <th className="num">Est. Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.aiUsage.byModel.map((m) => (
                        <tr key={`${m.provider}-${m.model}`}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{m.model}</div>
                            <div style={{ fontSize: 11.5, color: 'var(--t2)' }}>
                              {m.provider}
                            </div>
                          </td>
                          <td className="num">{m.requests}</td>
                          <td className="num">{formatNumber(m.totalTokens)}</td>
                          <td className="num">{m.avgLatencyMs}ms</td>
                          <td className="num">{formatUsd(m.estimatedCostUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div
                style={{
                  marginTop: 14,
                  paddingTop: 10,
                  borderTop: '1px solid rgba(119, 122, 150, 0.14)',
                  fontSize: 11.5,
                  color: 'var(--t2)',
                  lineHeight: 1.5,
                }}
              >
                Cost estimates use deterministic server-side rates per 1M tokens:{' '}
                {overview.pricingSchedule
                  .slice(0, 4)
                  .map(
                    (p) =>
                      `${p.model} ($${p.inputUsdPer1M} in / $${p.outputUsdPer1M} out)`
                  )
                  .join(' · ')}
              </div>
            </GlassCard>
          </div>

          {/* Task Completion & Agent Performance */}
          <div className="sos-ana-two-col">
            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">Task Completion Analytics</h2>
                <StatusTag
                  status={overview.tasks.failedTasks > 0 ? 'wa' : 'ok'}
                  label={`${overview.tasks.completionRatePct}% completed`}
                />
              </div>

              <div className="sos-ana-stat-strip">
                <div className="sos-ana-stat-cell">
                  <small>Total Tasks</small>
                  <strong>{overview.tasks.totalTasks}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Avg Confidence</small>
                  <strong>{overview.tasks.avgConfidenceScore}%</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Escalation Rate</small>
                  <strong>{overview.tasks.escalationRatePct}%</strong>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="row">
                  <span>Completed</span>
                  <small className="sos-num">{overview.tasks.completedTasks}</small>
                </div>
                <div className="row">
                  <span>Awaiting Approval / Escalated</span>
                  <small className="sos-num">
                    {overview.tasks.awaitingApprovalTasks + overview.tasks.escalatedTasks}
                  </small>
                </div>
                <div className="row">
                  <span>In Progress / Queued</span>
                  <small className="sos-num">{overview.tasks.inProgressTasks}</small>
                </div>
                <div className="row">
                  <span>Failed</span>
                  <small className="sos-num">{overview.tasks.failedTasks}</small>
                </div>
                <div className="row">
                  <span>Average Steps per Task</span>
                  <small className="sos-num">{overview.tasks.avgStepsPerTask}</small>
                </div>
              </div>

              {overview.tasks.byIntentCategory.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: 'var(--t2)',
                      marginBottom: 8,
                    }}
                  >
                    Tasks by Intent Category
                  </div>
                  <div className="sos-ana-metric-list">
                    {overview.tasks.byIntentCategory.map((cat) => (
                      <div key={cat.category} className="sos-ana-metric-row">
                        <div className="sos-ana-metric-head">
                          <span style={{ textTransform: 'capitalize' }}>
                            {cat.category.replace(/_/g, ' ')}
                          </span>
                          <span className="sos-num" style={{ color: 'var(--t2)' }}>
                            {cat.count}
                          </span>
                        </div>
                        <ProgressBar
                          percent={Math.round(
                            (cat.count / Math.max(1, overview.tasks.totalTasks)) * 100
                          )}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </GlassCard>

            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">
                  <Bot size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                  Specialist Agent Performance
                </h2>
                <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                  {overview.agents.totalExecutions} runs ·{' '}
                  {overview.agents.avgConfidenceScore}% avg conf
                </span>
              </div>

              <div className="sos-ana-table-wrap">
                <table className="sos-ana-table">
                  <thead>
                    <tr>
                      <th>Specialist Agent</th>
                      <th className="num">Runs</th>
                      <th className="num">Success</th>
                      <th className="num">Conf</th>
                      <th className="num">Tokens</th>
                      <th className="num">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.agents.byAgent.map((ag) => (
                      <tr key={ag.agentId}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{ag.agentName}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--t2)' }} className="sos-num">
                            {ag.completedExecutions} ok · {ag.awaitingApprovalExecutions} approval ·{' '}
                            {ag.failedExecutions} fail
                          </div>
                        </td>
                        <td className="num">{ag.totalExecutions}</td>
                        <td className="num">{ag.successRatePct}%</td>
                        <td className="num">{ag.avgConfidenceScore}%</td>
                        <td className="num">{formatNumber(ag.totalTokens)}</td>
                        <td className="num">{formatUsd(ag.estimatedCostUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassCard>
          </div>

          {/* Workflow Performance & Document Processing */}
          <div className="sos-ana-two-col">
            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">
                  <GitBranch size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                  Workflow Performance
                </h2>
                <StatusTag
                  status={overview.workflows.failedRuns > 0 ? 'wa' : 'ok'}
                  label={`${overview.workflows.activeWorkflows}/${overview.workflows.totalWorkflows} active`}
                />
              </div>

              <div className="sos-ana-stat-strip">
                <div className="sos-ana-stat-cell">
                  <small>Total Runs</small>
                  <strong>{overview.workflows.totalRuns}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Success Rate</small>
                  <strong>{overview.workflows.successRatePct}%</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Step Retries</small>
                  <strong>{overview.workflows.totalRetries}</strong>
                </div>
              </div>

              {overview.workflows.byWorkflow.length === 0 ? (
                <p className="sub" style={{ marginTop: 14, marginBottom: 0 }}>
                  No workflows created in this organization yet.
                </p>
              ) : (
                <div className="sos-ana-table-wrap" style={{ marginTop: 12 }}>
                  <table className="sos-ana-table">
                    <thead>
                      <tr>
                        <th>Workflow</th>
                        <th className="num">Runs</th>
                        <th className="num">Success</th>
                        <th className="num">Avg Steps</th>
                        <th className="num">Retries</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.workflows.byWorkflow.map((wf) => (
                        <tr key={wf.workflowId}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{wf.workflowName}</div>
                            <div style={{ fontSize: 11.5, color: 'var(--t2)' }} className="sos-num">
                              {wf.completedRuns} ok · {wf.awaitingApprovalRuns} gate · {wf.failedRuns} fail
                            </div>
                          </td>
                          <td className="num">{wf.totalRuns}</td>
                          <td className="num">{wf.successRatePct}%</td>
                          <td className="num">{wf.avgCompletedSteps}</td>
                          <td className="num">{wf.totalRetries}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </GlassCard>

            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">
                  <FileText size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                  Document Processing Statistics
                </h2>
                <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                  {formatBytes(overview.documents.totalSizeBytes)} ingested
                </span>
              </div>

              <div className="sos-ana-stat-strip">
                <div className="sos-ana-stat-cell">
                  <small>Documents</small>
                  <strong>{overview.documents.totalDocuments}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Extracted Facts</small>
                  <strong>{formatNumber(overview.documents.totalExtractedFacts)}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Avg Confidence</small>
                  <strong>{overview.documents.avgConfidenceScore}%</strong>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="row">
                  <span>Completed</span>
                  <small className="sos-num">{overview.documents.completedDocuments}</small>
                </div>
                <div className="row">
                  <span>Needs Review</span>
                  <small className="sos-num">{overview.documents.needsReviewDocuments}</small>
                </div>
                <div className="row">
                  <span>Compliance Warnings / Missing Fields</span>
                  <small className="sos-num">
                    {overview.documents.totalWarnings} warnings ·{' '}
                    {overview.documents.totalMissingFields} missing
                  </small>
                </div>
                <div className="row">
                  <span>Failed / Archived</span>
                  <small className="sos-num">
                    {overview.documents.failedDocuments} failed ·{' '}
                    {overview.documents.archivedDocuments} archived
                  </small>
                </div>
              </div>

              {overview.documents.byComplianceStatus.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: 'var(--t2)',
                      marginBottom: 6,
                    }}
                  >
                    Compliance & Categories
                  </div>
                  <div className="sos-act-meta">
                    {overview.documents.byComplianceStatus.map((c) => (
                      <span key={c.status} style={{ textTransform: 'capitalize' }}>
                        {c.status.replace(/_/g, ' ')}: {c.count}
                      </span>
                    ))}
                    {overview.documents.byCategory.map((cat) => (
                      <span key={cat.category} style={{ textTransform: 'capitalize' }}>
                        · {cat.category}: {cat.count}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </GlassCard>
          </div>

          {/* Approval Statistics & Integration Health */}
          <div className="sos-ana-two-col">
            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">
                  <CheckCircle2 size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                  Approval Governance & SLA
                </h2>
                <StatusTag
                  status={overview.summary.pendingApprovals > 0 ? 'wa' : 'ok'}
                  label={`${overview.approvals.approvalRatePct}% approval rate`}
                />
              </div>

              <div className="sos-ana-stat-strip">
                <div className="sos-ana-stat-cell">
                  <small>Total Requests</small>
                  <strong>{overview.approvals.totalRequests}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Avg Resolution</small>
                  <strong>
                    {formatDurationMinutes(overview.approvals.avgResolutionMinutes)}
                  </strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Median SLA</small>
                  <strong>
                    {formatDurationMinutes(overview.approvals.medianResolutionMinutes)}
                  </strong>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="row">
                  <span>Pending / In Review / Changes Requested</span>
                  <small className="sos-num">
                    {overview.approvals.pendingCount} pending ·{' '}
                    {overview.approvals.inReviewCount} review ·{' '}
                    {overview.approvals.changesRequestedCount} changes
                  </small>
                </div>
                <div className="row">
                  <span>Approved & Executed</span>
                  <small className="sos-num">
                    {overview.approvals.approvedCount + overview.approvals.executedCount}
                  </small>
                </div>
                <div className="row">
                  <span>Rejected / Failed / Cancelled</span>
                  <small className="sos-num">
                    {overview.approvals.rejectedCount} rejected ·{' '}
                    {overview.approvals.executionFailedCount} failed ·{' '}
                    {overview.approvals.cancelledCount} cancelled
                  </small>
                </div>
              </div>

              {overview.approvals.byRiskLevel.length > 0 && (
                <div style={{ marginTop: 12 }} className="sos-act-meta">
                  <strong>Risk Tiers:</strong>
                  {overview.approvals.byRiskLevel.map((r) => (
                    <span key={r.riskLevel} style={{ textTransform: 'capitalize' }}>
                      {r.riskLevel}: {r.count}
                    </span>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard>
              <div className="ch">
                <h2 className="sos-h2">Integration Health</h2>
                <StatusTag
                  status={overview.integrations.errorEvents > 0 ? 'wa' : 'ok'}
                  label={`${overview.integrations.connectedCount} connected`}
                />
              </div>

              <div className="sos-ana-stat-strip">
                <div className="sos-ana-stat-cell">
                  <small>Connected Apps</small>
                  <strong>{overview.integrations.connectedCount}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Actions Executed</small>
                  <strong>{overview.integrations.successfulActions}</strong>
                </div>
                <div className="sos-ana-stat-cell">
                  <small>Error Events</small>
                  <strong>{overview.integrations.errorEvents}</strong>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="row">
                  <span>Integration Events in Window</span>
                  <small className="sos-num">{overview.integrations.totalLogs}</small>
                </div>
                <div className="row">
                  <span>Pending Integration Approvals</span>
                  <small className="sos-num">{overview.integrations.pendingApprovals}</small>
                </div>
                <div className="row">
                  <span>Active Organization Members</span>
                  <small className="sos-num">{overview.summary.activeTeamMembers}</small>
                </div>
              </div>
            </GlassCard>
          </div>

          {/* Paginated AI Usage Log Table */}
          <GlassCard>
            <div className="ch">
              <div>
                <h2 className="sos-h2">AI Usage Ledger</h2>
                <p className="sub" style={{ margin: '2px 0 0' }}>
                  Deduplicated model invocations across AI Chat, Orchestrator, Specialist Agents, and Document Intelligence.
                </p>
              </div>
              {usageFeed && (
                <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                  {usageFeed.totals.requests} matched ·{' '}
                  {formatNumber(usageFeed.totals.totalTokens)} tokens ·{' '}
                  {formatUsd(usageFeed.totals.estimatedCostUsd)}
                </span>
              )}
            </div>

            <div className="sos-wf-toolbar">
              <div className="sos-wf-search-wrap">
                <Search size={14} className="sos-wf-search-icon" />
                <input
                  type="search"
                  className="sos-wf-search-input"
                  placeholder="Filter by model, provider, or source ID..."
                  value={usageSearch}
                  onChange={(e) => {
                    setUsageSearch(e.target.value);
                    setUsagePage(1);
                  }}
                />
              </div>
              <select
                className="sos-select"
                aria-label="Filter by module"
                value={usageModule}
                onChange={(e) => {
                  setUsageModule(e.target.value as UsageModule | 'all');
                  setUsagePage(1);
                }}
              >
                <option value="all">All modules</option>
                <option value="ai_chat">AI Workspace Chat</option>
                <option value="orchestrator">AI Orchestrator</option>
                <option value="specialist_agent">Specialist Agents</option>
                <option value="document_intelligence">Document Intelligence</option>
                <option value="workflow">Workflows</option>
              </select>
              <select
                className="sos-select"
                aria-label="Filter by status"
                value={usageStatus}
                onChange={(e) => {
                  setUsageStatus(
                    e.target.value as 'all' | 'success' | 'error' | 'timeout'
                  );
                  setUsagePage(1);
                }}
              >
                <option value="all">All statuses</option>
                <option value="success">Success</option>
                <option value="error">Error</option>
                <option value="timeout">Timeout</option>
              </select>
            </div>

            {usageLoading && !usageFeed ? (
              <SkeletonCard lines={4} />
            ) : !usageFeed || usageFeed.items.length === 0 ? (
              <p className="sub" style={{ margin: '8px 0 0' }}>
                No usage events match the current filters.
              </p>
            ) : (
              <>
                <div className="sos-ana-table-wrap">
                  <table className="sos-ana-table">
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Module</th>
                        <th>Model</th>
                        <th>Status</th>
                        <th className="num">Prompt</th>
                        <th className="num">Completion</th>
                        <th className="num">Latency</th>
                        <th className="num">Est. Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {usageFeed.items.map((ev) => (
                        <tr key={ev.id}>
                          <td className="sos-num">{formatDateTime(ev.createdAt)}</td>
                          <td style={{ textTransform: 'capitalize' }}>
                            {ev.module.replace(/_/g, ' ')}
                          </td>
                          <td>{ev.model}</td>
                          <td>
                            <StatusTag
                              status={ev.status === 'success' ? 'ok' : 'wa'}
                              label={ev.status}
                            />
                          </td>
                          <td className="num">{formatNumber(ev.promptTokens)}</td>
                          <td className="num">{formatNumber(ev.completionTokens)}</td>
                          <td className="num">{ev.latencyMs}ms</td>
                          <td className="num">{formatUsd(ev.estimatedCostUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="sos-act-pager">
                  <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                    Page {usageFeed.pagination.page} of {usageFeed.pagination.totalPages} ({usageFeed.pagination.total} events)
                  </span>
                  <div className="sos-ana-filter-group">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={usageFeed.pagination.page <= 1 || usageLoading}
                      onClick={() => setUsagePage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!usageFeed.pagination.hasMore || usageLoading}
                      onClick={() => setUsagePage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </GlassCard>
        </>
      ) : null}
    </div>
  );
}
