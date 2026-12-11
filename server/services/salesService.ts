import { SPECIALIST_AGENT_DEFINITIONS } from '../lib/agents/registry.ts';
import {
  LEAD_SOURCES,
  SALES_SECTION_CATALOG,
  type SalesArchitectureResponse,
  type SalesCustomerRecord,
  type SalesFollowUpRecord,
  type SalesLeadRecord,
  type SalesMessageThreadRecord,
  type SalesOverviewResponse,
  type SalesPipelineResponse,
  type SalesPipelineStageSummary,
  type SalesPlatformConnectionHook,
  type SalesReportsResponse,
  type SalesSummaryMetrics,
  type SalesWorkspaceCapabilities,
} from '../lib/sales/types.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import { agentStore } from './agentStore.ts';
import { approvalStore } from './approvalStore.ts';
import { documentStore } from './documentStore.ts';
import { integrationStore } from './integrationStore.ts';
import { knowledgeStore } from './knowledgeStore.ts';
import { orchestratorStore } from './orchestratorStore.ts';
import { organizationStore, type OrganizationBundle } from './organizationStore.ts';
import { salesStore } from './salesStore.ts';
import { teamStore, type EffectiveMemberPermissions } from './teamStore.ts';
import { workflowStore } from './workflowStore.ts';

const SALES_ARCHITECTURE_VERSION = 'stage-01-foundation';

const SALES_FIRESTORE_COLLECTIONS = [
  '/organizations/{organizationId}/sales_customers/{customerId}',
  '/organizations/{organizationId}/sales_leads/{leadId}',
  '/organizations/{organizationId}/sales_pipeline_stages/{stageId}',
  '/organizations/{organizationId}/sales_deals/{dealId}',
  '/organizations/{organizationId}/sales_message_threads/{threadId}',
  '/organizations/{organizationId}/sales_message_threads/{threadId}/messages/{messageId}',
  '/organizations/{organizationId}/sales_followups/{followUpId}',
];

function buildCapabilities(
  resolved: EffectiveMemberPermissions
): SalesWorkspaceCapabilities {
  const has = (perm: EffectiveMemberPermissions['effectivePermissions'][number]) =>
    resolved.effectivePermissions.includes(perm);

  return {
    canView: has('sales:view'),
    canManage: has('sales:manage'),
    canViewReports: has('sales:reports'),
    canDelete: has('sales:delete'),
    effectiveRole: resolved.effectiveRole,
    rawRole: resolved.rawRole,
  };
}

