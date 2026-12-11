import type {
  OrganizationRole,
  PermissionKey,
  PrimaryOrganizationRole,
} from './index';

export type SalesSectionId =
  | 'overview'
  | 'customers'
  | 'leads'
  | 'pipeline'
  | 'messages'
  | 'follow-ups'
  | 'reports';

export interface SalesSectionConfig {
  id: SalesSectionId;
  label: string;
  routePath: `#sales-customers/${SalesSectionId}`;
  description: string;
  stageOwner: string;
  requiredPermission?: PermissionKey;
}

export type CustomerLifecycleStage =
  | 'prospect'
  | 'active'
  | 'at_risk'
  | 'churned';

export type CustomerAccountTier = 'standard' | 'growth' | 'enterprise';
export type CustomerStatus = 'active' | 'archived';

export type LeadSource =
  | 'inbound'
  | 'outbound'
  | 'referral'
  | 'partner'
  | 'campaign'
  | 'integration'
  | 'manual';

export type LeadStatus =
  | 'new'
  | 'contacted'
  | 'qualified'
  | 'unqualified'
  | 'converted';

export type PipelineStageType = 'open' | 'won' | 'lost';
export type DealStatus = 'open' | 'won' | 'lost';

export type SalesMessageChannel =
  | 'internal'
  | 'email'
  | 'gmail'
  | 'slack'
  | 'sms'
  | 'whatsapp';

export type SalesThreadStatus =
  | 'open'
  | 'awaiting_reply'
  | 'resolved'
  | 'archived';

export type SalesFollowUpType =
  | 'call'
  | 'email'
  | 'meeting'
  | 'proposal'
  | 'check_in'
  | 'internal_review';

export type SalesFollowUpPriority = 'low' | 'medium' | 'high' | 'urgent';

export type SalesFollowUpStatus =
  | 'pending'
  | 'completed'
  | 'overdue'
  | 'cancelled';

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

export interface SalesSectionDescriptor {
  id: SalesSectionId;
  label: string;
  routePath: string;
  description: string;
  stageOwner: string;
}

export interface SalesOverviewResponse {
  organizationId: string;
  organizationName: string;
  currency: string;
  architectureVersion: string;
  sections: SalesSectionDescriptor[];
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
  sections: SalesSectionDescriptor[];
  capabilities: SalesWorkspaceCapabilities;
  collections: string[];
  platformHooks: SalesPlatformConnectionHook[];
}

export interface SalesCustomersListResponse {
  organizationId: string;
  currency: string;
  total: number;
  customers: SalesCustomerRecord[];
}

export interface SalesLeadsListResponse {
  organizationId: string;
  currency: string;
  total: number;
  leads: SalesLeadRecord[];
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

export interface SalesThreadsListResponse {
  organizationId: string;
  total: number;
  threads: SalesMessageThreadRecord[];
}

export interface SalesFollowUpsListResponse {
  organizationId: string;
  total: number;
  followUps: SalesFollowUpRecord[];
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
