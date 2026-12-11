import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Download,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  PageHeader,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import type {
  ActivityCategory,
  ActivityFeedResponse,
  ActivityStatus,
  AnalyticsDatePreset,
  AnalyticsExportFormat,
  RouteId,
  SecurityAuditCategory,
  SecurityAuditFeedResponse,
  SecurityAuditSeverity,
  TagStatus,
} from '../types';

interface ActivityPageProps {
  onNavigate?: (route: RouteId) => void;
}

type ActivityTab = 'operational' | 'security_audit';

function formatDateTime(iso: string): string {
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

function activityStatusTag(status: ActivityStatus): TagStatus {
  if (status === 'success') return 'ok';
  if (status === 'warning' || status === 'error') return 'wa';
  return 'off';
}

function auditSeverityTag(severity: SecurityAuditSeverity): TagStatus {
  if (severity === 'critical' || severity === 'high') return 'wa';
  if (severity === 'medium') return 'ok';
  return 'off';
}

export function ActivityPage({ onNavigate }: ActivityPageProps) {
  const {
    activeBundle,
    activeOrganizationId,
    memberships,
    hasPermission,
    setCreateModalOpen,
  } = useWorkspace();

  const [tab, setTab] = useState<ActivityTab>('operational');

  // Shared filters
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
  const [searchQuery, setSearchQuery] = useState('');
  const [actorFilter, setActorFilter] = useState('all');

  // Operational activity state
  const [opCategory, setOpCategory] = useState<ActivityCategory | 'all'>('all');
  const [opStatus, setOpStatus] = useState<ActivityStatus | 'all'>('all');
  const [opPage, setOpPage] = useState(1);
  const [opFeed, setOpFeed] = useState<ActivityFeedResponse | null>(null);
  const [opLoading, setOpLoading] = useState(true);
  const [opError, setOpError] = useState<string | null>(null);
  const [opDenied, setOpDenied] = useState<string | null>(null);

  // Security audit state
  const [auditCategory, setAuditCategory] = useState<SecurityAuditCategory | 'all'>('all');
  const [auditSeverity, setAuditSeverity] = useState<SecurityAuditSeverity | 'all'>('all');
  const [auditPage, setAuditPage] = useState(1);
  const [auditFeed, setAuditFeed] = useState<SecurityAuditFeedResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditDenied, setAuditDenied] = useState<string | null>(null);

  // Expanded metadata rows & exports
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [exportingFormat, setExportingFormat] = useState<AnalyticsExportFormat | null>(
    null
  );
  const [exportError, setExportError] = useState<string | null>(null);

  const canViewAnalytics = hasPermission('analytics:view');
  const canViewAudit = hasPermission('audit:view');

  const effectiveDates = useMemo(() => {
    if (preset === 'custom') {
      return {
        startDate: appliedCustom?.startDate || customStartInput,
        endDate: appliedCustom?.endDate || customEndInput,
      };
    }
    return { startDate: undefined, endDate: undefined };
  }, [appliedCustom, customEndInput, customStartInput, preset]);

  const loadOperational = useCallback(async () => {
    if (!activeOrganizationId) {
      setOpFeed(null);
      setOpLoading(false);
      return;
    }
    setOpLoading(true);
    setOpError(null);
    setOpDenied(null);
    try {
      const data = await apiClient.activity.list({
        organizationId: activeOrganizationId,
        preset,
        startDate: effectiveDates.startDate,
        endDate: effectiveDates.endDate,
        category: opCategory,
        status: opStatus,
        actorUserId: actorFilter !== 'all' ? actorFilter : undefined,
        q: searchQuery.trim() || undefined,
        page: opPage,
        limit: 25,
      });
      setOpFeed(data);
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setOpDenied(err.message);
      } else {
        setOpError(
          err instanceof Error ? err.message : 'Unable to load operational activity.'
        );
      }
    } finally {
      setOpLoading(false);
    }
  }, [
    activeOrganizationId,
    actorFilter,
    effectiveDates.endDate,
    effectiveDates.startDate,
    opCategory,
    opPage,
    opStatus,
    preset,
    searchQuery,
  ]);

  const loadSecurityAudit = useCallback(async () => {
    if (!activeOrganizationId) {
      setAuditFeed(null);
      setAuditLoading(false);
      return;
    }
    if (!canViewAudit) {
      setAuditFeed(null);
      setAuditDenied(
        'Security audit logs are separated from operational activity and require "audit:view" permission.'
      );
      setAuditLoading(false);
      return;
    }
    setAuditLoading(true);
    setAuditError(null);
    setAuditDenied(null);
    try {
      const data = await apiClient.analytics.audit({
        organizationId: activeOrganizationId,
        preset,
        startDate: effectiveDates.startDate,
        endDate: effectiveDates.endDate,
        category: auditCategory,
        severity: auditSeverity,
        actorUserId: actorFilter !== 'all' ? actorFilter : undefined,
        q: searchQuery.trim() || undefined,
        page: auditPage,
        limit: 25,
      });
      setAuditFeed(data);
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setAuditDenied(err.message);
      } else {
        setAuditError(
          err instanceof Error ? err.message : 'Unable to load security audit logs.'
        );
      }
    } finally {
      setAuditLoading(false);
    }
  }, [
    activeOrganizationId,
    actorFilter,
    auditCategory,
    auditPage,
    auditSeverity,
    canViewAudit,
    effectiveDates.endDate,
    effectiveDates.startDate,
    preset,
    searchQuery,
  ]);

  useEffect(() => {
    if (tab === 'operational') {
      void loadOperational();
    } else {
      void loadSecurityAudit();
    }
  }, [loadOperational, loadSecurityAudit, tab]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleExport = async (format: AnalyticsExportFormat) => {
    if (!activeOrganizationId) return;
    setExportingFormat(format);
    setExportError(null);
    try {
      await apiClient.analytics.exportReport({
        organizationId: activeOrganizationId,
        format,
        scope: tab === 'security_audit' ? 'audit' : 'activity',
        preset,
        startDate: effectiveDates.startDate,
        endDate: effectiveDates.endDate,
        q: searchQuery.trim() || undefined,
        category: tab === 'security_audit' ? auditCategory : opCategory,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExportingFormat(null);
    }
  };

  if (!activeOrganizationId || !activeBundle) {
    return (
      <div>
        <PageHeader
          title="Activity"
          subtitle="Operational timeline and separated governance security audit logs."
        />
        <EmptyState
          icon={<Activity size={20} />}
          title="Select or create a company workspace"
          description="Activity history and audit logs are isolated per organization."
          actionLabel="Create Company Workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  return (
    <div className="sos-ana-root">
      <PageHeader
        title="Activity & Audit"
        subtitle={`${activeBundle.organization.name} · Operational activity separated strictly from security audit governance`}
        actions={
          <>
            {onNavigate && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onNavigate('analytics')}
              >
                <BarChart3 size={14} />
                Analytics dashboard
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              loading={tab === 'operational' ? opLoading : auditLoading}
              onClick={() =>
                tab === 'operational'
                  ? void loadOperational()
                  : void loadSecurityAudit()
              }
            >
              <RefreshCw size={14} />
              Refresh
            </Button>
          </>
        }
      />

      {/* Mode Switcher + Date & Export Bar */}
      <GlassCard>
        <div className="sos-ana-filter-bar">
          <div className="sos-wf-seg" role="tablist" aria-label="Activity view mode">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'operational'}
              className={`sos-wf-seg-btn ${tab === 'operational' ? 'on' : ''}`}
              onClick={() => setTab('operational')}
            >
              Operational Activity
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'security_audit'}
              className={`sos-wf-seg-btn ${tab === 'security_audit' ? 'on' : ''}`}
              onClick={() => setTab('security_audit')}
            >
              Security Audit Log
            </button>
          </div>

          <div className="sos-ana-filter-group">
            <div className="sos-wf-seg" role="group" aria-label="Date preset">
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
                  onClick={() => {
                    setPreset(item.id);
                    setOpPage(1);
                    setAuditPage(1);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {!(tab === 'security_audit' && !canViewAudit) && (
              <>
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
              </>
            )}
          </div>
        </div>

        {preset === 'custom' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedCustom({
                startDate: customStartInput,
                endDate: customEndInput,
              });
              setOpPage(1);
              setAuditPage(1);
            }}
            className="sos-ana-filter-group"
            style={{ marginTop: 12 }}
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

        {/* Search & Facet Filter Row */}
        <div className="sos-act-toolbar" style={{ marginTop: 14 }}>
          <div className="sos-wf-search-wrap">
            <Search size={14} className="sos-wf-search-icon" />
            <input
              type="search"
              className="sos-wf-search-input"
              placeholder={
                tab === 'operational'
                  ? 'Search tasks, agents, workflows, documents, actor, or resource...'
                  : 'Search RBAC changes, sessions, governance, or target ID...'
              }
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setOpPage(1);
                setAuditPage(1);
              }}
            />
          </div>

          {tab === 'operational' ? (
            <>
              <select
                className="sos-select"
                aria-label="Filter by category"
                value={opCategory}
                onChange={(e) => {
                  setOpCategory(e.target.value as ActivityCategory | 'all');
                  setOpPage(1);
                }}
              >
                <option value="all">All categories</option>
                {(opFeed?.facets.categories || []).map((c) => (
                  <option key={c.category} value={c.category}>
                    {c.category} ({c.count})
                  </option>
                ))}
              </select>
              <select
                className="sos-select"
                aria-label="Filter by status"
                value={opStatus}
                onChange={(e) => {
                  setOpStatus(e.target.value as ActivityStatus | 'all');
                  setOpPage(1);
                }}
              >
                <option value="all">All statuses</option>
                <option value="success">Success</option>
                <option value="warning">Warning</option>
                <option value="error">Error</option>
                <option value="info">Info</option>
              </select>
            </>
          ) : (
            <>
              <select
                className="sos-select"
                aria-label="Filter by security category"
                value={auditCategory}
                onChange={(e) => {
                  setAuditCategory(e.target.value as SecurityAuditCategory | 'all');
                  setAuditPage(1);
                }}
              >
                <option value="all">All security domains</option>
                {(auditFeed?.facets.categories || []).map((c) => (
                  <option key={c.category} value={c.category}>
                    {c.category.replace(/_/g, ' ')} ({c.count})
                  </option>
                ))}
              </select>
              <select
                className="sos-select"
                aria-label="Filter by severity"
                value={auditSeverity}
                onChange={(e) => {
                  setAuditSeverity(e.target.value as SecurityAuditSeverity | 'all');
                  setAuditPage(1);
                }}
              >
                <option value="all">All severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </>
          )}

          {memberships.length > 0 && (
            <select
              className="sos-select"
              aria-label="Filter by actor"
              value={actorFilter}
              onChange={(e) => {
                setActorFilter(e.target.value);
                setOpPage(1);
                setAuditPage(1);
              }}
            >
              <option value="all">All members</option>
              {memberships.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.userId.slice(0, 12)} ({m.role})
                </option>
              ))}
            </select>
          )}
        </div>

        {exportError && (
          <div className="sos-ana-banner" style={{ marginTop: 12 }}>
            {exportError}
          </div>
        )}
      </GlassCard>

      {/* Active Feed Content */}
      {tab === 'operational' ? (
        opDenied || (!opLoading && !canViewAnalytics && !opFeed) ? (
          <EmptyState
            icon={<Lock size={20} />}
            title="Operational activity restricted"
            description={
              opDenied ||
              'Viewing workspace activity requires "analytics:view" permission.'
            }
          />
        ) : (
          <GlassCard>
            <div className="ch">
              <h2 className="sos-h2">Operational Activity Timeline</h2>
              {opFeed && (
                <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                  {opFeed.pagination.total} recorded events
                </span>
              )}
            </div>

            {opError && (
              <div className="sos-ana-banner" style={{ marginBottom: 12 }}>
                {opError}
              </div>
            )}

            {opLoading && !opFeed ? (
              <SkeletonCard lines={5} />
            ) : !opFeed || opFeed.items.length === 0 ? (
              <EmptyState
                icon={<Activity size={20} />}
                title="No operational events in this window"
                description="AI workspace chats, orchestrator tasks, specialist agent runs, workflows, documents, and approvals appear here as they run."
              />
            ) : (
              <>
                <div className="sos-act-feed">
                  {opFeed.items.map((ev) => {
                    const isExpanded = Boolean(expandedIds[ev.id]);
                    const hasMeta =
                      ev.metadata && Object.keys(ev.metadata).length > 0;
                    return (
                      <div key={ev.id} className="sos-act-item">
                        <div className="sos-act-item-top">
                          <div className="sos-act-item-title">
                            <StatusTag
                              status={activityStatusTag(ev.status)}
                              label={ev.status}
                            />
                            <span>{ev.title}</span>
                          </div>
                          <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                            {formatDateTime(ev.createdAt)}
                          </span>
                        </div>

                        <div style={{ fontSize: 13, color: 'var(--t2)', lineHeight: 1.45 }}>
                          {ev.summary}
                        </div>

                        <div className="sos-act-meta">
                          <span style={{ textTransform: 'capitalize' }}>
                            {ev.category}
                          </span>
                          <span>·</span>
                          <span>{ev.eventType}</span>
                          <span>·</span>
                          <span>Actor: {ev.actorEmail || ev.actorUserId}</span>
                          {ev.resourceId && (
                            <>
                              <span>·</span>
                              <span>
                                {ev.resourceType}: {ev.resourceId}
                              </span>
                            </>
                          )}
                          {hasMeta && (
                            <button
                              type="button"
                              className="sos-wf-link-btn"
                              style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              onClick={() => toggleExpand(ev.id)}
                            >
                              {isExpanded ? (
                                <>
                                  Hide details <ChevronUp size={13} />
                                </>
                              ) : (
                                <>
                                  Details <ChevronDown size={13} />
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {isExpanded && ev.metadata && (
                          <div
                            style={{
                              marginTop: 4,
                              padding: '8px 10px',
                              borderRadius: 10,
                              background: 'rgba(248, 249, 255, 0.85)',
                              border: '1px solid rgba(119, 122, 150, 0.14)',
                              fontSize: 12,
                              color: 'var(--t2)',
                            }}
                            className="sos-act-meta"
                          >
                            {Object.entries(ev.metadata).map(([k, v]) => (
                              <span key={k}>
                                <strong>{k}:</strong> {String(v)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="sos-act-pager">
                  <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                    Page {opFeed.pagination.page} of {opFeed.pagination.totalPages} ({opFeed.pagination.total} total)
                  </span>
                  <div className="sos-ana-filter-group">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={opFeed.pagination.page <= 1 || opLoading}
                      onClick={() => setOpPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!opFeed.pagination.hasMore || opLoading}
                      onClick={() => setOpPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </GlassCard>
        )
      ) : auditDenied || !canViewAudit ? (
        <EmptyState
          icon={<Lock size={20} />}
          title="Security Audit Log requires elevated permission"
          description={
            auditDenied ||
            'Access control denials, RBAC policy mutations, session events, and high-risk governance audits require "audit:view" permission.'
          }
        />
      ) : (
        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">
              <ShieldCheck size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Security & Governance Audit Log
            </h2>
            {auditFeed && (
              <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                {auditFeed.pagination.total} security events
              </span>
            )}
          </div>

          {auditError && (
            <div className="sos-ana-banner" style={{ marginBottom: 12 }}>
              {auditError}
            </div>
          )}

          {auditLoading && !auditFeed ? (
            <SkeletonCard lines={5} />
          ) : !auditFeed || auditFeed.items.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck size={20} />}
              title="No security audit events in this window"
              description="RBAC policy changes, permission denials, session revocations, integration token events, and permanent deletions are recorded here."
            />
          ) : (
            <>
              <div className="sos-act-feed">
                {auditFeed.items.map((log) => (
                  <div key={log.id} className="sos-act-item">
                    <div className="sos-act-item-top">
                      <div className="sos-act-item-title">
                        <StatusTag
                          status={auditSeverityTag(log.severity)}
                          label={log.severity}
                        />
                        <span>{log.eventType.replace(/_/g, ' ')}</span>
                      </div>
                      <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>

                    <div style={{ fontSize: 13, color: 'var(--t)', lineHeight: 1.45 }}>
                      {log.summary}
                    </div>

                    <div className="sos-act-meta">
                      <span style={{ textTransform: 'capitalize' }}>
                        {log.category.replace(/_/g, ' ')}
                      </span>
                      <span>·</span>
                      <span>
                        Actor: {log.actorEmail || log.actorUserId} ({log.actorRole})
                      </span>
                      {log.targetId && (
                        <>
                          <span>·</span>
                          <span>Target: {log.targetId}</span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="sos-act-pager">
                <span style={{ fontSize: 12, color: 'var(--t2)' }} className="sos-num">
                  Page {auditFeed.pagination.page} of {auditFeed.pagination.totalPages} ({auditFeed.pagination.total} total)
                </span>
                <div className="sos-ana-filter-group">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={auditFeed.pagination.page <= 1 || auditLoading}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!auditFeed.pagination.hasMore || auditLoading}
                    onClick={() => setAuditPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </GlassCard>
      )}
    </div>
  );
}