function buildPlatformHooks(params: {
  organizationId: string;
  userId: string;
  bundle: OrganizationBundle;
  resolved: EffectiveMemberPermissions;
}): SalesPlatformConnectionHook[] {
  const { organizationId, userId, bundle, resolved } = params;
  const activeWorkflows = workflowStore
    .listWorkflows(organizationId)
    .filter((w) => w.status === 'active').length;
  const pendingApprovals = approvalStore.listRequests(organizationId, {
    status: 'pending',
  }).length;
  const connectedIntegrations = integrationStore
    .listMarketplace(organizationId)
    .filter((item) => item.connection.status === 'connected').length;
  const knowledgeSources = knowledgeStore.listSourcesForAnalytics(organizationId).length;
  const docCount = documentStore.listDocumentsForAnalytics(organizationId).length;
  const agentExecutions = agentStore.listOrgExecutionsForAnalytics(organizationId).length;
  const orchestratorRuns = resolved.effectivePermissions.includes('ai:chat')
    ? orchestratorStore.listTasks({ userId, organizationId }).length
    : 0;

  return [
    {
      id: 'company_workspace',
      label: 'Company Workspace & Multi-Tenancy',
      status: 'connected',
      summary: `Scoped strictly to ${bundle.organization.name} (${bundle.organization.plan} plan).`,
      targetRoute: '#workspace',
    },
    {
      id: 'rbac',
      label: 'Team & RBAC Access Control',
      status: 'connected',
      summary: `Role ${resolved.effectiveRole} with ${resolved.effectivePermissions.length} active permissions.`,
      targetRoute: '#team',
    },
    {
      id: 'ai_orchestrator',
      label: 'AI Orchestrator',
      status: 'connected',
      summary:
        orchestratorRuns > 0
          ? `${orchestratorRuns} orchestration runs available for sales research & outreach.`
          : 'Ready to plan multi-step customer research and deal preparation.',
      targetRoute: '#ai-workspace',
    },
    {
      id: 'specialist_agents',
      label: 'Specialist Agents',
      status: 'connected',
      summary: `${SPECIALIST_AGENT_DEFINITIONS.length} specialist agents registered (${agentExecutions} runs recorded).`,
      targetRoute: '#agents',
    },
    {
      id: 'workflow_engine',
      label: 'Workflow Engine',
      status: activeWorkflows > 0 ? 'connected' : 'available',
      summary:
        activeWorkflows > 0
          ? `${activeWorkflows} active workflow${activeWorkflows === 1 ? '' : 's'} ready for lead & follow-up triggers.`
          : 'No active workflows yet — trigger rules ready for Stage 11+ automation.',
      targetRoute: '#workflows',
    },
    {
      id: 'approvals',
      label: 'Human Approval Center',
      status: pendingApprovals > 0 ? 'attention' : 'connected',
      summary:
        pendingApprovals > 0
          ? `${pendingApprovals} approval request${pendingApprovals === 1 ? '' : 's'} pending review.`
          : 'Proposal, discount, and outbound message gates connected.',
      targetRoute: '#approvals',
    },
    {
      id: 'integrations',
      label: 'Integrations Hub',
      status: connectedIntegrations > 0 ? 'connected' : 'available',
      summary:
        connectedIntegrations > 0
          ? `${connectedIntegrations} external channel${connectedIntegrations === 1 ? '' : 's'} connected for sync.`
          : 'Connect Gmail, Slack, or Shopify to sync customer threads & orders.',
      targetRoute: '#integrations',
    },
    {
      id: 'knowledge_hub',
      label: 'Knowledge Hub',
      status: knowledgeSources > 0 ? 'connected' : 'available',
      summary:
        knowledgeSources > 0
          ? `${knowledgeSources} indexed knowledge source${knowledgeSources === 1 ? '' : 's'} available for sales grounding.`
          : 'Upload playbooks and pricing docs for AI-grounded outreach.',
      targetRoute: '#knowledge',
    },
    {
      id: 'documents',
      label: 'Document Intelligence',
      status: docCount > 0 ? 'connected' : 'available',
      summary:
        docCount > 0
          ? `${docCount} workspace document${docCount === 1 ? '' : 's'} ready to link to accounts & deals.`
          : 'Proposals, contracts, and invoices will attach cleanly to deals.',
      targetRoute: '#documents',
    },
  ];
}

function computeSummaryMetrics(params: {
  organizationId: string;
  currency: string;
}): SalesSummaryMetrics {
  const { organizationId, currency } = params;
  const customers = salesStore.listCustomers(organizationId);
  const leads = salesStore.listLeads(organizationId);
  const deals = salesStore.listDeals(organizationId);
  const threads = salesStore.listMessageThreads(organizationId);
  const followUps = salesStore.listFollowUps(organizationId);

  const openDeals = deals.filter((d) => d.status === 'open');
  const wonDeals = deals.filter((d) => d.status === 'won');
  const lostDeals = deals.filter((d) => d.status === 'lost');

  const openPipelineValueCents = openDeals.reduce((sum, d) => sum + d.valueCents, 0);
  const weightedPipelineValueCents = openDeals.reduce(
    (sum, d) => sum + Math.round((d.valueCents * d.probabilityPct) / 100),
    0
  );
  const wonRevenueCents = wonDeals.reduce((sum, d) => sum + d.valueCents, 0);

  return {
    totalCustomers: customers.length,
    activeCustomers: customers.filter(
      (c) => c.status === 'active' && c.lifecycleStage === 'active'
    ).length,
    totalLeads: leads.length,
    qualifiedLeads: leads.filter((l) => l.status === 'qualified').length,
    convertedLeads: leads.filter((l) => l.status === 'converted').length,
    openDeals: openDeals.length,
    wonDeals: wonDeals.length,
    lostDeals: lostDeals.length,
    openPipelineValueCents,
    weightedPipelineValueCents,
    wonRevenueCents,
    currency,
    openThreads: threads.filter(
      (t) => t.status === 'open' || t.status === 'awaiting_reply'
    ).length,
    pendingFollowUps: followUps.filter((f) => f.status === 'pending').length,
    overdueFollowUps: followUps.filter((f) => f.status === 'overdue').length,
  };
}

