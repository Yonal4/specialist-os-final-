import type { OrganizationRole } from '../tenant.ts';

/**
 * Shared contracts for the Marketing Automation bounded module.
 *
 * These are ports into existing Specialist OS systems, not replacement
 * implementations. Adapters must enforce organization scope at every call.
 */
export type MarketingOperationMode = 'assistant' | 'autonomous';

export type MarketingChannel =
  | 'email'
  | 'instagram'
  | 'facebook'
  | 'linkedin'
  | 'tiktok'
  | 'youtube'
  | 'website'
  | 'other';

export type MarketingActionKind =
  | 'analysis'
  | 'content_draft'
  | 'media_generation'
  | 'external_write';

export interface MarketingActorContext {
  organizationId: string;
  userId: string;
  role: OrganizationRole;
}

export interface MarketingBudgetPolicy {
  currency: string;
  /** Maximum spend for one operation, in minor currency units. */
  perOperationLimitMinor: number;
  /** Maximum spend across autonomous operations in a rolling period. */
  rollingPeriodLimitMinor: number;
  rollingPeriodDays: number;
}

export interface MarketingAutonomyPolicy {
  enabled: boolean;
  approvedGoalId?: string;
  allowedChannels: MarketingChannel[];
  allowedActionKinds: MarketingActionKind[];
  budget: MarketingBudgetPolicy;
}

export interface MarketingGoal {
  id: string;
  organizationId: string;
  createdBy: string;
  title: string;
  description: string;
  mode: MarketingOperationMode;
  autonomyPolicy?: MarketingAutonomyPolicy;
  createdAt: string;
  updatedAt: string;
}

export interface MarketingModuleEvent<TPayload = unknown> {
  id: string;
  type: string;
  organizationId: string;
  actorUserId: string;
  occurredAt: string;
  payload: TPayload;
}

export interface MarketingOrchestrationRequest {
  actor: MarketingActorContext;
  prompt: string;
  goalId?: string;
  mode: MarketingOperationMode;
  /** Existing orchestration task identifier, when this is a follow-up. */
  taskId?: string;
}

export interface MarketingOrchestrationResult {
  taskId: string;
  status: string;
}

export interface MarketingOrchestratorPort {
  run(request: MarketingOrchestrationRequest): Promise<MarketingOrchestrationResult>;
}

export interface MarketingWorkflowPort {
  publish(event: MarketingModuleEvent): Promise<void>;
}

export interface MarketingApprovalRequest {
  organizationId: string;
  requestedBy: string;
  actionKind: MarketingActionKind;
  summary: string;
  payloadPreview: string;
  /** Reference to a server-side, tenant-scoped payload; never raw credentials. */
  payloadReference: string;
}

export interface MarketingApprovalPort {
  requestApproval(request: MarketingApprovalRequest): Promise<{ approvalId: string }>;
}

export interface MarketingIntegrationPort {
  execute(params: {
    actor: MarketingActorContext;
    providerId: string;
    actionId: string;
    input: Record<string, string>;
  }): Promise<{ summary: string; data?: unknown; approvalId?: string }>;
}

export interface MediaGenerationRequest {
  organizationId: string;
  requestedBy: string;
  prompt: string;
  model?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  /** Provider-independent, organization-owned asset reference. */
  referenceAssetIds?: string[];
}

export interface MediaGenerationResult {
  providerId: string;
  model: string;
  status: 'completed' | 'queued';
  providerJobId?: string;
  /** A server-managed asset identifier; callers must not expose provider secrets. */
  assetId?: string;
}

export interface MediaGenerationProvider {
  readonly id: string;
  readonly capabilities: ReadonlyArray<'image' | 'video'>;
  isConfigured(): boolean;
  generateImage?(request: MediaGenerationRequest): Promise<MediaGenerationResult>;
  generateVideo?(request: MediaGenerationRequest): Promise<MediaGenerationResult>;
}

export interface MarketingMediaProviderRegistry {
  get(providerId: string): MediaGenerationProvider | undefined;
  list(): ReadonlyArray<MediaGenerationProvider>;
}

export interface MarketingModuleDependencies {
  orchestrator: MarketingOrchestratorPort;
  workflows: MarketingWorkflowPort;
  approvals: MarketingApprovalPort;
  integrations: MarketingIntegrationPort;
  mediaProviders: MarketingMediaProviderRegistry;
}

/**
 * Public module boundary. Concrete stores, routes, jobs, and provider adapters
 * are introduced by their owning development stages.
 */
export interface MarketingModule {
  readonly dependencies: MarketingModuleDependencies;
}
