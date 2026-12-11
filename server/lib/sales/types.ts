import { z } from 'zod';
import type { OrganizationRole, PrimaryOrganizationRole } from '../tenant.ts';

export const SALES_SECTION_IDS = [
  'overview',
  'customers',
  'leads',
  'pipeline',
  'messages',
  'follow-ups',
  'reports',
] as const;

export type SalesSectionId = (typeof SALES_SECTION_IDS)[number];

export interface SalesSectionDescriptor {
  id: SalesSectionId;
  label: string;
  routePath: string;
  description: string;
  stageOwner: string;
}

export const SALES_SECTION_CATALOG: readonly SalesSectionDescriptor[] = [
  {
    id: 'overview',
    label: 'Overview',
    routePath: '#sales-customers/overview',
    description: 'Revenue health, customer metrics, pipeline value & upcoming follow-ups',
    stageOwner: 'Foundation & Reporting',
  },
  {
    id: 'customers',
    label: 'Customers',
    routePath: '#sales-customers/customers',
    description: 'Customer directory, account lifecycle, contact profiles & engagement history',
    stageOwner: 'Customer CRM Core',
  },
  {
    id: 'leads',
    label: 'Leads',
    routePath: '#sales-customers/leads',
    description: 'Lead capture, qualification scoring, ownership & customer conversion',
    stageOwner: 'Lead Management',
  },
  {
    id: 'pipeline',
    label: 'Sales Pipeline',
    routePath: '#sales-customers/pipeline',
    description: 'Deal stages, revenue forecasting, win probabilities & approval gates',
    stageOwner: 'Deal Pipeline',
  },
  {
    id: 'messages',
    label: 'Messages',
    routePath: '#sales-customers/messages',
    description: 'Customer communication threads synced with connected email and messaging tools',
    stageOwner: 'Omnichannel Messaging',
  },
  {
    id: 'follow-ups',
    label: 'Follow-ups',
    routePath: '#sales-customers/follow-ups',
    description: 'Scheduled tasks, outreach cadences & AI-assisted next-step reminders',
    stageOwner: 'Follow-up Automation',
  },
  {
    id: 'reports',
    label: 'Sales Reports',
    routePath: '#sales-customers/reports',
    description: 'Pipeline conversion, stage velocity, rep performance & exportable summaries',
    stageOwner: 'Sales Analytics',
  },
] as const;

export const CUSTOMER_LIFECYCLE_STAGES = [
  'prospect',
  'active',
  'at_risk',
  'churned',
] as const;
export type CustomerLifecycleStage = (typeof CUSTOMER_LIFECYCLE_STAGES)[number];

export const CUSTOMER_ACCOUNT_TIERS = ['standard', 'growth', 'enterprise'] as const;
export type CustomerAccountTier = (typeof CUSTOMER_ACCOUNT_TIERS)[number];