function resolveOrganizationSalesAccess(params: {
  organizationId: string;
  userId: string;
  requiredPermission?: 'sales:view' | 'sales:reports';
}) {
  assertValidTenantId(params.organizationId, 'organizationId');
  assertValidTenantId(params.userId, 'userId');

  const permission = params.requiredPermission || 'sales:view';
  const resolved = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    permission
  );
  const bundle = organizationStore.getOrganizationBundle(
    params.organizationId,
    params.userId
  );
  const currency = (bundle.profile.currency || 'USD').toUpperCase();

  return {
    resolved,
    bundle,
    currency,
    capabilities: buildCapabilities(resolved),
  };
}

export function getSalesArchitectureService(params: {
  organizationId: string;
  userId: string;
}): SalesArchitectureResponse {
  const access = resolveOrganizationSalesAccess(params);
  salesStore.ensureDefaultPipelineStages(params.organizationId, params.userId);

  return {
    organizationId: params.organizationId,
    organizationName: access.bundle.organization.name,
    architectureVersion: SALES_ARCHITECTURE_VERSION,
    tenantKey: 'organizationId',
    mainRoute: '#sales-customers',
    sections: SALES_SECTION_CATALOG,
    capabilities: access.capabilities,
    collections: SALES_FIRESTORE_COLLECTIONS,
    platformHooks: buildPlatformHooks({
      organizationId: params.organizationId,
      userId: params.userId,
      bundle: access.bundle,
      resolved: access.resolved,
    }),
  };
}

export function getSalesOverviewService(params: {
  organizationId: string;
  userId: string;
}): SalesOverviewResponse {
  const access = resolveOrganizationSalesAccess(params);
  const pipelineStages = salesStore.listPipelineStages(
    params.organizationId,
    params.userId
  );
  const summary = computeSummaryMetrics({
    organizationId: params.organizationId,
    currency: access.currency,
  });

  return {
    organizationId: params.organizationId,
    organizationName: access.bundle.organization.name,
    currency: access.currency,
    architectureVersion: SALES_ARCHITECTURE_VERSION,
    sections: SALES_SECTION_CATALOG,
    capabilities: access.capabilities,
    summary,
    pipelineStages,
    recentCustomers: salesStore.listCustomers(params.organizationId).slice(0, 5),
    recentLeads: salesStore.listLeads(params.organizationId).slice(0, 5),
    upcomingFollowUps: salesStore
      .listFollowUps(params.organizationId)
      .filter((item) => item.status === 'pending' || item.status === 'overdue')
      .slice(0, 5),
    platformHooks: buildPlatformHooks({
      organizationId: params.organizationId,
      userId: params.userId,
      bundle: access.bundle,
      resolved: access.resolved,
    }),
  };
}

export function listSalesCustomersService(params: {
  organizationId: string;
  userId: string;
  q?: string;
  status?: string;
}): {
  organizationId: string;
  currency: string;
  total: number;
  customers: SalesCustomerRecord[];
} {
  const access = resolveOrganizationSalesAccess(params);
  const customers = salesStore.listCustomers(params.organizationId, {
    q: params.q,
    status: params.status,
  });
  return {
    organizationId: params.organizationId,
    currency: access.currency,
    total: customers.length,
    customers,
  };
}

export function listSalesLeadsService(params: {
  organizationId: string;
  userId: string;
  q?: string;
  status?: string;
}): {
  organizationId: string;
  currency: string;
  total: number;
  leads: SalesLeadRecord[];
} {
  const access = resolveOrganizationSalesAccess(params);
  const leads = salesStore.listLeads(params.organizationId, {
    q: params.q,
    status: params.status,
  });
  return {
    organizationId: params.organizationId,
    currency: access.currency,
    total: leads.length,
    leads,
  };
}

