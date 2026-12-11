import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bot,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  FileText,
  GitBranch,
  Kanban,
  Link2,
  Lock,
  MessageSquare,
  Search,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  RouteId,
  SalesArchitectureResponse,
  SalesCustomersListResponse,
  SalesFollowUpsListResponse,
  SalesLeadsListResponse,
  SalesOverviewResponse,
  SalesPipelineResponse,
  SalesPlatformConnectionHook,
  SalesReportsResponse,
  SalesSectionId,
  SalesThreadsListResponse,
  TagStatus,
} from '../../types';
import { Button, EmptyState, GlassCard, Input, StatusTag } from '../ui';

function formatCurrencyCents(cents: number, currency = 'USD'): string {
  const safeAmount = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 2,
    }).format(safeAmount);
  } catch {
    return `$${safeAmount.toFixed(2)}`;
  }
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function hookToTagStatus(status: SalesPlatformConnectionHook['status']): TagStatus {
  if (status === 'connected') return 'ok';
  if (status === 'attention') return 'wa';
  return 'off';
}

function hookToLabel(status: SalesPlatformConnectionHook['status']): string {
  if (status === 'connected') return 'Connected';
  if (status === 'attention') return 'Attention';
  return 'Ready';
}

function mapHashToRoute(hashRoute: string): RouteId {
  const cleaned = hashRoute.replace(/^#/, '');
  if (cleaned === 'workspace') return 'company-workspace';
  return (cleaned as RouteId) || 'dashboard';
}

export function SalesOverviewView({
  overview,
  architecture,
  onSelectSection,
  onNavigate,
}: {
  overview: SalesOverviewResponse;
  architecture: SalesArchitectureResponse | null;
  onSelectSection: (section: SalesSectionId) => void;
  onNavigate: (route: RouteId) => void;
}) {
  const { summary, pipelineStages, platformHooks } = overview;

  return (
    <div className="sos-sales-stack">
      <section className="sos-sales-kpi-grid" aria-label="Sales KPI summary">
        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Customers</span>
            <Users size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">{summary.totalCustomers}</div>
          <div className="sos-sales-kpi-sub sos-tabular">
            {summary.activeCustomers} active accounts
          </div>
        </GlassCard>

        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Qualified Leads</span>
            <UserPlus size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">{summary.totalLeads}</div>
          <div className="sos-sales-kpi-sub sos-tabular">
            {summary.qualifiedLeads} qualified · {summary.convertedLeads} converted
          </div>
        </GlassCard>

        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Open Pipeline</span>
            <Kanban size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">
            {formatCurrencyCents(summary.openPipelineValueCents, summary.currency)}
          </div>
          <div className="sos-sales-kpi-sub sos-tabular">
            {summary.openDeals} open deals · weighted{' '}
            {formatCurrencyCents(summary.weightedPipelineValueCents, summary.currency)}
          </div>
        </GlassCard>

        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Follow-ups & Inbox</span>
            <CalendarClock size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">{summary.pendingFollowUps}</div>
          <div className="sos-sales-kpi-sub sos-tabular">
            {summary.overdueFollowUps} overdue · {summary.openThreads} open threads
          </div>
        </GlassCard>
      </section>

      <section className="sos-sales-two-col">
        <GlassCard className="sos-sales-panel">
          <div className="sos-sales-panel-head">
            <div>
              <h2 className="sos-h2">Pipeline Stage Blueprint</h2>
              <p className="sub">
                Default tenant-scoped sales stages configured for {overview.organizationName}
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={() => onSelectSection('pipeline')}
            >
              Open Pipeline
              <ArrowRight size={14} />
            </Button>
          </div>

          <div className="sos-sales-stage-list">
            {pipelineStages.map((stage) => (
              <div key={stage.id} className="sos-sales-stage-row">
                <div className="sos-sales-stage-title">
                  <span
                    className="sos-sales-stage-swatch"
                    style={{ backgroundColor: stage.colorHex }}
                    aria-hidden="true"
                  />
                  <strong>{stage.name}</strong>
                </div>
                <div className="sos-sales-stage-meta sos-tabular">
                  <span>{stage.stageType}</span>
                  <span>{stage.probabilityPct}% prob</span>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="sos-sales-panel">
          <div className="sos-sales-panel-head">
            <div>
              <h2 className="sos-h2">Module Architecture & Access</h2>
              <p className="sub">
                Version {overview.architectureVersion} · Role{' '}
                {overview.capabilities.effectiveRole}
              </p>
            </div>
            <StatusTag status="ok" label="Stage 01 Active" />
          </div>

          <div className="sos-sales-cap-grid">
            <div className="sos-sales-cap-item">
              <span>View CRM</span>
              <StatusTag
                status={overview.capabilities.canView ? 'ok' : 'off'}
                label={overview.capabilities.canView ? 'Allowed' : 'Restricted'}
              />
            </div>
            <div className="sos-sales-cap-item">
              <span>Manage Records</span>
              <StatusTag
                status={overview.capabilities.canManage ? 'ok' : 'off'}
                label={overview.capabilities.canManage ? 'Allowed' : 'Read-Only'}
              />
            </div>
            <div className="sos-sales-cap-item">
              <span>Sales Reports</span>
              <StatusTag
                status={overview.capabilities.canViewReports ? 'ok' : 'off'}
                label={overview.capabilities.canViewReports ? 'Allowed' : 'Restricted'}
              />
            </div>
            <div className="sos-sales-cap-item">
              <span>Delete Records</span>
              <StatusTag
                status={overview.capabilities.canDelete ? 'ok' : 'off'}
                label={overview.capabilities.canDelete ? 'Allowed' : 'Protected'}
              />
            </div>
          </div>

          {architecture && (
            <div className="sos-sales-schema-note">
              <div className="sos-sales-schema-label">
                Tenant-Isolated Collections ({architecture.collections.length})
              </div>
              <div className="sos-sales-schema-paths">
                {architecture.collections.map((path) => (
                  <code key={path}>{path}</code>
                ))}
              </div>
            </div>
          )}
        </GlassCard>
      </section>

      <GlassCard className="sos-sales-panel">
        <div className="sos-sales-panel-head">
          <div>
            <h2 className="sos-h2">Connected Specialist OS Platform Hooks</h2>
            <p className="sub">
              Reusing existing organization workspaces, RBAC, AI Orchestrator, Workflows, Approvals, and Integrations
            </p>
          </div>
        </div>

        <div className="sos-sales-hooks-grid">
          {platformHooks.map((hook) => (
            <div key={hook.id} className="sos-sales-hook-card">
              <div className="sos-sales-hook-top">
                <strong>{hook.label}</strong>
                <StatusTag
                  status={hookToTagStatus(hook.status)}
                  label={hookToLabel(hook.status)}
                />
              </div>
              <p>{hook.summary}</p>
              <button
                type="button"
                className="sos-sales-hook-link"
                onClick={() => onNavigate(mapHashToRoute(hook.targetRoute))}
              >
                Open module <ArrowRight size={13} />
              </button>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  );
}

export function SalesCustomersView({
  data,
  onSelectSection,
}: {
  data: SalesCustomersListResponse;
  onSelectSection: (section: SalesSectionId) => void;
}) {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.customers;
    return data.customers.filter((item) =>
      [item.name, item.companyName, item.email, item.industry]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [data.customers, search]);

  return (
    <div className="sos-sales-stack">
      <GlassCard className="sos-sales-toolbar">
        <div className="sos-sales-search">
          <Search size={15} />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter customers by name, company, email, or industry…"
            aria-label="Filter customers"
          />
        </div>
        <div className="sos-sales-toolbar-meta sos-tabular">
          {filtered.length} of {data.total} customers
        </div>
      </GlassCard>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Users size={22} />}
          title="Customer directory initialized"
          description="Your organization-isolated Customer CRM collection is ready. Customer creation, profile editing, and account timelines activate in the next stage."
          actionLabel="Back to Sales Overview"
          onAction={() => onSelectSection('overview')}
        />
      ) : (
        <GlassCard className="sos-sales-table-card">
          <table className="sos-sales-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Company</th>
                <th>Lifecycle</th>
                <th>Tier</th>
                <th className="num">LTV</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((customer) => (
                <tr key={customer.id}>
                  <td>
                    <div className="sos-sales-cell-main">{customer.name}</div>
                    <div className="sos-sales-cell-sub">{customer.email}</div>
                  </td>
                  <td>{customer.companyName || '—'}</td>
                  <td>
                    <StatusTag status="ok" label={customer.lifecycleStage} />
                  </td>
                  <td>{customer.accountTier}</td>
                  <td className="num sos-tabular">
                    {formatCurrencyCents(customer.lifetimeValueCents, customer.currency)}
                  </td>
                  <td className="sos-tabular">{formatDate(customer.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}
    </div>
  );
}

export function SalesLeadsView({
  data,
  onSelectSection,
}: {
  data: SalesLeadsListResponse;
  onSelectSection: (section: SalesSectionId) => void;
}) {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.leads;
    return data.leads.filter((item) =>
      [item.fullName, item.companyName, item.email, item.source]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [data.leads, search]);

  return (
    <div className="sos-sales-stack">
      <GlassCard className="sos-sales-toolbar">
        <div className="sos-sales-search">
          <Search size={15} />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter leads by contact, company, email, or source…"
            aria-label="Filter leads"
          />
        </div>
        <div className="sos-sales-toolbar-meta sos-tabular">
          {filtered.length} of {data.total} leads
        </div>
      </GlassCard>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<UserPlus size={22} />}
          title="Lead intake pipeline ready"
          description="Organization-scoped lead capture, qualification scoring, owner assignment, and one-click customer conversion sit on this schema foundation."
          actionLabel="View Pipeline Stages"
          onAction={() => onSelectSection('pipeline')}
        />
      ) : (
        <GlassCard className="sos-sales-table-card">
          <table className="sos-sales-table">
            <thead>
              <tr>
                <th>Lead</th>
                <th>Source</th>
                <th>Status</th>
                <th className="num">Score</th>
                <th className="num">Est. Value</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <div className="sos-sales-cell-main">{lead.fullName}</div>
                    <div className="sos-sales-cell-sub">
                      {lead.companyName || lead.email}
                    </div>
                  </td>
                  <td>{lead.source}</td>
                  <td>
                    <StatusTag status="ok" label={lead.status} />
                  </td>
                  <td className="num sos-tabular">{lead.score}</td>
                  <td className="num sos-tabular">
                    {formatCurrencyCents(lead.estimatedValueCents, lead.currency)}
                  </td>
                  <td className="sos-tabular">{formatDate(lead.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}
    </div>
  );
}

export function SalesPipelineView({
  data,
}: {
  data: SalesPipelineResponse;
}) {
  return (
    <div className="sos-sales-stack">
      <section className="sos-sales-kpi-grid" aria-label="Pipeline totals">
        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Open Deals</span>
            <Briefcase size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">{data.totals.openDeals}</div>
          <div className="sos-sales-kpi-sub sos-tabular">
            {formatCurrencyCents(data.totals.openValueCents, data.currency)} total
          </div>
        </GlassCard>

        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Weighted Forecast</span>
            <BarChart3 size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">
            {formatCurrencyCents(data.totals.weightedValueCents, data.currency)}
          </div>
          <div className="sos-sales-kpi-sub">Probability-adjusted open pipeline</div>
        </GlassCard>

        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Closed Won</span>
            <CheckCircle2 size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">{data.totals.wonDeals}</div>
          <div className="sos-sales-kpi-sub sos-tabular">
            {formatCurrencyCents(data.totals.wonValueCents, data.currency)} won
          </div>
        </GlassCard>

        <GlassCard className="sos-sales-kpi-card">
          <div className="sos-sales-kpi-head">
            <span>Active Stages</span>
            <Kanban size={16} />
          </div>
          <div className="sos-sales-kpi-val sos-tabular">{data.stages.length}</div>
          <div className="sos-sales-kpi-sub">Tenant pipeline stage sequence</div>
        </GlassCard>
      </section>

      <div className="sos-sales-pipeline-board">
        {data.stages.map((col) => (
          <GlassCard key={col.stage.id} className="sos-sales-stage-col">
            <div className="sos-sales-stage-col-head">
              <div className="sos-sales-stage-title">
                <span
                  className="sos-sales-stage-swatch"
                  style={{ backgroundColor: col.stage.colorHex }}
                  aria-hidden="true"
                />
                <strong>{col.stage.name}</strong>
              </div>
              <span className="sos-sales-stage-prob sos-tabular">
                {col.stage.probabilityPct}%
              </span>
            </div>
            <div className="sos-sales-stage-col-stats sos-tabular">
              <span>{col.dealCount} deals</span>
              <span>{formatCurrencyCents(col.totalValueCents, data.currency)}</span>
            </div>
            <div className="sos-sales-stage-col-body">
              {col.deals.length === 0 ? (
                <div className="sos-sales-stage-empty">
                  Stage ready for deals
                </div>
              ) : (
                col.deals.map((deal) => (
                  <div key={deal.id} className="sos-sales-deal-card">
                    <strong>{deal.title}</strong>
                    <div className="sos-sales-deal-meta sos-tabular">
                      <span>{formatCurrencyCents(deal.valueCents, deal.currency)}</span>
                      <span>{deal.expectedCloseDate ? formatDate(deal.expectedCloseDate) : 'Open'}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        ))}
      </div>
    </div>
  );
}

export function SalesMessagesView({
  data,
  onNavigate,
}: {
  data: SalesThreadsListResponse;
  onNavigate: (route: RouteId) => void;
}) {
  return (
    <div className="sos-sales-stack">
      <GlassCard className="sos-sales-panel">
        <div className="sos-sales-panel-head">
          <div>
            <h2 className="sos-h2">Customer Messaging Workspace</h2>
            <p className="sub">
              Linked to existing Integrations Hub (Gmail, Slack) and Human Approval Center for outbound governance
            </p>
          </div>
          <Button variant="secondary" onClick={() => onNavigate('integrations')}>
            <Link2 size={14} />
            Manage Channels
          </Button>
        </div>
      </GlassCard>

      {data.threads.length === 0 ? (
        <EmptyState
          icon={<MessageSquare size={22} />}
          title="No customer message threads yet"
          description="Omnichannel customer threads connected to Gmail, Slack, and internal team notes will appear here with immutable message audit trails."
          actionLabel="Inspect Connected Integrations"
          onAction={() => onNavigate('integrations')}
        />
      ) : (
        <div className="sos-sales-thread-list">
          {data.threads.map((thread) => (
            <GlassCard key={thread.id} className="sos-sales-thread-card">
              <div className="sos-sales-hook-top">
                <strong>{thread.subject}</strong>
                <StatusTag status="ok" label={thread.status} />
              </div>
              <p>{thread.lastMessagePreview || 'No messages yet'}</p>
              <div className="sos-sales-cell-sub sos-tabular">
                {thread.channel} · {thread.messageCount} messages · {formatDate(thread.lastMessageAt)}
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}

export function SalesFollowUpsView({
  data,
  onNavigate,
}: {
  data: SalesFollowUpsListResponse;
  onNavigate: (route: RouteId) => void;
}) {
  return (
    <div className="sos-sales-stack">
      <GlassCard className="sos-sales-panel">
        <div className="sos-sales-panel-head">
          <div>
            <h2 className="sos-h2">Follow-up & Automation Queue</h2>
            <p className="sub">
              Designed to connect with Specialist Agents and Workflow Engine triggers
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={() => onNavigate('agents')}>
              <Bot size={14} />
              AI Agents
            </Button>
            <Button variant="secondary" onClick={() => onNavigate('workflows')}>
              <GitBranch size={14} />
              Workflows
            </Button>
          </div>
        </div>
      </GlassCard>

      {data.followUps.length === 0 ? (
        <EmptyState
          icon={<CalendarClock size={22} />}
          title="Follow-up task queue initialized"
          description="Scheduled customer calls, proposal check-ins, and workflow-triggered reminders will populate this organization-scoped queue."
          actionLabel="Open AI Workspace"
          onAction={() => onNavigate('ai-workspace')}
        />
      ) : (
        <GlassCard className="sos-sales-table-card">
          <table className="sos-sales-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Type</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Due Date</th>
              </tr>
            </thead>
            <tbody>
              {data.followUps.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="sos-sales-cell-main">{item.title}</div>
                    <div className="sos-sales-cell-sub">{item.description}</div>
                  </td>
                  <td>{item.followUpType}</td>
                  <td>{item.priority}</td>
                  <td>
                    <StatusTag
                      status={item.status === 'overdue' ? 'wa' : 'ok'}
                      label={item.status}
                    />
                  </td>
                  <td className="sos-tabular">{formatDate(item.dueAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}
    </div>
  );
}

export function SalesReportsView({
  data,
  canViewReports,
  onNavigate,
}: {
  data: SalesReportsResponse | null;
  canViewReports: boolean;
  onNavigate: (route: RouteId) => void;
}) {
  if (!canViewReports) {
    return (
      <EmptyState
        icon={<Lock size={22} />}
        title="Sales Reports permission required"
        description="Your role does not include sales:reports in this organization. Request access from an Owner or Admin in Team & Permissions."
        actionLabel="Open Team & Permissions"
        onAction={() => onNavigate('team')}
      />
    );
  }

  if (!data) {
    return (
      <EmptyState
        icon={<BarChart3 size={22} />}
        title="Sales Reports ready"
        description="Report metrics will load once organization report telemetry is refreshed."
      />
    );
  }

  return (
    <div className="sos-sales-stack">
      <section className="sos-sales-two-col">
        <GlassCard className="sos-sales-panel">
          <div className="sos-sales-panel-head">
            <div>
              <h2 className="sos-h2">Pipeline Stage Conversion</h2>
              <p className="sub">Real-time breakdown across {data.organizationName}</p>
            </div>
            <Button variant="secondary" onClick={() => onNavigate('analytics')}>
              <Sparkles size={14} />
              Platform Analytics
            </Button>
          </div>
          <div className="sos-sales-stage-list">
            {data.stageConversionBreakdown.map((item) => (
              <div key={item.stageId} className="sos-sales-stage-row">
                <div>
                  <strong>{item.stageName}</strong>
                  <div className="sos-sales-cell-sub">{item.stageType}</div>
                </div>
                <div className="sos-sales-stage-meta sos-tabular">
                  <span>{item.dealCount} deals</span>
                  <span>{formatCurrencyCents(item.totalValueCents, data.currency)}</span>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="sos-sales-panel">
          <div className="sos-sales-panel-head">
            <div>
              <h2 className="sos-h2">Lead Source Attribution</h2>
              <p className="sub">Tracked conversion performance by acquisition channel</p>
            </div>
            <Button variant="secondary" onClick={() => onNavigate('documents')}>
              <FileText size={14} />
              Documents
            </Button>
          </div>
          <div className="sos-sales-stage-list">
            {data.leadSourceBreakdown.map((item) => (
              <div key={item.source} className="sos-sales-stage-row">
                <div>
                  <strong style={{ textTransform: 'capitalize' }}>{item.source}</strong>
                  <div className="sos-sales-cell-sub sos-tabular">
                    {item.convertedCount} converted
                  </div>
                </div>
                <div className="sos-sales-stage-meta sos-tabular">
                  <span>{item.count} leads</span>
                  <span>
                    {formatCurrencyCents(item.estimatedValueCents, data.currency)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      </section>
    </div>
  );
}
