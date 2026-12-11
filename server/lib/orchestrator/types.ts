import { z } from 'zod';
import type { AiAttachmentInput, AiOrganizationContext, AiUsageMetrics } from '../ai/types.ts';
import type { IntegrationProviderId } from '../integrations/types.ts';
import type { OrganizationRole } from '../tenant.ts';

export const ORCHESTRATOR_INTENT_CATEGORIES = [
  'operations_analysis',
  'document_review',
  'communication_draft',
  'integration_lookup',
  'workflow_planning',
  'approval_escalation',
  'general_advisory',
] as const;

export type OrchestratorIntentCategory = (typeof ORCHESTRATOR_INTENT_CATEGORIES)[number];

export const SPECIALIST_TARGET_IDS = [
  'document-analysis',
  'business-research',
  'data-extraction',
  'compliance-checking',
  'business-operations',
  'operations-specialist',
  'document-specialist',
  'communications-specialist',
  'logistics-commerce-specialist',
  'compliance-specialist',
  'general-coordinator',
] as const;

export type SpecialistTargetId = (typeof SPECIALIST_TARGET_IDS)[number];

export const CONTROLLED_TOOL_IDS = [
  'workspace:read_context',
  'attachments:inspect_input',
  'knowledge:search',
  'documents:search',
  'integration:google-drive:list_files',
  'integration:gmail:list_messages',
  'integration:gmail:send_email',
  'integration:slack:list_channels',
  'integration:slack:post_message',
  'integration:shopify:get_shop',
  'integration:shopify:list_orders',
  'integration:dhl:track_shipment',
  'specialist:invoke_agent',
  'specialist:handoff_brief',
  'none',
] as const;

export type ControlledToolId = (typeof CONTROLLED_TOOL_IDS)[number];

export type ToolRiskLevel = 'read' | 'analysis' | 'sensitive_write';
export type StepPermissionStatus = 'allowed' | 'approval_required' | 'denied';

export type OrchestrationTaskStatus =
  | 'queued'
  | 'planning'
  | 'executing'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'escalated';

export type OrchestrationStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'awaiting_approval'
  | 'failed'
  | 'skipped';

export type UncertaintyLevel = 'low' | 'medium' | 'high';
export type EscalationStatus = 'none' | 'pending' | 'approved' | 'declined';

export type OrchestrationLogLevel = 'info' | 'warning' | 'error';
export type OrchestrationLogPhase =
  | 'understanding'
  | 'classification'
  | 'decomposition'
  | 'routing'
  | 'tool_execution'
  | 'aggregation'
  | 'retry'
  | 'escalation'
  | 'failure';

export interface SpecialistTargetDescriptor {
  id: SpecialistTargetId;
  label: string;
  domain: string;
  description: string;
  implemented: boolean;
  mappedAgentId?: string;
  allowedTools: ControlledToolId[];
}

export interface ControlledToolDescriptor {
  id: ControlledToolId;
  label: string;
  description: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  allowedAgents: SpecialistTargetId[];
  integrationProviderId?: IntegrationProviderId;
  integrationActionId?: string;
}

export interface OrchestratorConnectedIntegrationSummary {
  providerId: IntegrationProviderId;
  name: string;
  status: string;
  scopes: string[];
  requiresSessionReconnect: boolean;
}

export const orchestratorStepPlanSchema = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().min(1).max(600),
  targetAgentId: z.enum(SPECIALIST_TARGET_IDS),
  toolId: z.enum(CONTROLLED_TOOL_IDS),
  toolInput: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
});

export const orchestratorPlanSchema = z.object({
  taskTitle: z.string().trim().min(1).max(180),
  taskUnderstanding: z.string().trim().min(1).max(600),
  intentCategory: z.enum(ORCHESTRATOR_INTENT_CATEGORIES),
  intentSummary: z.string().trim().min(1).max(600),
  selectedAgentId: z.enum(SPECIALIST_TARGET_IDS),
  routingRationale: z.string().trim().min(1).max(400),
  confidenceScore: z.number().int().min(0).max(100),
  uncertaintyLevel: z.enum(['low', 'medium', 'high']),
  uncertaintyReason: z.string().trim().max(600).default(''),
  requiresHumanEscalation: z.boolean(),
  escalationReason: z.string().trim().max(600).default(''),
  sensitiveActionDetected: z.boolean(),
  steps: z.array(orchestratorStepPlanSchema).min(1).max(5),
});