export function getSalesPipelineService(params: {
  organizationId: string;
  userId: string;
  q?: string;
  status?: string;
}): SalesPipelineResponse {
  const access = resolveOrganizationSalesAccess(params);
  const stages = salesStore.listPipelineStages(params.organizationId, params.userId);
  const deals = salesStore.listDeals(params.organizationId, {
    q: params.q,
    status: params.status,
  });

  const stageSummaries: SalesPipelineStageSummary[] = stages.map((stage) => {
    const stageDeals = deals.filter((d) => d.stageId === stage.id);
    const totalValueCents = stageDeals.reduce((sum, d) => sum + d.valueCents, 0);
    const weightedValueCents = stageDeals.reduce(
      (sum, d) => sum + Math.round((d.valueCents * d.probabilityPct) / 100),
      0
    );
    return {
      stage,
      dealCount: stageDeals.length,
      totalValueCents,
      weightedValueCents,
      deals: stageDeals,
    };
  });

  const openDeals = deals.filter((d) => d.status === 'open');
  const wonDeals = deals.filter((d) => d.status === 'won');
  const lostDeals = deals.filter((d) => d.status === 'lost');

  return {
    organizationId: params.organizationId,
    currency: access.currency,
    stages: stageSummaries,
    totals: {
      openDeals: openDeals.length,
      openValueCents: openDeals.reduce((sum, d) => sum + d.valueCents, 0),
      weightedValueCents: openDeals.reduce(
        (sum, d) => sum + Math.round((d.valueCents * d.probabilityPct) / 100),
        0
      ),
      wonDeals: wonDeals.length,
      wonValueCents: wonDeals.reduce((sum, d) => sum + d.valueCents, 0),
      lostDeals: lostDeals.length,
    },
  };
}

export function listSalesThreadsService(params: {
  organizationId: string;
  userId: string;
  q?: string;
  status?: string;
}): {
  organizationId: string;
  total: number;
  threads: SalesMessageThreadRecord[];
} {
  resolveOrganizationSalesAccess(params);
  const threads = salesStore.listMessageThreads(params.organizationId, {
    q: params.q,
    status: params.status,
  });
  return {
    organizationId: params.organizationId,
    total: threads.length,
    threads,
  };
}

export function listSalesFollowUpsService(params: {
  organizationId: string;
  userId: string;
  q?: string;
  status?: string;
}): {
  organizationId: string;
  total: number;
  followUps: SalesFollowUpRecord[];
} {
  resolveOrganizationSalesAccess(params);
  const followUps = salesStore.listFollowUps(params.organizationId, {
    q: params.q,
    status: params.status,
  });
  return {
    organizationId: params.organizationId,
    total: followUps.length,
    followUps,
  };
}

export function getSalesReportsService(params: {
  organizationId: string;
  userId: string;
}): SalesReportsResponse {
  const access = resolveOrganizationSalesAccess({
    ...params,
    requiredPermission: 'sales:reports',
  });
  const leads = salesStore.listLeads(params.organizationId);
  const stages = salesStore.listPipelineStages(params.organizationId, params.userId);
  const deals = salesStore.listDeals(params.organizationId);
  const followUps = salesStore.listFollowUps(params.organizationId);

  const summary = computeSummaryMetrics({
    organizationId: params.organizationId,
    currency: access.currency,
  });

  const leadSourceBreakdown = LEAD_SOURCES.map((source) => {
    const matched = leads.filter((l) => l.source === source);
    return {
      source,
      count: matched.length,
      convertedCount: matched.filter((l) => l.status === 'converted').length,
      estimatedValueCents: matched.reduce((sum, l) => sum + l.estimatedValueCents, 0),
    };
  });

  const stageConversionBreakdown = stages.map((stage) => {
    const matched = deals.filter((d) => d.stageId === stage.id);
    return {
      stageId: stage.id,
      stageName: stage.name,
      stageType: stage.stageType,
      dealCount: matched.length,
      totalValueCents: matched.reduce((sum, d) => sum + d.valueCents, 0),
      weightedValueCents: matched.reduce(
        (sum, d) => sum + Math.round((d.valueCents * d.probabilityPct) / 100),
        0
      ),
    };
  });

  return {
    organizationId: params.organizationId,
    organizationName: access.bundle.organization.name,
    currency: access.currency,
    generatedAt: new Date().toISOString(),
    summary,
    leadSourceBreakdown,
    stageConversionBreakdown,
    followUpHealth: {
      total: followUps.length,
      pending: followUps.filter((f) => f.status === 'pending').length,
      completed: followUps.filter((f) => f.status === 'completed').length,
      overdue: followUps.filter((f) => f.status === 'overdue').length,
      cancelled: followUps.filter((f) => f.status === 'cancelled').length,
    },
  };
}
