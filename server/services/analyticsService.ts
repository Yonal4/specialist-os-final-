import { SPECIALIST_AGENT_DEFINITIONS } from '../lib/agents/registry.ts';
import {
  MODEL_PRICING_SCHEDULE,
  estimateModelCostUsd,
  roundUsd,
} from '../lib/analytics/pricing.ts';
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_STATUSES,
  SECURITY_AUDIT_CATEGORIES,
  SECURITY_AUDIT_SEVERITIES,
  type ActivityCategory,
  type ActivityEventRecord,
  type ActivityFeedResponse,
  type ActivityStatus,
  type AgentPerformanceItem,
  type AiModelUsageBreakdown,
  type AiModuleUsageBreakdown,
  type AnalyticsDatePreset,
  type AnalyticsDateRange,
  type AnalyticsExportFormat,
  type AnalyticsExportScope,
  type AnalyticsOverviewResponse,
  type DailyUsageBucket,
  type SecurityAuditCategory,
  type SecurityAuditFeedResponse,
  type SecurityAuditLogRecord,
  type SecurityAuditSeverity,
  type UsageEventRecord,
  type UsageEventsResponse,
  type UsageModule,
  type WorkflowPerformanceItem,
} from '../lib/analytics/types.ts';
import { ValidationError } from '../lib/errors.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import { agentStore } from './agentStore.ts';
import { analyticsStore } from './analyticsStore.ts';
import { approvalStore } from './approvalStore.ts';
import { conversationStore } from './conversationStore.ts';
import { documentStore } from './documentStore.ts';
import { integrationStore } from './integrationStore.ts';
import { knowledgeStore } from './knowledgeStore.ts';
import { orchestratorStore } from './orchestratorStore.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';
import { workflowStore } from './workflowStore.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const MODULE_LABELS: Record<UsageModule, string> = {
  ai_chat: 'AI Workspace Chat',
  orchestrator: 'AI Orchestrator',
  specialist_agent: 'Specialist Agents',
  document_intelligence: 'Document Intelligence',
  workflow: 'Workflows',
};

function formatUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatShortDayLabel(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[monthIdx] || parts[1]} ${day}`;
}

function parseUtcDayStart(dateStr: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ValidationError(`Invalid date format "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const ms = Date.parse(`${dateStr}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) {
    throw new ValidationError(`Invalid date "${dateStr}".`);
  }
  return ms;
}