export type OrchestratorPlanOutput = z.infer<typeof orchestratorPlanSchema>;
export type OrchestratorStepPlan = z.infer<typeof orchestratorStepPlanSchema>;

export interface OrchestrationStepRecord {
  id: string;
  taskId: string;
  organizationId: string;
  userId: string;
  stepIndex: number;
  title: string;
  description: string;
  targetAgentId: SpecialistTargetId;
  targetAgentLabel: string;
  toolId: ControlledToolId;
  toolInput: Record<string, string>;
  riskLevel: ToolRiskLevel;
  permissionStatus: StepPermissionStatus;
  status: OrchestrationStepStatus;
  attemptCount: number;
  maxAttempts: number;
  outputSummary: string;
  errorMessage: string;
  approvalId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrchestrationExecutionLog {
  id: string;
  taskId: string;
  organizationId: string;
  userId: string;
  level: OrchestrationLogLevel;
  phase: OrchestrationLogPhase;
  message: string;
  createdAt: string;
}

export interface OrchestrationTaskRecord {
  id: string;
  organizationId: string;
  userId: string;
  conversationId: string;
  userMessageId?: string;
  assistantMessageId?: string;
  scope: 'organization' | 'personal';
  title: string;
  userPrompt: string;
  attachmentsSummary: string;
  status: OrchestrationTaskStatus;
  intentCategory: OrchestratorIntentCategory;
  intentSummary: string;
  selectedAgentId: SpecialistTargetId;
  selectedAgentLabel: string;
  routingRationale: string;
  confidenceScore: number;
  uncertaintyLevel: UncertaintyLevel;
  uncertaintyReason: string;
  requiresHumanEscalation: boolean;
  escalationReason: string;
  escalationStatus: EscalationStatus;
  totalSteps: number;
  completedSteps: number;
  retryCount: number;
  maxRetries: number;
  finalSummary: string;
  errorMessage: string;
  reviewedBy: string;
  decisionNote: string;
  provider: string;
  model: string;
  totalTokens: number;
  createdAt: string;
  updatedAt: string;
}

export interface OrchestrationTaskBundle {
  task: OrchestrationTaskRecord;
  steps: OrchestrationStepRecord[];
  logs: OrchestrationExecutionLog[];
}

export interface OrchestratorPlanRequest {
  userPrompt: string;
  attachments?: AiAttachmentInput[];
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  organizationContext?: AiOrganizationContext | null;
  connectedIntegrations: OrchestratorConnectedIntegrationSummary[];
  userRole: OrganizationRole;
  userDisplayName?: string;
  correctiveFeedback?: string;
}

export interface OrchestratorAggregationInput {
  task: OrchestrationTaskRecord;
  steps: OrchestrationStepRecord[];
  organizationContext?: AiOrganizationContext | null;
  userDisplayName?: string;
  onStreamReset?: (info: { previousModel: string; nextModel: string }) => void;
}

export interface OrchestratorModelClient {
  readonly id: string;
  readonly model: string;
  isConfigured(): boolean;
  planTask(
    input: OrchestratorPlanRequest,
    signal?: AbortSignal
  ): Promise<{
    plan: OrchestratorPlanOutput;
    usage: AiUsageMetrics;
    latencyMs: number;
    plannerAttempts: number;
  }>;
  aggregateResult(
    input: OrchestratorAggregationInput,
    onDelta: (deltaText: string) => void,
    signal?: AbortSignal
  ): Promise<{
    summary: string;
    usage: AiUsageMetrics;
    latencyMs: number;
  }>;
}
