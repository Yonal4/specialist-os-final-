import { z } from 'zod';
import type { OrganizationRole } from '../tenant.ts';

export const ANALYTICS_DATE_PRESETS = ['7d', '30d', '90d', 'all', 'custom'] as const;
export type AnalyticsDatePreset = (typeof ANALYTICS_DATE_PRESETS)[number];

export const USAGE_MODULES = [
  'ai_chat',
  'orchestrator',
  'specialist_agent',
  'document_intelligence',
  'workflow',
] as const;
export type UsageModule = (typeof USAGE_MODULES)[number];

export const ACTIVITY_CATEGORIES = [
  'ai',
  'orchestrator',
  'agents',
  'workflows',
  'documents',
  'knowledge',
  'approvals',
  'integrations',
  'billing',
  'sales',
] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

export const ACTIVITY_STATUSES = ['success', 'warning', 'error', 'info'] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export const SECURITY_AUDIT_CATEGORIES = [
  'rbac',
  'auth',
  'access_control',
  'governance',
  'integration_security',
  'data_lifecycle',
  'billing',
] as const;
export type SecurityAuditCategory = (typeof SECURITY_AUDIT_CATEGORIES)[number];

export const SECURITY_AUDIT_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type SecurityAuditSeverity = (typeof SECURITY_AUDIT_SEVERITIES)[number];

export const ANALYTICS_EXPORT_FORMATS = ['csv', 'json', 'markdown'] as const;
export type AnalyticsExportFormat = (typeof ANALYTICS_EXPORT_FORMATS)[number];

export const ANALYTICS_EXPORT_SCOPES = ['summary', 'activity', 'audit', 'full'] as const;
export type AnalyticsExportScope = (typeof ANALYTICS_EXPORT_SCOPES)[number];

export interface UsageEventRecord {
  id: string;
  organizationId: string;
  userId: string;
  module: UsageModule;
  sourceId: string;
  provider: string;
  model: string;
  status: 'success' | 'error' | 'timeout';
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  createdAt: string;
}