function parseUtcDayEnd(dateStr: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ValidationError(`Invalid date format "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const ms = Date.parse(`${dateStr}T23:59:59.999Z`);
  if (!Number.isFinite(ms)) {
    throw new ValidationError(`Invalid date "${dateStr}".`);
  }
  return ms;
}

export function resolveDateRange(params: {
  preset?: AnalyticsDatePreset;
  startDate?: string;
  endDate?: string;
}): AnalyticsDateRange {
  const preset: AnalyticsDatePreset = params.preset || '30d';
  const now = new Date();
  const todayUtcKey = now.toISOString().slice(0, 10);
  const todayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const todayEndMs = todayStartMs + DAY_MS - 1;

  if (preset === 'custom') {
    if (!params.startDate || !params.endDate) {
      throw new ValidationError(
        'Both startDate and endDate (YYYY-MM-DD) are required when using a custom date range.'
      );
    }
    const startMs = parseUtcDayStart(params.startDate.trim());
    const endMs = parseUtcDayEnd(params.endDate.trim());
    if (startMs > endMs) {
      throw new ValidationError('startDate cannot be after endDate.');
    }
    return {
      preset: 'custom',
      startDate: params.startDate.trim(),
      endDate: params.endDate.trim(),
      startMs,
      endMs,
    };
  }

  if (preset === 'all') {
    return {
      preset: 'all',
      startDate: '',
      endDate: todayUtcKey,
      startMs: 0,
      endMs: todayEndMs,
    };
  }

  const days = preset === '7d' ? 7 : preset === '90d' ? 90 : 30;
  const startMs = todayStartMs - (days - 1) * DAY_MS;
  return {
    preset,
    startDate: formatUtcDateKey(startMs),
    endDate: todayUtcKey,
    startMs,
    endMs: todayEndMs,
  };
}

function isWithinDateRange(isoDate: string | undefined, range: AnalyticsDateRange): boolean {
  if (!isoDate) return false;
  const ms = new Date(isoDate).getTime();
  if (!Number.isFinite(ms)) return false;
  return ms >= range.startMs && ms <= range.endMs;
}

function pct(part: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return round1(sorted[mid]!);
  }
  return round1((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function sanitizeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function inferModuleFromConversationUsage(rec: {
  conversationId: string;
  messageId: string;
  provider: string;
}): UsageModule {
  if (rec.conversationId === 'document_intelligence') return 'document_intelligence';
  if (rec.messageId.startsWith('agex_')) return 'specialist_agent';
  if (rec.provider === 'gemini-orchestrator' || rec.conversationId === 'orchestrator_task') {
    return 'orchestrator';
  }
  return 'ai_chat';
}

/**
 * Deduplicates AI usage events across analyticsStore, conversationStore, and agentStore
 * so specialist executions and orchestrator turns are never double-counted.
 */
function collectDeduplicatedUsageEvents(
  organizationId: string,
  range: AnalyticsDateRange
): UsageEventRecord[] {
  const byKey = new Map<string, UsageEventRecord>();

  const primary = analyticsStore.listUsageEvents(organizationId);
  for (const ev of primary) {
    const key = `${ev.module}:${ev.sourceId}`;
    if (!byKey.has(key)) {
      byKey.set(key, ev);
    }
  }

  const convRecords = conversationStore.listUsageRecordsForOrganization(organizationId);
  for (const rec of convRecords) {
    const mod = inferModuleFromConversationUsage(rec);
    const sourceId = rec.messageId || rec.id;
    const key = `${mod}:${sourceId}`;
    if (byKey.has(key)) continue;

    const promptTokens = Math.max(0, Math.round(rec.promptTokens));
    const completionTokens = Math.max(0, Math.round(rec.completionTokens));
    const totalTokens = Math.max(promptTokens + completionTokens, Math.round(rec.totalTokens));
    const billablePrompt =
      totalTokens > promptTokens + completionTokens
        ? totalTokens - completionTokens
        : promptTokens;

    byKey.set(key, {
      id: rec.id,
      organizationId: rec.organizationId,
      userId: rec.userId,
      module: mod,
      sourceId,
      provider: rec.provider,
      model: rec.model,
      status: rec.status,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: estimateModelCostUsd({
        model: rec.model,
        provider: rec.provider,
        promptTokens: billablePrompt,
        completionTokens,
      }),
      latencyMs: rec.latencyMs,
      createdAt: rec.createdAt,
    });
  }

  const agentExecs = agentStore.listOrgExecutionsForAnalytics(organizationId);
  for (const ex of agentExecs) {
    const key = `specialist_agent:${ex.id}`;
    if (byKey.has(key)) continue;
    const promptTokens = Math.max(0, Math.round(ex.promptTokens));
    const completionTokens = Math.max(0, Math.round(ex.completionTokens));
    const totalTokens = Math.max(promptTokens + completionTokens, Math.round(ex.totalTokens));
    const billablePrompt =
      totalTokens > promptTokens + completionTokens
        ? totalTokens - completionTokens
        : promptTokens;

    byKey.set(key, {
      id: `usge_${ex.id}`,
      organizationId: ex.organizationId,
      userId: ex.userId,
      module: 'specialist_agent',
      sourceId: ex.id,
      provider: ex.provider,
      model: ex.model,
      status: ex.status === 'failed' ? 'error' : 'success',
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: estimateModelCostUsd({
        model: ex.model,
        provider: ex.provider,
        promptTokens: billablePrompt,
        completionTokens,
      }),
      latencyMs: ex.latencyMs,
      createdAt: ex.createdAt,
    });
  }

  return Array.from(byKey.values())
    .filter((ev) => isWithinDateRange(ev.createdAt, range))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function buildDailyTimeSeries(params: {
  range: AnalyticsDateRange;
  usageEvents: UsageEventRecord[];
  taskBundles: ReturnType<typeof orchestratorStore.listAllOrgTasksForAnalytics>;
  agentExecs: ReturnType<typeof agentStore.listOrgExecutionsForAnalytics>;
  workflowRuns: ReturnType<typeof workflowStore.listRuns>;
  documents: ReturnType<typeof documentStore.listDocumentsForAnalytics>;
  approvals: ReturnType<typeof approvalStore.listRequests>;
}): DailyUsageBucket[] {
  const { range } = params;
  let startMs = range.startMs;
  const endMs = range.endMs;

  if (range.preset === 'all') {
    const allDates = [
      ...params.usageEvents.map((e) => e.createdAt),
      ...params.taskBundles.map((t) => t.task.createdAt),
      ...params.agentExecs.map((a) => a.createdAt),
      ...params.workflowRuns.map((w) => w.createdAt),
      ...params.documents.map((d) => d.createdAt),
      ...params.approvals.map((ap) => ap.createdAt),
    ]
      .map((d) => new Date(d).getTime())
      .filter((ms) => Number.isFinite(ms));

    if (allDates.length === 0) {
      return [];
    }
    const minMs = Math.min(...allDates);
    const minDayStart = Date.UTC(
      new Date(minMs).getUTCFullYear(),
      new Date(minMs).getUTCMonth(),
      new Date(minMs).getUTCDate()
    );
    const maxAllowedStart = endMs - 89 * DAY_MS;
    startMs = Math.max(minDayStart, Date.UTC(
      new Date(maxAllowedStart).getUTCFullYear(),
      new Date(maxAllowedStart).getUTCMonth(),
      new Date(maxAllowedStart).getUTCDate()
    ));
  }

  // Cap custom chart window cleanly at 180 daily buckets so SVG stays crisp
  const maxStart = endMs - 179 * DAY_MS;
  if (startMs < maxStart) {
    startMs = Date.UTC(
      new Date(maxStart).getUTCFullYear(),
      new Date(maxStart).getUTCMonth(),
      new Date(maxStart).getUTCDate()
    );
  }

  const bucketMap = new Map<string, DailyUsageBucket>();
  for (let cursor = startMs; cursor <= endMs; cursor += DAY_MS) {
    const dateKey = formatUtcDateKey(cursor);
    if (!bucketMap.has(dateKey)) {
      bucketMap.set(dateKey, {
        date: dateKey,
        label: formatShortDayLabel(dateKey),
        aiRequests: 0,
        aiTokens: 0,
        estimatedCostUsd: 0,
        orchestratorTasks: 0,
        agentExecutions: 0,
        workflowRuns: 0,
        documentsProcessed: 0,
        approvalsCreated: 0,
      });
    }
  }

  for (const ev of params.usageEvents) {
    const b = bucketMap.get(ev.createdAt.slice(0, 10));
    if (b) {
      b.aiRequests += 1;
      b.aiTokens += ev.totalTokens;
      b.estimatedCostUsd = roundUsd(b.estimatedCostUsd + ev.estimatedCostUsd);
    }
  }
  for (const tb of params.taskBundles) {
    const b = bucketMap.get(tb.task.createdAt.slice(0, 10));
    if (b) b.orchestratorTasks += 1;
  }
  for (const ex of params.agentExecs) {
    const b = bucketMap.get(ex.createdAt.slice(0, 10));
    if (b) b.agentExecutions += 1;
  }
  for (const run of params.workflowRuns) {
    const b = bucketMap.get(run.createdAt.slice(0, 10));
    if (b) b.workflowRuns += 1;
  }
  for (const doc of params.documents) {
    const b = bucketMap.get(doc.createdAt.slice(0, 10));
    if (b) b.documentsProcessed += 1;
  }
  for (const ap of params.approvals) {
    const b = bucketMap.get(ap.createdAt.slice(0, 10));
    if (b) b.approvalsCreated += 1;
  }

  return Array.from(bucketMap.values());
}

export function getAnalyticsOverview(params: {
  organizationId: string;
  userId: string;
  preset?: AnalyticsDatePreset;
  startDate?: string;
  endDate?: string;
}): AnalyticsOverviewResponse {
  assertValidTenantId(params.organizationId, 'organizationId');
  assertValidTenantId(params.userId, 'userId');

  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'analytics:view',
    'You do not have "analytics:view" permission to access organization analytics.'
  );
  const canViewAudit = perms.effectivePermissions.includes('audit:view');

  const orgBundle = organizationStore.getOrganizationBundle(
    params.organizationId,
    params.userId
  );
  const dateRange = resolveDateRange({
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  // Collect real tenant-scoped records
  const usageEvents = collectDeduplicatedUsageEvents(params.organizationId, dateRange);

  const taskBundles = orchestratorStore
    .listAllOrgTasksForAnalytics(params.organizationId)
    .filter((tb) => isWithinDateRange(tb.task.createdAt, dateRange));

  const agentExecs = agentStore
    .listOrgExecutionsForAnalytics(params.organizationId)
    .filter((ex) => isWithinDateRange(ex.createdAt, dateRange));

  const allWorkflows = workflowStore.listWorkflows(params.organizationId);
  const workflowRuns = workflowStore
    .listRuns(params.organizationId)
    .filter((r) => isWithinDateRange(r.createdAt, dateRange));
  const workflowRunIds = new Set(workflowRuns.map((r) => r.id));
  const stepRuns = workflowStore
    .listStepRunsForOrg(params.organizationId)
    .filter((sr) => workflowRunIds.has(sr.runId));

  const documents = documentStore
    .listDocumentsForAnalytics(params.organizationId)
    .filter((d) => isWithinDateRange(d.createdAt, dateRange));

  const approvals = approvalStore
    .listRequests(params.organizationId)
    .filter((ap) => isWithinDateRange(ap.createdAt, dateRange));

  const marketplace = integrationStore.listMarketplace(params.organizationId);
  const integrationLogs = integrationStore
    .listLogs(params.organizationId)
    .filter((l) => isWithinDateRange(l.createdAt, dateRange));
  const integrationApprovals = integrationStore.listApprovals(params.organizationId);

  const memberships = organizationStore.listMemberships(
    params.organizationId,
    params.userId
  );
  const activeTeamMembers = memberships.filter((m) => m.status === 'active').length;

  // --- AI Usage Breakdown ---
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let estimatedCostUsd = 0;
  let successfulRequests = 0;
  let failedRequests = 0;
  let timeoutRequests = 0;
  let latencySum = 0;

  const modelMap = new Map<
    string,
    AiModelUsageBreakdown & { latencySum: number }
  >();
  const moduleMap = new Map<UsageModule, AiModuleUsageBreakdown>();

  for (const ev of usageEvents) {
    promptTokens += ev.promptTokens;
    completionTokens += ev.completionTokens;
    totalTokens += ev.totalTokens;
    estimatedCostUsd = roundUsd(estimatedCostUsd + ev.estimatedCostUsd);
    latencySum += ev.latencyMs;

    if (ev.status === 'success') successfulRequests += 1;
    else if (ev.status === 'timeout') timeoutRequests += 1;
    else failedRequests += 1;

    const modelKey = `${ev.provider}::${ev.model}`;
    const mEntry = modelMap.get(modelKey) || {
      model: ev.model,
      provider: ev.provider,
      requests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      avgLatencyMs: 0,
      latencySum: 0,
    };
    mEntry.requests += 1;
    if (ev.status === 'success') mEntry.successfulRequests += 1;
    else mEntry.failedRequests += 1;
    mEntry.promptTokens += ev.promptTokens;
    mEntry.completionTokens += ev.completionTokens;
    mEntry.totalTokens += ev.totalTokens;
    mEntry.estimatedCostUsd = roundUsd(mEntry.estimatedCostUsd + ev.estimatedCostUsd);
    mEntry.latencySum += ev.latencyMs;
    modelMap.set(modelKey, mEntry);

    const modEntry = moduleMap.get(ev.module) || {
      module: ev.module,
      label: MODULE_LABELS[ev.module] || ev.module,
      requests: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
    modEntry.requests += 1;
    modEntry.totalTokens += ev.totalTokens;
    modEntry.estimatedCostUsd = roundUsd(modEntry.estimatedCostUsd + ev.estimatedCostUsd);
    moduleMap.set(ev.module, modEntry);
  }

  const byModel: AiModelUsageBreakdown[] = Array.from(modelMap.values())
    .map(({ latencySum: lSum, ...rest }) => ({
      ...rest,
      avgLatencyMs: rest.requests > 0 ? Math.round(lSum / rest.requests) : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.requests - a.requests);

  const byModule: AiModuleUsageBreakdown[] = Array.from(moduleMap.values()).sort(
    (a, b) => b.totalTokens - a.totalTokens || b.requests - a.requests
  );

  // --- Orchestrator Task Metrics ---
  const totalTasks = taskBundles.length;
  const completedTasks = taskBundles.filter((b) => b.task.status === 'completed').length;
  const failedTasks = taskBundles.filter((b) => b.task.status === 'failed').length;
  const escalatedTasks = taskBundles.filter((b) => b.task.status === 'escalated').length;
  const awaitingApprovalTasks = taskBundles.filter(
    (b) => b.task.status === 'awaiting_approval'
  ).length;
  const inProgressTasks = taskBundles.filter(
    (b) =>
      b.task.status === 'queued' ||
      b.task.status === 'planning' ||
      b.task.status === 'executing'
  ).length;

  const taskStepsTotal = taskBundles.reduce((sum, b) => sum + b.task.totalSteps, 0);
  const taskConfidenceTotal = taskBundles.reduce(
    (sum, b) => sum + (b.task.confidenceScore || 0),
    0
  );
  const intentCategoryCounts = new Map<string, number>();
  for (const b of taskBundles) {
    const cat = b.task.intentCategory || 'general_advisory';
    intentCategoryCounts.set(cat, (intentCategoryCounts.get(cat) || 0) + 1);
  }
  const byIntentCategory = Array.from(intentCategoryCounts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  // --- Specialist Agent Metrics ---
  const totalAgentExecutions = agentExecs.length;
  const completedAgentExecs = agentExecs.filter((e) => e.status === 'completed').length;
  const awaitingApprovalAgentExecs = agentExecs.filter(
    (e) => e.status === 'awaiting_approval'
  ).length;
  const failedAgentExecs = agentExecs.filter((e) => e.status === 'failed').length;

  const agentCostMap = new Map<string, number>();
  for (const ev of usageEvents) {
    if (ev.module === 'specialist_agent') {
      agentCostMap.set(ev.sourceId, ev.estimatedCostUsd);
    }
  }

  let agentTokensTotal = 0;
  let agentCostTotal = 0;
  let agentLatencySum = 0;
  let agentConfidenceSum = 0;

  const agentPerfById = new Map<
    string,
    AgentPerformanceItem & { latencySum: number; confidenceSum: number }
  >();
  for (const def of SPECIALIST_AGENT_DEFINITIONS) {
    agentPerfById.set(def.id, {
      agentId: def.id,
      agentName: def.name,
      totalExecutions: 0,
      completedExecutions: 0,
      awaitingApprovalExecutions: 0,
      failedExecutions: 0,
      successRatePct: 0,
      avgConfidenceScore: 0,
      avgLatencyMs: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      latencySum: 0,
      confidenceSum: 0,
    });
  }

  for (const ex of agentExecs) {
    const item = agentPerfById.get(ex.agentId) || {
      agentId: ex.agentId,
      agentName: ex.agentName,
      totalExecutions: 0,
      completedExecutions: 0,
      awaitingApprovalExecutions: 0,
      failedExecutions: 0,
      successRatePct: 0,
      avgConfidenceScore: 0,
      avgLatencyMs: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      latencySum: 0,
      confidenceSum: 0,
    };

    const execCost =
      agentCostMap.get(ex.id) ??
      estimateModelCostUsd({
        model: ex.model,
        provider: ex.provider,
        promptTokens: ex.promptTokens,
        completionTokens: ex.completionTokens,
      });

    item.totalExecutions += 1;
    if (ex.status === 'completed') item.completedExecutions += 1;
    else if (ex.status === 'awaiting_approval') item.awaitingApprovalExecutions += 1;
    else if (ex.status === 'failed') item.failedExecutions += 1;

    item.totalTokens += ex.totalTokens;
    item.estimatedCostUsd = roundUsd(item.estimatedCostUsd + execCost);
    item.latencySum += ex.latencyMs;
    item.confidenceSum += ex.confidenceScore;

    agentTokensTotal += ex.totalTokens;
    agentCostTotal = roundUsd(agentCostTotal + execCost);
    agentLatencySum += ex.latencyMs;
    agentConfidenceSum += ex.confidenceScore;

    agentPerfById.set(ex.agentId, item);
  }

  const byAgent: AgentPerformanceItem[] = Array.from(agentPerfById.values())
    .map(({ latencySum: lSum, confidenceSum: cSum, ...rest }) => ({
      ...rest,
      successRatePct: pct(rest.completedExecutions, rest.totalExecutions),
      avgConfidenceScore:
        rest.totalExecutions > 0 ? round1(cSum / rest.totalExecutions) : 0,
      avgLatencyMs:
        rest.totalExecutions > 0 ? Math.round(lSum / rest.totalExecutions) : 0,
    }))
    .sort((a, b) => b.totalExecutions - a.totalExecutions);

  // --- Workflow Performance ---
  const totalWorkflows = allWorkflows.length;
  const activeWorkflows = allWorkflows.filter((w) => w.status === 'active').length;
  const totalRuns = workflowRuns.length;
  const completedRuns = workflowRuns.filter((r) => r.status === 'completed').length;
  const failedRuns = workflowRuns.filter((r) => r.status === 'failed').length;
  const awaitingApprovalRuns = workflowRuns.filter(
    (r) => r.status === 'awaiting_approval'
  ).length;
  const pausedRuns = workflowRuns.filter((r) => r.status === 'paused').length;
  const cancelledRuns = workflowRuns.filter((r) => r.status === 'cancelled').length;
  const activeRuns = workflowRuns.filter(
    (r) => r.status === 'queued' || r.status === 'running'
  ).length;

  const totalCompletedSteps = workflowRuns.reduce(
    (sum, r) => sum + r.completedStepCount,
    0
  );
  const retriesByRun = new Map<string, number>();
  let totalRetries = 0;
  for (const sr of stepRuns) {
    const retries = Math.max(0, (sr.attemptCount || 1) - 1);
    if (retries > 0) {
      totalRetries += retries;
      retriesByRun.set(sr.runId, (retriesByRun.get(sr.runId) || 0) + retries);
    }
  }

  const wfPerfMap = new Map<
    string,
    WorkflowPerformanceItem & { stepsSum: number }
  >();
  for (const wf of allWorkflows) {
    wfPerfMap.set(wf.id, {
      workflowId: wf.id,
      workflowName: wf.name,
      totalRuns: 0,
      completedRuns: 0,
      failedRuns: 0,
      awaitingApprovalRuns: 0,
      cancelledRuns: 0,
      successRatePct: 0,
      avgCompletedSteps: 0,
      totalRetries: 0,
      stepsSum: 0,
    });
  }
  for (const run of workflowRuns) {
    const entry = wfPerfMap.get(run.workflowId) || {
      workflowId: run.workflowId,
      workflowName: run.workflowName,
      totalRuns: 0,
      completedRuns: 0,
      failedRuns: 0,
      awaitingApprovalRuns: 0,
      cancelledRuns: 0,
      successRatePct: 0,
      avgCompletedSteps: 0,
      totalRetries: 0,
      stepsSum: 0,
    };
    entry.totalRuns += 1;
    if (run.status === 'completed') entry.completedRuns += 1;
    else if (run.status === 'failed') entry.failedRuns += 1;
    else if (run.status === 'awaiting_approval') entry.awaitingApprovalRuns += 1;
    else if (run.status === 'cancelled') entry.cancelledRuns += 1;
    entry.stepsSum += run.completedStepCount;
    entry.totalRetries += retriesByRun.get(run.id) || 0;
    wfPerfMap.set(run.workflowId, entry);
  }

  const byWorkflow: WorkflowPerformanceItem[] = Array.from(wfPerfMap.values())
    .map(({ stepsSum, ...rest }) => ({
      ...rest,
      successRatePct: pct(rest.completedRuns, rest.totalRuns),
      avgCompletedSteps: rest.totalRuns > 0 ? round1(stepsSum / rest.totalRuns) : 0,
    }))
    .sort((a, b) => b.totalRuns - a.totalRuns || a.workflowName.localeCompare(b.workflowName));

  // --- Document Processing Statistics ---
  const totalDocuments = documents.length;
  const completedDocuments = documents.filter((d) => d.status === 'completed').length;
  const needsReviewDocuments = documents.filter((d) => d.status === 'needs_review').length;
  const failedDocuments = documents.filter((d) => d.status === 'failed').length;
  const processingOrQueuedDocuments = documents.filter(
    (d) => d.status === 'queued' || d.status === 'processing'
  ).length;
  const archivedDocuments = documents.filter((d) => d.status === 'archived').length;

  let totalSizeBytes = 0;
  let totalExtractedFacts = 0;
  let totalWarnings = 0;
  let totalMissingFields = 0;
  let docConfSum = 0;
  let docConfCount = 0;
  let docCompliancePassed = 0;
  let docComplianceEvaluated = 0;

  const docCategoryMap = new Map<string, number>();
  const docComplianceMap = new Map<string, number>();
  const docMethodMap = new Map<string, number>();

  for (const doc of documents) {
    totalSizeBytes += doc.sizeBytes || 0;
    totalExtractedFacts += doc.extractedFacts?.length || 0;
    totalMissingFields += doc.missingInformation?.length || 0;
    totalWarnings += doc.validationResult?.warnings?.length || 0;

    if (doc.aiAnalysis && typeof doc.aiAnalysis.overallConfidence === 'number') {
      docConfSum += doc.aiAnalysis.overallConfidence;
      docConfCount += 1;
    }

    const cat = doc.category || 'general';
    docCategoryMap.set(cat, (docCategoryMap.get(cat) || 0) + 1);

    const compStatus = doc.validationResult?.complianceStatus || 'not_applicable';
    docComplianceMap.set(compStatus, (docComplianceMap.get(compStatus) || 0) + 1);
    if (
      (doc.status === 'completed' || doc.status === 'needs_review') &&
      doc.validationResult
    ) {
      docComplianceEvaluated += 1;
      if (doc.validationResult.complianceStatus === 'verified_with_evidence') {
        docCompliancePassed += 1;
      }
    }

    const method = doc.extractionMethod || 'none';
    docMethodMap.set(method, (docMethodMap.get(method) || 0) + 1);
  }

  // --- Approval Statistics ---
  const totalRequests = approvals.length;
  const pendingCount = approvals.filter((a) => a.status === 'pending').length;
  const inReviewCount = approvals.filter((a) => a.status === 'in_review').length;
  const changesRequestedCount = approvals.filter(
    (a) => a.status === 'changes_requested'
  ).length;
  const approvedCount = approvals.filter((a) => a.status === 'approved').length;
  const executedCount = approvals.filter((a) => a.status === 'executed').length;
  const executionFailedCount = approvals.filter(
    (a) => a.status === 'execution_failed'
  ).length;
  const rejectedCount = approvals.filter((a) => a.status === 'rejected').length;
  const cancelledCount = approvals.filter((a) => a.status === 'cancelled').length;

  const approvedTotal = approvedCount + executedCount + executionFailedCount;
  const decidedTotal = approvedTotal + rejectedCount;

  const terminalApprovalDurationsMin: number[] = [];
  const riskCounts = new Map<string, number>();
  const sourceTypeCounts = new Map<string, number>();

  for (const ap of approvals) {
    riskCounts.set(ap.riskLevel, (riskCounts.get(ap.riskLevel) || 0) + 1);
    sourceTypeCounts.set(ap.sourceType, (sourceTypeCounts.get(ap.sourceType) || 0) + 1);

    if (
      ap.status === 'approved' ||
      ap.status === 'executed' ||
      ap.status === 'execution_failed' ||
      ap.status === 'rejected' ||
      ap.status === 'cancelled'
    ) {
      const startMs = new Date(ap.createdAt).getTime();
      const endMs = new Date(ap.updatedAt).getTime();
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
        terminalApprovalDurationsMin.push((endMs - startMs) / 60_000);
      }
    }
  }

  const avgResolutionMinutes =
    terminalApprovalDurationsMin.length > 0
      ? round1(
          terminalApprovalDurationsMin.reduce((s, v) => s + v, 0) /
            terminalApprovalDurationsMin.length
        )
      : 0;

  // --- Integrations ---
  const connectedCount = marketplace.filter(
    (m) => m.connection.status === 'connected'
  ).length;
  const successfulActions = integrationLogs.filter(
    (l) =>
      l.status === 'success' &&
      (l.eventType === 'action_executed' || l.eventType === 'webhook_received')
  ).length;
  const errorEvents = integrationLogs.filter((l) => l.status === 'error').length;
  const pendingIntegrationApprovals = integrationApprovals.filter(
    (a) => a.status === 'pending'
  ).length;

  const timeSeries = buildDailyTimeSeries({
    range: dateRange,
    usageEvents,
    taskBundles,
    agentExecs,
    workflowRuns,
    documents,
    approvals,
  });

  const taskCompletionRatePct = pct(completedTasks, totalTasks);
  const agentSuccessRatePct = pct(completedAgentExecs, totalAgentExecutions);
  const workflowSuccessRatePct = pct(completedRuns, totalRuns);
  const documentCompliancePassRatePct = pct(
    docCompliancePassed,
    docComplianceEvaluated
  );
  const approvalRatePct = pct(approvedTotal, decidedTotal);
  const openApprovals = pendingCount + inReviewCount + changesRequestedCount;

  return {
    organizationId: params.organizationId,
    organizationName: orgBundle.organization.name,
    dateRange,
    generatedAt: new Date().toISOString(),
    canViewAudit,
    pricingSchedule: MODEL_PRICING_SCHEDULE,
    summary: {
      totalAiRequests: usageEvents.length,
      totalTokens,
      estimatedCostUsd,
      totalTasks,
      completedTasks,
      taskCompletionRatePct,
      totalAgentExecutions,
      agentSuccessRatePct,
      totalWorkflowRuns: totalRuns,
      workflowSuccessRatePct,
      totalDocumentsProcessed: completedDocuments + needsReviewDocuments,
      documentCompliancePassRatePct,
      totalApprovals: totalRequests,
      pendingApprovals: openApprovals,
      approvalRatePct,
      activeTeamMembers,
    },
    timeSeries,
    aiUsage: {
      totalRequests: usageEvents.length,
      successfulRequests,
      failedRequests,
      timeoutRequests,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd,
      avgLatencyMs: usageEvents.length > 0 ? Math.round(latencySum / usageEvents.length) : 0,
      byModel,
      byModule,
    },
    tasks: {
      totalTasks,
      completedTasks,
      failedTasks,
      escalatedTasks,
      awaitingApprovalTasks,
      inProgressTasks,
      completionRatePct: taskCompletionRatePct,
      escalationRatePct: pct(escalatedTasks + awaitingApprovalTasks, totalTasks),
      avgStepsPerTask: totalTasks > 0 ? round1(taskStepsTotal / totalTasks) : 0,
      avgConfidenceScore:
        totalTasks > 0 ? round1(taskConfidenceTotal / totalTasks) : 0,
      byIntentCategory,
    },
    agents: {
      totalExecutions: totalAgentExecutions,
      completedExecutions: completedAgentExecs,
      awaitingApprovalExecutions: awaitingApprovalAgentExecs,
      failedExecutions: failedAgentExecs,
      successRatePct: agentSuccessRatePct,
      avgConfidenceScore:
        totalAgentExecutions > 0
          ? round1(agentConfidenceSum / totalAgentExecutions)
          : 0,
      avgLatencyMs:
        totalAgentExecutions > 0
          ? Math.round(agentLatencySum / totalAgentExecutions)
          : 0,
      totalTokens: agentTokensTotal,
      estimatedCostUsd: agentCostTotal,
      byAgent,
    },
    workflows: {
      totalWorkflows,
      activeWorkflows,
      totalRuns,
      completedRuns,
      failedRuns,
      awaitingApprovalRuns,
      pausedRuns,
      cancelledRuns,
      activeRuns,
      successRatePct: workflowSuccessRatePct,
      avgCompletedSteps: totalRuns > 0 ? round1(totalCompletedSteps / totalRuns) : 0,
      totalRetries,
      byWorkflow,
    },
    documents: {
      totalDocuments,
      completedDocuments,
      needsReviewDocuments,
      failedDocuments,
      processingOrQueuedDocuments,
      archivedDocuments,
      totalSizeBytes,
      totalExtractedFacts,
      totalWarnings,
      totalMissingFields,
      avgConfidenceScore: docConfCount > 0 ? round1(docConfSum / docConfCount) : 0,
      byCategory: Array.from(docCategoryMap.entries())
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
      byComplianceStatus: Array.from(docComplianceMap.entries())
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count),
      byExtractionMethod: Array.from(docMethodMap.entries())
        .map(([method, count]) => ({ method, count }))
        .sort((a, b) => b.count - a.count),
    },
    approvals: {
      totalRequests,
      pendingCount,
      inReviewCount,
      changesRequestedCount,
      approvedCount,
      executedCount,
      executionFailedCount,
      rejectedCount,
      cancelledCount,
      approvalRatePct,
      avgResolutionMinutes,
      medianResolutionMinutes: median(terminalApprovalDurationsMin),
      byRiskLevel: Array.from(riskCounts.entries())
        .map(([riskLevel, count]) => ({ riskLevel, count }))
        .sort((a, b) => b.count - a.count),
      bySourceType: Array.from(sourceTypeCounts.entries())
        .map(([sourceType, count]) => ({ sourceType, count }))
        .sort((a, b) => b.count - a.count),
    },
    integrations: {
      connectedCount,
      totalLogs: integrationLogs.length,
      successfulActions,
      errorEvents,
      pendingApprovals: pendingIntegrationApprovals,
    },
  };
}

export function listUsageEventsService(params: {
  organizationId: string;
  userId: string;
  preset?: AnalyticsDatePreset;
  startDate?: string;
  endDate?: string;
  module?: UsageModule | 'all';
  status?: 'all' | 'success' | 'error' | 'timeout';
  q?: string;
  page?: number;
  limit?: number;
}): UsageEventsResponse {
  assertValidTenantId(params.organizationId, 'organizationId');
  assertValidTenantId(params.userId, 'userId');

  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'analytics:view',
    'You do not have "analytics:view" permission to access usage metrics.'
  );

  const dateRange = resolveDateRange({
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const qLower = (params.q || '').trim().toLowerCase();
  const filtered = collectDeduplicatedUsageEvents(params.organizationId, dateRange).filter(
    (ev) => {
      if (params.module && params.module !== 'all' && ev.module !== params.module) {
        return false;
      }
      if (params.status && params.status !== 'all' && ev.status !== params.status) {
        return false;
      }
      if (qLower) {
        const ident = teamStore.resolveUserIdentity(ev.userId);
        const hay = `${ev.model} ${ev.provider} ${ev.module} ${ev.sourceId} ${ev.userId} ${ident.email}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    }
  );

  const totals = filtered.reduce(
    (acc, ev) => {
      acc.requests += 1;
      acc.promptTokens += ev.promptTokens;
      acc.completionTokens += ev.completionTokens;
      acc.totalTokens += ev.totalTokens;
      acc.estimatedCostUsd = roundUsd(acc.estimatedCostUsd + ev.estimatedCostUsd);
      return acc;
    },
    {
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    }
  );

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;

  return {
    organizationId: params.organizationId,
    dateRange,
    totals,
    items: filtered.slice(offset, offset + limit),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasMore: offset + limit < total,
    },
  };
}