export const CUSTOMER_STATUSES = ['active', 'archived'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const LEAD_SOURCES = [
  'inbound',
  'outbound',
  'referral',
  'partner',
  'campaign',
  'integration',
  'manual',
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'unqualified',
  'converted',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const PIPELINE_STAGE_TYPES = ['open', 'won', 'lost'] as const;
export type PipelineStageType = (typeof PIPELINE_STAGE_TYPES)[number];

export const DEAL_STATUSES = ['open', 'won', 'lost'] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];

export const SALES_MESSAGE_CHANNELS = [
  'internal',
  'email',
  'gmail',
  'slack',
  'sms',
  'whatsapp',
] as const;
export type SalesMessageChannel = (typeof SALES_MESSAGE_CHANNELS)[number];

export const SALES_THREAD_STATUSES = [
  'open',
  'awaiting_reply',
  'resolved',
  'archived',
] as const;
export type SalesThreadStatus = (typeof SALES_THREAD_STATUSES)[number];

export const FOLLOWUP_TYPES = [
  'call',
  'email',
  'meeting',
  'proposal',
  'check_in',
  'internal_review',
] as const;
export type SalesFollowUpType = (typeof FOLLOWUP_TYPES)[number];

export const FOLLOWUP_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type SalesFollowUpPriority = (typeof FOLLOWUP_PRIORITIES)[number];

export const FOLLOWUP_STATUSES = [
  'pending',
  'completed',
  'overdue',
  'cancelled',
] as const;
export type SalesFollowUpStatus = (typeof FOLLOWUP_STATUSES)[number];

export interface SalesCustomerRecord {
  id: string;
  organizationId: string;
  name: string;
  companyName: string;
  email: string;
  phone: string;
  lifecycleStage: CustomerLifecycleStage;
  accountTier: CustomerAccountTier;
  industry: string;
  source: LeadSource;
  ownerUserId: string;
  tagsSummary: string;
  lifetimeValueCents: number;
  currency: string;
  status: CustomerStatus;
  notesSummary: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesLeadRecord {
  id: string;
  organizationId: string;
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  source: LeadSource;
  status: LeadStatus;
  score: number;
  estimatedValueCents: number;
  currency: string;
  assignedUserId: string;
  convertedCustomerId: string;
  notesSummary: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesPipelineStageRecord {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  orderIndex: number;
  probabilityPct: number;
  stageType: PipelineStageType;
  colorHex: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesDealRecord {
  id: string;
  organizationId: string;
  title: string;
  customerId: string;
  leadId: string;
  stageId: string;
  valueCents: number;
  currency: string;
  probabilityPct: number;
  status: DealStatus;
  expectedCloseDate: string;
  ownerUserId: string;
  linkedWorkflowRunId: string;
  linkedApprovalId: string;
  summary: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesMessageThreadRecord {
  id: string;
  organizationId: string;
  subject: string;
  channel: SalesMessageChannel;
  customerId: string;
  leadId: string;
  dealId: string;
  externalThreadId: string;
  status: SalesThreadStatus;
  assignedUserId: string;
  lastMessagePreview: string;
  messageCount: number;
  lastMessageAt: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesThreadMessageRecord {
  id: string;
  organizationId: string;
  threadId: string;
  direction: 'inbound' | 'outbound' | 'internal_note';
  senderUserId: string;
  senderLabel: string;
  body: string;
  createdAt: string;
}

export interface SalesFollowUpRecord {
  id: string;
  organizationId: string;
  title: string;
  description: string;
  followUpType: SalesFollowUpType;
  priority: SalesFollowUpPriority;
  status: SalesFollowUpStatus;
  dueAt: string;
  completedAt: string;
  customerId: string;
  leadId: string;
  dealId: string;
  assignedUserId: string;
  linkedWorkflowRunId: string;
  linkedAgentExecutionId: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesPlatformConnectionHook {
  id:
    | 'company_workspace'
    | 'rbac'
    | 'ai_orchestrator'
    | 'specialist_agents'
    | 'workflow_engine'
    | 'approvals'
    | 'integrations'
    | 'knowledge_hub'
    | 'documents';
  label: string;
  status: 'connected' | 'available' | 'attention';
  summary: string;
  targetRoute: string;
}

export interface SalesWorkspaceCapabilities {
  canView: boolean;
  canManage: boolean;
  canViewReports: boolean;
  canDelete: boolean;
  effectiveRole: PrimaryOrganizationRole;
  rawRole: OrganizationRole;
}

export interface SalesSummaryMetrics {
  totalCustomers: number;
  activeCustomers: number;
  totalLeads: number;
  qualifiedLeads: number;
  convertedLeads: number;
  openDeals: number;
  wonDeals: number;
  lostDeals: number;
  openPipelineValueCents: number;
  weightedPipelineValueCents: number;
  wonRevenueCents: number;
  currency: string;
  openThreads: number;
  pendingFollowUps: number;
  overdueFollowUps: number;
}

export interface SalesOverviewResponse {
  organizationId: string;
  organizationName: string;
  currency: string;
  architectureVersion: string;
  sections: readonly SalesSectionDescriptor[];
  capabilities: SalesWorkspaceCapabilities;
  summary: SalesSummaryMetrics;
  pipelineStages: SalesPipelineStageRecord[];
  recentCustomers: SalesCustomerRecord[];
  recentLeads: SalesLeadRecord[];
  upcomingFollowUps: SalesFollowUpRecord[];
  platformHooks: SalesPlatformConnectionHook[];
}

export interface SalesArchitectureResponse {
  organizationId: string;
  organizationName: string;
  architectureVersion: string;
  tenantKey: 'organizationId';
  mainRoute: '#sales-customers';
  sections: readonly SalesSectionDescriptor[];
  capabilities: SalesWorkspaceCapabilities;
  collections: string[];
  platformHooks: SalesPlatformConnectionHook[];
}

export interface SalesPipelineStageSummary {
  stage: SalesPipelineStageRecord;
  dealCount: number;
  totalValueCents: number;
  weightedValueCents: number;
  deals: SalesDealRecord[];
}

export interface SalesPipelineResponse {
  organizationId: string;
  currency: string;
  stages: SalesPipelineStageSummary[];
  totals: {
    openDeals: number;
    openValueCents: number;
    weightedValueCents: number;
    wonDeals: number;
    wonValueCents: number;
    lostDeals: number;
  };
}

export interface SalesReportsResponse {
  organizationId: string;
  organizationName: string;
  currency: string;
  generatedAt: string;
  summary: SalesSummaryMetrics;
  leadSourceBreakdown: Array<{
    source: LeadSource;
    count: number;
    convertedCount: number;
    estimatedValueCents: number;
  }>;
  stageConversionBreakdown: Array<{
    stageId: string;
    stageName: string;
    stageType: PipelineStageType;
    dealCount: number;
    totalValueCents: number;
    weightedValueCents: number;
  }>;
  followUpHealth: {
    total: number;
    pending: number;
    completed: number;
    overdue: number;
    cancelled: number;
  };
}

export const DEFAULT_PIPELINE_STAGE_BLUEPRINTS: Array<{
  slug: string;
  name: string;
  orderIndex: number;
  probabilityPct: number;
  stageType: PipelineStageType;
  colorHex: string;
}> = [
  {
    slug: 'qualification',
    name: 'Qualification',
    orderIndex: 0,
    probabilityPct: 15,
    stageType: 'open',
    colorHex: '#6366F1',
  },
  {
    slug: 'discovery',
    name: 'Discovery',
    orderIndex: 1,
    probabilityPct: 35,
    stageType: 'open',
    colorHex: '#3B82F6',
  },
  {
    slug: 'proposal',
    name: 'Proposal Sent',
    orderIndex: 2,
    probabilityPct: 60,
    stageType: 'open',
    colorHex: '#8B5CF6',
  },
  {
    slug: 'negotiation',
    name: 'Negotiation',
    orderIndex: 3,
    probabilityPct: 80,
    stageType: 'open',
    colorHex: '#F59E0B',
  },
  {
    slug: 'closed-won',
    name: 'Closed Won',
    orderIndex: 4,
    probabilityPct: 100,
    stageType: 'won',
    colorHex: '#10B981',
  },
  {
    slug: 'closed-lost',
    name: 'Closed Lost',
    orderIndex: 5,
    probabilityPct: 0,
    stageType: 'lost',
    colorHex: '#64748B',
  },
];

export const salesOrgQuerySchema = z.object({
  organizationId: z.string().trim().min(1, 'organizationId is required').max(128),
  q: z.string().trim().max(120).optional(),
  status: z.string().trim().max(40).optional(),
});