export interface ActivityEventRecord {
  id: string;
  organizationId: string;
  dedupeKey: string;
  category: ActivityCategory;
  eventType: string;
  status: ActivityStatus;
  actorUserId: string;
  actorEmail: string;
  title: string;
  summary: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface SecurityAuditLogRecord {
  id: string;
  organizationId: string;
  dedupeKey: string;
  category: SecurityAuditCategory;
  eventType: string;
  severity: SecurityAuditSeverity;
  actorUserId: string;
  actorEmail: string;
  actorRole: OrganizationRole | 'system';
  targetId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface ModelPricingEntry {
  model: string;
  label: string;
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

export interface AnalyticsDateRange {
  preset: AnalyticsDatePreset;
  startDate: string;
  endDate: string;
  startMs: number;
  endMs: number;
}

export interface DailyUsageBucket {
  date: string;
  label: string;
  aiRequests: number;
  aiTokens: number;
  estimatedCostUsd: number;
  orchestratorTasks: number;
  agentExecutions: number;
  workflowRuns: number;
  documentsProcessed: number;
  approvalsCreated: number;
}

export interface AiModelUsageBreakdown {
  model: string;
  provider: string;
  requests: number;
  successfulRequests: number;
  failedRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
}

export interface AiModuleUsageBreakdown {
  module: UsageModule;
  label: string;
  requests: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface AgentPerformanceItem {
  agentId: string;
  agentName: string;
  totalExecutions: number;
  completedExecutions: number;
  awaitingApprovalExecutions: number;
  failedExecutions: number;
  successRatePct: number;
  avgConfidenceScore: number;
  avgLatencyMs: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface WorkflowPerformanceItem {
  workflowId: string;
  workflowName: string;
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  awaitingApprovalRuns: number;
  cancelledRuns: number;
  successRatePct: number;
  avgCompletedSteps: number;
  totalRetries: number;
}

export interface AnalyticsOverviewResponse {
  organizationId: string;
  organizationName: string;
  dateRange: AnalyticsDateRange;
  generatedAt: string;
  canViewAudit: boolean;
  pricingSchedule: ModelPricingEntry[];
  summary: {
    totalAiRequests: number;
    totalTokens: number;
    estimatedCostUsd: number;
    totalTasks: number;
    completedTasks: number;
    taskCompletionRatePct: number;
    totalAgentExecutions: number;
    agentSuccessRatePct: number;
    totalWorkflowRuns: number;
    workflowSuccessRatePct: number;
    totalDocumentsProcessed: number;
    documentCompliancePassRatePct: number;
    totalApprovals: number;
    pendingApprovals: number;
    approvalRatePct: number;
    activeTeamMembers: number;
  };
  timeSeries: DailyUsageBucket[];
  aiUsage: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    timeoutRequests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
    byModel: AiModelUsageBreakdown[];
    byModule: AiModuleUsageBreakdown[];
  };
  tasks: {
    totalTasks: number;
    completedTasks: number;
    failedTasks: number;
    escalatedTasks: number;
    awaitingApprovalTasks: number;
    inProgressTasks: number;
    completionRatePct: number;
    escalationRatePct: number;
    avgStepsPerTask: number;
    avgConfidenceScore: number;
    byIntentCategory: Array<{ category: string; count: number }>;
  };
  agents: {
    totalExecutions: number;
    completedExecutions: number;
    awaitingApprovalExecutions: number;
    failedExecutions: number;
    successRatePct: number;
    avgConfidenceScore: number;
    avgLatencyMs: number;
    totalTokens: number;
    estimatedCostUsd: number;
    byAgent: AgentPerformanceItem[];
  };
  workflows: {
    totalWorkflows: number;
    activeWorkflows: number;
    totalRuns: number;
    completedRuns: number;
    failedRuns: number;
    awaitingApprovalRuns: number;
    pausedRuns: number;
    cancelledRuns: number;
    activeRuns: number;
    successRatePct: number;
    avgCompletedSteps: number;
    totalRetries: number;
    byWorkflow: WorkflowPerformanceItem[];
  };
  documents: {
    totalDocuments: number;
    completedDocuments: number;
    needsReviewDocuments: number;
    failedDocuments: number;
    processingOrQueuedDocuments: number;
    archivedDocuments: number;
    totalSizeBytes: number;
    totalExtractedFacts: number;
    totalWarnings: number;
    totalMissingFields: number;
    avgConfidenceScore: number;
    byCategory: Array<{ category: string; count: number }>;
    byComplianceStatus: Array<{ status: string; count: number }>;
    byExtractionMethod: Array<{ method: string; count: number }>;
  };
  approvals: {
    totalRequests: number;
    pendingCount: number;
    inReviewCount: number;
    changesRequestedCount: number;
    approvedCount: number;
    executedCount: number;
    executionFailedCount: number;
    rejectedCount: number;
    cancelledCount: number;
    approvalRatePct: number;
    avgResolutionMinutes: number;
    medianResolutionMinutes: number;
    byRiskLevel: Array<{ riskLevel: string; count: number }>;
    bySourceType: Array<{ sourceType: string; count: number }>;
  };
  integrations: {
    connectedCount: number;
    totalLogs: number;
    successfulActions: number;
    errorEvents: number;
    pendingApprovals: number;
  };
}

export interface PaginatedResponse<T> {
  organizationId: string;
  dateRange: AnalyticsDateRange;
  items: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export interface UsageEventsResponse extends PaginatedResponse<UsageEventRecord> {
  totals: {
    requests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
}

export interface ActivityFeedResponse extends PaginatedResponse<ActivityEventRecord> {
  facets: {
    categories: Array<{ category: ActivityCategory; count: number }>;
    statuses: Array<{ status: ActivityStatus; count: number }>;
  };
}

export interface SecurityAuditFeedResponse extends PaginatedResponse<SecurityAuditLogRecord> {
  facets: {
    categories: Array<{ category: SecurityAuditCategory; count: number }>;
    severities: Array<{ severity: SecurityAuditSeverity; count: number }>;
  };
}

export const analyticsDateFilterSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  preset: z.enum(ANALYTICS_DATE_PRESETS).optional().default('30d'),
  startDate: z.string().trim().max(40).optional(),
  endDate: z.string().trim().max(40).optional(),
});

export const analyticsUsageQuerySchema = analyticsDateFilterSchema.extend({
  module: z.enum([...USAGE_MODULES, 'all']).optional().default('all'),
  status: z.enum(['all', 'success', 'error', 'timeout']).optional().default('all'),
  q: z.string().trim().max(160).optional().default(''),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const activityFeedQuerySchema = analyticsDateFilterSchema.extend({
  category: z.enum([...ACTIVITY_CATEGORIES, 'all']).optional().default('all'),
  status: z.enum([...ACTIVITY_STATUSES, 'all']).optional().default('all'),
  actorUserId: z.string().trim().max(128).optional(),
  q: z.string().trim().max(160).optional().default(''),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const securityAuditQuerySchema = analyticsDateFilterSchema.extend({
  category: z.enum([...SECURITY_AUDIT_CATEGORIES, 'all']).optional().default('all'),
  severity: z.enum([...SECURITY_AUDIT_SEVERITIES, 'all']).optional().default('all'),
  actorUserId: z.string().trim().max(128).optional(),
  q: z.string().trim().max(160).optional().default(''),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const analyticsExportQuerySchema = analyticsDateFilterSchema.extend({
  format: z.enum(ANALYTICS_EXPORT_FORMATS).optional().default('csv'),
  scope: z.enum(ANALYTICS_EXPORT_SCOPES).optional().default('full'),
  q: z.string().trim().max(160).optional().default(''),
  category: z.string().trim().max(80).optional().default('all'),
});