function collectOperationalActivityEvents(
  organizationId: string
): ActivityEventRecord[] {
  const byDedupe = new Map<string, ActivityEventRecord>();

  const add = (rec: ActivityEventRecord) => {
    const key = rec.dedupeKey || rec.id;
    if (byDedupe.has(key)) return;
    const actorEmail =
      rec.actorEmail ||
      (rec.actorUserId && rec.actorUserId !== 'system'
        ? teamStore.resolveUserIdentity(rec.actorUserId).email
        : '');
    byDedupe.set(key, { ...rec, actorEmail });
  };

  for (const ev of analyticsStore.listActivityEvents(organizationId)) {
    add(ev);
  }

  // Backfill historical domain operational records safely without pulling security/audit logs
  for (const rec of conversationStore.listUsageRecordsForOrganization(organizationId)) {
    const mod = inferModuleFromConversationUsage(rec);
    if (mod !== 'ai_chat') continue;
    add({
      id: `act_hist_${rec.id}`,
      organizationId,
      dedupeKey: `ai_msg:${rec.id}`,
      category: 'ai',
      eventType: rec.status === 'success' ? 'ai_chat_completed' : 'ai_chat_failed',
      status: rec.status === 'success' ? 'success' : 'error',
      actorUserId: rec.userId,
      actorEmail: '',
      title: `AI response ${rec.status === 'success' ? 'generated' : rec.status} (${rec.model})`,
      summary: `${rec.totalTokens.toLocaleString()} tokens · ${rec.latencyMs}ms`,
      resourceType: 'conversation',
      resourceId: rec.conversationId,
      metadata: {
        model: rec.model,
        totalTokens: rec.totalTokens,
        latencyMs: rec.latencyMs,
      },
      createdAt: rec.createdAt,
    });
  }

  for (const ex of agentStore.listOrgExecutionsForAnalytics(organizationId)) {
    add({
      id: `act_hist_${ex.id}`,
      organizationId,
      dedupeKey: `agent_exec:${ex.id}`,
      category: 'agents',
      eventType: `agent_execution_${ex.status}`,
      status:
        ex.status === 'failed'
          ? 'error'
          : ex.status === 'awaiting_approval'
            ? 'warning'
            : 'success',
      actorUserId: ex.userId,
      actorEmail: '',
      title: `${ex.agentName}: ${ex.status.replace(/_/g, ' ')}`,
      summary:
        ex.status === 'failed'
          ? ex.errorMessage || 'Specialist agent execution failed.'
          : `${ex.confidenceScore}% confidence · ${ex.totalTokens.toLocaleString()} tokens`,
      resourceType: 'agent_execution',
      resourceId: ex.id,
      metadata: { agentId: ex.agentId, totalTokens: ex.totalTokens },
      createdAt: ex.createdAt,
    });
  }

  for (const wfEntry of workflowStore.listAuditLogsForOrg(organizationId)) {
    add({
      id: `act_hist_${wfEntry.id}`,
      organizationId,
      dedupeKey: `wf_aud:${wfEntry.id}`,
      category: 'workflows',
      eventType: `workflow_${wfEntry.eventType}`,
      status:
        wfEntry.eventType === 'run_failed' || wfEntry.eventType === 'step_failed'
          ? 'error'
          : wfEntry.eventType === 'run_paused' ||
              wfEntry.eventType === 'run_cancelled' ||
              wfEntry.eventType === 'approval_requested' ||
              wfEntry.eventType === 'approval_rejected'
            ? 'warning'
            : 'success',
      actorUserId: wfEntry.actorId,
      actorEmail: '',
      title: `Workflow: ${wfEntry.eventType.replace(/_/g, ' ')}`,
      summary: wfEntry.message,
      resourceType: 'workflow_run',
      resourceId: wfEntry.runId,
      metadata: { workflowId: wfEntry.workflowId, stepId: wfEntry.stepId },
      createdAt: wfEntry.createdAt,
    });
  }

  for (const apEntry of approvalStore.listAuditHistoryForOrg(organizationId)) {
    add({
      id: `act_hist_${apEntry.id}`,
      organizationId,
      dedupeKey: `appr_aud:${apEntry.id}`,
      category: 'approvals',
      eventType: `approval_${apEntry.eventType}`,
      status:
        apEntry.eventType === 'execution_failed'
          ? 'error'
          : apEntry.eventType === 'rejected' ||
              apEntry.eventType === 'changes_requested' ||
              apEntry.eventType === 'created'
            ? 'warning'
            : 'success',
      actorUserId: apEntry.actorId,
      actorEmail: apEntry.actorEmail,
      title: `${apEntry.title} · ${apEntry.eventType.replace(/_/g, ' ')}`,
      summary: apEntry.note || `${apEntry.fromStatus} -> ${apEntry.toStatus}`,
      resourceType: 'approval',
      resourceId: apEntry.approvalId,
      metadata: {
        fromStatus: apEntry.fromStatus,
        toStatus: apEntry.toStatus,
        riskLevel: apEntry.riskLevel,
      },
      createdAt: apEntry.createdAt,
    });
  }

  for (const ilog of integrationStore.listLogs(organizationId)) {
    if (
      ilog.eventType === 'connected' ||
      ilog.eventType === 'disconnected' ||
      ilog.eventType === 'token_expired' ||
      ilog.eventType === 'token_refreshed'
    ) {
      continue;
    }
    add({
      id: `act_hist_${ilog.id}`,
      organizationId,
      dedupeKey: `ilog_op:${ilog.id}`,
      category: 'integrations',
      eventType: `integration_${ilog.eventType}`,
      status: ilog.status,
      actorUserId: ilog.actorUserId,
      actorEmail: '',
      title: `Integration (${ilog.providerId}): ${ilog.eventType.replace(/_/g, ' ')}`,
      summary: ilog.message,
      resourceType: 'integration',
      resourceId: ilog.providerId,
      createdAt: ilog.createdAt,
    });
  }

  for (const doc of documentStore.listDocumentsForAnalytics(organizationId)) {
    if (doc.status === 'completed' || doc.status === 'needs_review') {
      add({
        id: `act_hist_doc_${doc.id}`,
        organizationId,
        dedupeKey: `doc_hist:${doc.id}`,
        category: 'documents',
        eventType:
          doc.status === 'needs_review' ? 'document_needs_review' : 'document_processed',
        status: doc.status === 'needs_review' ? 'warning' : 'success',
        actorUserId: doc.updatedBy || doc.uploadedBy,
        actorEmail: '',
        title: `Analyzed document: ${doc.title}`,
        summary: `${doc.extractedFacts.length} facts extracted`,
        resourceType: 'document',
        resourceId: doc.id,
        createdAt: doc.updatedAt || doc.createdAt,
      });
    }
  }

  for (const src of knowledgeStore.listSourcesForAnalytics(organizationId)) {
    add({
      id: `act_hist_ksrc_${src.id}`,
      organizationId,
      dedupeKey: `ksrc_up:${src.id}`,
      category: 'knowledge',
      eventType: 'knowledge_source_uploaded',
      status: src.processingStatus === 'failed' ? 'error' : 'success',
      actorUserId: src.uploadedBy,
      actorEmail: '',
      title: `Knowledge source: ${src.title}`,
      summary: `${src.fileName} (${src.processingStatus})`,
      resourceType: 'knowledge_source',
      resourceId: src.id,
      createdAt: src.createdAt,
    });
  }

  return Array.from(byDedupe.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function getOperationalActivityService(params: {
  organizationId: string;
  userId: string;
  preset?: AnalyticsDatePreset;
  startDate?: string;
  endDate?: string;
  category?: ActivityCategory | 'all';
  status?: ActivityStatus | 'all';
  actorUserId?: string;
  q?: string;
  page?: number;
  limit?: number;
}): ActivityFeedResponse {
  assertValidTenantId(params.organizationId, 'organizationId');
  assertValidTenantId(params.userId, 'userId');

  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'analytics:view',
    'You do not have "analytics:view" permission to inspect workspace activity.'
  );

  const dateRange = resolveDateRange({
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const inRange = collectOperationalActivityEvents(params.organizationId).filter((ev) =>
    isWithinDateRange(ev.createdAt, dateRange)
  );

  const categoryCounts = new Map<ActivityCategory, number>();
  const statusCounts = new Map<ActivityStatus, number>();
  for (const cat of ACTIVITY_CATEGORIES) categoryCounts.set(cat, 0);
  for (const st of ACTIVITY_STATUSES) statusCounts.set(st, 0);
  for (const ev of inRange) {
    categoryCounts.set(ev.category, (categoryCounts.get(ev.category) || 0) + 1);
    statusCounts.set(ev.status, (statusCounts.get(ev.status) || 0) + 1);
  }

  const qLower = (params.q || '').trim().toLowerCase();
  const actorFilter = (params.actorUserId || '').trim();

  const filtered = inRange.filter((ev) => {
    if (params.category && params.category !== 'all' && ev.category !== params.category) {
      return false;
    }
    if (params.status && params.status !== 'all' && ev.status !== params.status) {
      return false;
    }
    if (actorFilter && actorFilter !== 'all' && ev.actorUserId !== actorFilter) {
      return false;
    }
    if (qLower) {
      const hay = `${ev.title} ${ev.summary} ${ev.eventType} ${ev.category} ${ev.actorEmail} ${ev.actorUserId} ${ev.resourceType} ${ev.resourceId}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;

  return {
    organizationId: params.organizationId,
    dateRange,
    items: filtered.slice(offset, offset + limit),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasMore: offset + limit < total,
    },
    facets: {
      categories: ACTIVITY_CATEGORIES.map((category) => ({
        category,
        count: categoryCounts.get(category) || 0,
      })),
      statuses: ACTIVITY_STATUSES.map((status) => ({
        status,
        count: statusCounts.get(status) || 0,
      })),
    },
  };
}

function collectSecurityAuditLogs(
  organizationId: string,
  userId: string
): SecurityAuditLogRecord[] {
  const byDedupe = new Map<string, SecurityAuditLogRecord>();

  const add = (rec: SecurityAuditLogRecord) => {
    const key = rec.dedupeKey || rec.id;
    if (byDedupe.has(key)) return;
    const actorEmail =
      rec.actorEmail ||
      (rec.actorUserId && rec.actorUserId !== 'system'
        ? teamStore.resolveUserIdentity(rec.actorUserId).email
        : '');
    byDedupe.set(key, { ...rec, actorEmail });
  };

  for (const log of analyticsStore.listSecurityAuditLogs(organizationId)) {
    add(log);
  }

  for (const tlog of teamStore.listAuditLogs({
    organizationId,
    actorUserId: userId,
    limit: 400,
  })) {
    const severity: SecurityAuditSeverity =
      tlog.eventType === 'ownership_transferred' ||
      tlog.eventType === 'role_policy_updated' ||
      tlog.eventType === 'member_removed'
        ? 'high'
        : tlog.eventType === 'permissions_updated' ||
            tlog.eventType === 'role_assigned' ||
            tlog.eventType === 'member_suspended'
          ? 'medium'
          : 'low';

    add({
      id: `secaud_hist_${tlog.id}`,
      organizationId,
      dedupeKey: `team_audit:${tlog.id}`,
      category: 'rbac',
      eventType: tlog.eventType,
      severity,
      actorUserId: tlog.actorUserId,
      actorEmail: tlog.actorEmail,
      actorRole: tlog.actorRole,
      targetId: tlog.targetUserId || tlog.id,
      summary: tlog.summary,
      createdAt: tlog.createdAt,
    });
  }

  for (const ap of approvalStore.listAuditHistoryForOrg(organizationId)) {
    if (
      (ap.riskLevel === 'high' || ap.riskLevel === 'critical') &&
      (ap.eventType === 'approved' ||
        ap.eventType === 'rejected' ||
        ap.eventType === 'executed' ||
        ap.eventType === 'execution_failed' ||
        ap.eventType === 'assigned')
    ) {
      add({
        id: `secaud_hist_${ap.id}`,
        organizationId,
        dedupeKey: `appr_sec:${ap.id}`,
        category: 'governance',
        eventType: `high_risk_approval_${ap.eventType}`,
        severity: ap.riskLevel === 'critical' ? 'critical' : 'high',
        actorUserId: ap.actorId,
        actorEmail: ap.actorEmail,
        actorRole: ap.actorRole,
        targetId: ap.approvalId,
        summary: `[${ap.riskLevel.toUpperCase()}] ${ap.title}: ${ap.eventType.replace(/_/g, ' ')}`,
        createdAt: ap.createdAt,
      });
    }
  }

  for (const ilog of integrationStore.listLogs(organizationId)) {
    if (
      ilog.eventType === 'connected' ||
      ilog.eventType === 'disconnected' ||
      ilog.eventType === 'token_expired' ||
      ilog.eventType === 'token_refreshed'
    ) {
      add({
        id: `secaud_hist_${ilog.id}`,
        organizationId,
        dedupeKey: `ilog_sec:${ilog.id}`,
        category: 'integration_security',
        eventType: `integration_${ilog.eventType}`,
        severity:
          ilog.eventType === 'token_expired' || ilog.eventType === 'disconnected'
            ? 'medium'
            : 'low',
        actorUserId: ilog.actorUserId,
        actorEmail: '',
        actorRole: 'system',
        targetId: ilog.providerId,
        summary: `[${ilog.providerId}] ${ilog.message}`,
        createdAt: ilog.createdAt,
      });
    }
  }

  return Array.from(byDedupe.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function getSecurityAuditService(params: {
  organizationId: string;
  userId: string;
  preset?: AnalyticsDatePreset;
  startDate?: string;
  endDate?: string;
  category?: SecurityAuditCategory | 'all';
  severity?: SecurityAuditSeverity | 'all';
  actorUserId?: string;
  q?: string;
  page?: number;
  limit?: number;
}): SecurityAuditFeedResponse {
  assertValidTenantId(params.organizationId, 'organizationId');
  assertValidTenantId(params.userId, 'userId');

  // Strict separation: Security Audit Log strictly requires 'audit:view'
  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'audit:view',
    'You do not have "audit:view" permission to access security audit logs.'
  );

  const dateRange = resolveDateRange({
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const inRange = collectSecurityAuditLogs(params.organizationId, params.userId).filter(
    (log) => isWithinDateRange(log.createdAt, dateRange)
  );

  const categoryCounts = new Map<SecurityAuditCategory, number>();
  const severityCounts = new Map<SecurityAuditSeverity, number>();
  for (const cat of SECURITY_AUDIT_CATEGORIES) categoryCounts.set(cat, 0);
  for (const sev of SECURITY_AUDIT_SEVERITIES) severityCounts.set(sev, 0);
  for (const log of inRange) {
    categoryCounts.set(log.category, (categoryCounts.get(log.category) || 0) + 1);
    severityCounts.set(log.severity, (severityCounts.get(log.severity) || 0) + 1);
  }

  const qLower = (params.q || '').trim().toLowerCase();
  const actorFilter = (params.actorUserId || '').trim();

  const filtered = inRange.filter((log) => {
    if (params.category && params.category !== 'all' && log.category !== params.category) {
      return false;
    }
    if (params.severity && params.severity !== 'all' && log.severity !== params.severity) {
      return false;
    }
    if (actorFilter && actorFilter !== 'all' && log.actorUserId !== actorFilter) {
      return false;
    }
    if (qLower) {
      const hay = `${log.summary} ${log.eventType} ${log.category} ${log.severity} ${log.actorEmail} ${log.actorUserId} ${log.targetId}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;

  return {
    organizationId: params.organizationId,
    dateRange,
    items: filtered.slice(offset, offset + limit),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasMore: offset + limit < total,
    },
    facets: {
      categories: SECURITY_AUDIT_CATEGORIES.map((category) => ({
        category,
        count: categoryCounts.get(category) || 0,
      })),
      severities: SECURITY_AUDIT_SEVERITIES.map((severity) => ({
        severity,
        count: severityCounts.get(severity) || 0,
      })),
    },
  };
}

export function generateAnalyticsExportService(params: {
  organizationId: string;
  userId: string;
  format: AnalyticsExportFormat;
  scope: AnalyticsExportScope;
  preset?: AnalyticsDatePreset;
  startDate?: string;
  endDate?: string;
  q?: string;
  category?: string;
}): {
  fileName: string;
  contentType: string;
  content: string;
} {
  assertValidTenantId(params.organizationId, 'organizationId');
  assertValidTenantId(params.userId, 'userId');

  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'analytics:view',
    'You do not have "analytics:view" permission to export analytics reports.'
  );

  const includesAudit = params.scope === 'audit' || params.scope === 'full';
  if (includesAudit) {
    teamStore.assertPermission(
      params.organizationId,
      params.userId,
      'audit:view',
      'Exporting Security Audit logs requires "audit:view" permission.'
    );
  }

  const overview = getAnalyticsOverview({
    organizationId: params.organizationId,
    userId: params.userId,
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const activity =
    params.scope === 'activity' || params.scope === 'full'
      ? getOperationalActivityService({
          organizationId: params.organizationId,
          userId: params.userId,
          preset: params.preset,
          startDate: params.startDate,
          endDate: params.endDate,
          category: (params.category as ActivityCategory | 'all') || 'all',
          q: params.q,
          page: 1,
          limit: 500,
        })
      : null;

  const audit = includesAudit
    ? getSecurityAuditService({
        organizationId: params.organizationId,
        userId: params.userId,
        preset: params.preset,
        startDate: params.startDate,
        endDate: params.endDate,
        category: (params.category as SecurityAuditCategory | 'all') || 'all',
        q: params.q,
        page: 1,
        limit: 500,
      })
    : null;

  const safeOrgSlug =
    overview.organizationName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || params.organizationId;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const ext = params.format === 'markdown' ? 'md' : params.format;
  const fileName = `specialist-os-${safeOrgSlug}-${params.scope}-${dateStamp}.${ext}`;

  if (params.format === 'json') {
    const payload: Record<string, unknown> = {
      exportedAt: new Date().toISOString(),
      organizationId: params.organizationId,
      organizationName: overview.organizationName,
      scope: params.scope,
      dateRange: overview.dateRange,
    };
    if (params.scope === 'summary' || params.scope === 'full') {
      payload.overview = overview;
    }
    if (activity) {
      payload.operationalActivity = activity.items;
    }
    if (audit) {
      payload.securityAuditLogs = audit.items;
    }
    return {
      fileName,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(payload, null, 2),
    };
  }

  if (params.format === 'markdown') {
    const lines: string[] = [
      `# Specialist OS — Analytics & Activity Report`,
      ``,
      `- **Organization**: ${overview.organizationName} (\`${overview.organizationId}\`)`,
      `- **Report Scope**: ${params.scope}`,
      `- **Date Window**: ${overview.dateRange.startDate || 'All time'} to ${overview.dateRange.endDate} (${overview.dateRange.preset})`,
      `- **Generated At**: ${overview.generatedAt}`,
      ``,
    ];

    if (params.scope === 'summary' || params.scope === 'full') {
      lines.push(
        `## Executive Summary`,
        `| Metric | Value |`,
        `| --- | --- |`,
        `| Total AI Requests | ${overview.aiUsage.totalRequests} |`,
        `| Total Tokens | ${overview.aiUsage.totalTokens.toLocaleString()} |`,
        `| Estimated AI Cost (USD) | $${overview.aiUsage.estimatedCostUsd.toFixed(6)} |`,
        `| Orchestrator Tasks | ${overview.tasks.totalTasks} (${overview.tasks.completionRatePct}% completed) |`,
        `| Specialist Agent Runs | ${overview.agents.totalExecutions} (${overview.agents.successRatePct}% completed) |`,
        `| Workflow Runs | ${overview.workflows.totalRuns} (${overview.workflows.successRatePct}% completed) |`,
        `| Documents Analyzed | ${overview.documents.totalDocuments} (${overview.summary.documentCompliancePassRatePct}% compliance pass) |`,
        `| Approval Requests | ${overview.approvals.totalRequests} (${overview.approvals.approvalRatePct}% approved) |`,
        `| Active Team Members | ${overview.summary.activeTeamMembers} |`,
        ``
      );

      if (overview.aiUsage.byModel.length > 0) {
        lines.push(
          `## AI Usage by Model`,
          `| Model | Provider | Requests | Total Tokens | Est. Cost (USD) | Avg Latency (ms) |`,
          `| --- | --- | --- | --- | --- | --- |`,
          ...overview.aiUsage.byModel.map(
            (m) =>
              `| ${m.model} | ${m.provider} | ${m.requests} | ${m.totalTokens.toLocaleString()} | $${m.estimatedCostUsd.toFixed(6)} | ${m.avgLatencyMs} |`
          ),
          ``
        );
      }
    }

    if (activity) {
      lines.push(
        `## Operational Activity Log (${activity.items.length} events)`,
        `| Timestamp | Category | Status | Actor | Event | Summary |`,
        `| --- | --- | --- | --- | --- | --- |`,
        ...(activity.items.length > 0
          ? activity.items.map(
              (a) =>
                `| ${a.createdAt} | ${a.category} | ${a.status} | ${a.actorEmail || a.actorUserId} | ${a.title.replace(/\|/g, '/')} | ${a.summary.replace(/\|/g, '/')} |`
            )
          : [`| — | — | — | — | No operational activity recorded in window | — |`]),
        ``
      );
    }

    if (audit) {
      lines.push(
        `## Security Audit Log (${audit.items.length} events)`,
        `| Timestamp | Category | Severity | Actor | Role | Target | Summary |`,
        `| --- | --- | --- | --- | --- | --- | --- |`,
        ...(audit.items.length > 0
          ? audit.items.map(
              (s) =>
                `| ${s.createdAt} | ${s.category} | ${s.severity} | ${s.actorEmail || s.actorUserId} | ${s.actorRole} | ${s.targetId || '—'} | ${s.summary.replace(/\|/g, '/')} |`
            )
          : [`| — | — | — | — | — | — | No security audit events recorded in window |`]),
        ``
      );
    }

    return {
      fileName,
      contentType: 'text/markdown; charset=utf-8',
      content: lines.join('\n'),
    };
  }

  // CSV format with formula injection protection
  const rows: string[] = [];
  if (params.scope === 'activity' && activity) {
    rows.push(
      ['Timestamp', 'Category', 'Event Type', 'Status', 'Actor Email', 'Actor ID', 'Title', 'Summary', 'Resource Type', 'Resource ID']
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const ev of activity.items) {
      rows.push(
        [
          ev.createdAt,
          ev.category,
          ev.eventType,
          ev.status,
          ev.actorEmail,
          ev.actorUserId,
          ev.title,
          ev.summary,
          ev.resourceType,
          ev.resourceId,
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
  } else if (params.scope === 'audit' && audit) {
    rows.push(
      ['Timestamp', 'Category', 'Severity', 'Event Type', 'Actor Email', 'Actor Role', 'Target ID', 'Summary']
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const s of audit.items) {
      rows.push(
        [
          s.createdAt,
          s.category,
          s.severity,
          s.eventType,
          s.actorEmail || s.actorUserId,
          s.actorRole,
          s.targetId,
          s.summary,
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
  } else {
    rows.push(
      ['Section', 'Record Type', 'Timestamp / Key', 'Category / Model', 'Status / Metric', 'Count / Tokens', 'Cost USD / Rate', 'Details']
        .map(sanitizeCsvCell)
        .join(',')
    );
    const summaryPairs: Array<[string, string, number, string, string]> = [
      ['AI Usage', 'Requests', overview.aiUsage.totalRequests, overview.aiUsage.estimatedCostUsd.toFixed(6), `${overview.aiUsage.totalTokens} total tokens`],
      ['Orchestrator', 'Tasks', overview.tasks.totalTasks, `${overview.tasks.completionRatePct}%`, `${overview.tasks.completedTasks} completed, ${overview.tasks.escalatedTasks + overview.tasks.awaitingApprovalTasks} escalated/awaiting`],
      ['Specialist Agents', 'Executions', overview.agents.totalExecutions, `${overview.agents.successRatePct}%`, `${overview.agents.totalTokens} tokens`],
      ['Workflows', 'Runs', overview.workflows.totalRuns, `${overview.workflows.successRatePct}%`, `${overview.workflows.activeWorkflows}/${overview.workflows.totalWorkflows} active workflows`],
      ['Documents', 'Analyzed', overview.documents.totalDocuments, `${overview.summary.documentCompliancePassRatePct}%`, `${overview.documents.totalExtractedFacts} facts extracted`],
      ['Approvals', 'Requests', overview.approvals.totalRequests, `${overview.approvals.approvalRatePct}%`, `${overview.summary.pendingApprovals} open approvals`],
    ];
    for (const [label, metricName, countVal, rateVal, detail] of summaryPairs) {
      rows.push(
        ['Summary', label, overview.dateRange.endDate, metricName, 'ok', countVal, rateVal, detail]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
    for (const m of overview.aiUsage.byModel) {
      rows.push(
        ['AI Model', m.provider, overview.dateRange.endDate, m.model, `${m.requests} req`, m.totalTokens, m.estimatedCostUsd.toFixed(6), `${m.avgLatencyMs}ms avg latency`]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
    if (activity) {
      for (const ev of activity.items) {
        rows.push(
          ['Operational Activity', ev.eventType, ev.createdAt, ev.category, ev.status, ev.actorEmail || ev.actorUserId, '', `${ev.title} — ${ev.summary}`]
            .map(sanitizeCsvCell)
            .join(',')
        );
      }
    }
    if (audit) {
      for (const s of audit.items) {
        rows.push(
          ['Security Audit', s.eventType, s.createdAt, s.category, s.severity, s.actorEmail || s.actorUserId, s.actorRole, s.summary]
            .map(sanitizeCsvCell)
            .join(',')
        );
      }
    }
  }

  return {
    fileName,
    contentType: 'text/csv; charset=utf-8',
    content: rows.join('\n'),
  };
}
