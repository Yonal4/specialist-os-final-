export type RouteId =
  | 'dashboard'
  | 'ai-workspace'
  | 'company-workspace'
  | 'sales-customers'
  | 'marketing'
  | 'agents'
  | 'knowledge'
  | 'documents'
  | 'workflows'
  | 'approvals'
  | 'activity'
  | 'analytics'
  | 'integrations'
  | 'team'
  | 'billing'
  | 'settings'
  | 'help';

export type AuthRouteId =
  | 'login'
  | 'signup'
  | 'forgot-password'
  | 'reset-password'
  | 'verify-email'
  | 'session-expired';

export type AuthStatus =
  | 'loading'
  | 'unauthenticated'
  | 'unverified'
  | 'authenticated'
  | 'session-expired';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  authProvider: 'password' | 'google.com' | string;
}

export interface UserSessionView {
  id: string;
  deviceLabel: string;
  status: 'active' | 'revoked' | 'expired';
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent?: boolean;
}

export type OrganizationPlan = 'starter' | 'business' | 'enterprise';
export type OrganizationStatus = 'active' | 'archived';
export type CompanySize = '1-10' | '11-50' | '51-200' | '201-500' | '500+';
export type PrimaryOrganizationRole =
  | 'owner'
  | 'admin'
  | 'manager'
  | 'employee'
  | 'reviewer';
export type LegacyOrganizationRole = 'specialist' | 'member';
export type OrganizationRole = PrimaryOrganizationRole | LegacyOrganizationRole;
export type MembershipStatus = 'active' | 'invited' | 'suspended';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  plan: OrganizationPlan;
  industry: string;
  companySize: CompanySize;
  brandColor: string;
  logoUrl: string;
  status: OrganizationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationProfile {
  id: 'main';
  organizationId: string;
  legalName: string;
  tagline: string;
  description: string;
  industry: string;
  subIndustry: string;
  companySize: CompanySize;
  foundedYear: string;
  websiteUrl: string;
  taxId: string;
  registrationNumber: string;
  logoUrl: string;
  brandColor: string;
  brandSecondaryColor: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  stateProvince: string;
  postalCode: string;
  country: string;
  businessEmail: string;
  businessPhone: string;
  supportEmail: string;
  timezone: string;
  currency: string;
  fiscalYearStart: string;
  defaultLocale: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMembership {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  status: MembershipStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationBundle {
  organization: Organization;
  profile: OrganizationProfile;
  membership: OrganizationMembership;
}

export interface CreateOrganizationPayload {
  name: string;
  slug?: string;
  plan?: OrganizationPlan;
  industry: string;
  companySize: CompanySize;
  brandColor?: string;
  brandSecondaryColor?: string;
  logoUrl?: string;
  legalName?: string;
  tagline?: string;
  description?: string;
  websiteUrl?: string;
  businessEmail?: string;
  businessPhone?: string;
  country?: string;
  city?: string;
  timezone?: string;
  currency?: string;
}

export interface UpdateOrganizationPayload {
  name?: string;
  slug?: string;
  plan?: OrganizationPlan;
  industry?: string;
  companySize?: CompanySize;
  brandColor?: string;
  logoUrl?: string;
  status?: OrganizationStatus;
}

export type UpdateOrganizationProfilePayload = Partial<
  Omit<OrganizationProfile, 'id' | 'organizationId' | 'createdAt' | 'updatedAt'>
>;

export type ConversationScope = 'organization' | 'personal';
export type ConversationStatus = 'active' | 'archived';
export type MessageRole = 'user' | 'assistant';
export type MessageFeedback = 'none' | 'up' | 'down';

export interface AiAttachmentMetadata {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface AiAttachmentUpload extends AiAttachmentMetadata {
  base64Data: string;
}

export interface AiConversation {
  id: string;
  organizationId: string;
  userId: string;
  scope: ConversationScope;
  title: string;
  lastMessagePreview: string;
  messageCount: number;
  status: ConversationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: string;
  conversationId: string;
  organizationId: string;
  userId: string;
  role: MessageRole;
  content: string;
  attachments: AiAttachmentMetadata[];
  attachmentCount: number;
  attachmentSummary: string;
  provider: string;
  model: string;
  status: 'streaming' | 'completed' | 'error';
  feedback: MessageFeedback;
  errorMessage: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  citations?: KnowledgeCitation[];
  createdAt: string;
  updatedAt: string;
}

export interface AiUsageRecord {
  id: string;
  organizationId: string;
  userId: string;
  conversationId: string;
  messageId: string;
  provider: string;
  model: string;
  status: 'success' | 'error' | 'timeout';
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  createdAt: string;
}

export interface AiUsageSummary {
  organizationId: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  requestsThisMonth: number;
  tokensThisMonth: number;
}

export interface PendingAiDraft {
  prompt: string;
  files: File[];
}

export type TagStatus = 'ok' | 'wa' | 'off';

export interface NavItem {
  id: RouteId;
  label: string;
  description: string;
}

export interface AgentItem {
  id: string;
  name: string;
  task: string;
  status: TagStatus;
  homeLabel: string;
  agentsLabel: string;
}

export interface ActivityItem {
  id: string;
  title: string;
  time: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  time: string;
  unread: boolean;
  route: RouteId;
}

export type IntegrationProviderId =
  | 'google-drive'
  | 'gmail'
  | 'slack'
  | 'shopify'
  | 'dhl';

export type IntegrationAuthType =
  | 'firebase_workspace_oauth'
  | 'oauth2_popup'
  | 'server_api_key';

export type IntegrationCategory =
  | 'Google Workspace'
  | 'Messaging'
  | 'Commerce'
  | 'Logistics';

export type IntegrationConnectionStatus =
  | 'not_configured'
  | 'disconnected'
  | 'connected'
  | 'error'
  | 'token_expired';

export interface IntegrationScopeDescriptor {
  scope: string;
  label: string;
  accessLevel: 'read' | 'write';
  description: string;
}

export interface IntegrationActionField {
  name: string;
  label: string;
  type: 'text' | 'email' | 'textarea';
  required: boolean;
  placeholder?: string;
}

export interface IntegrationActionDescriptor {
  id: string;
  label: string;
  description: string;
  riskLevel: 'read' | 'sensitive_write';
  requiresApproval: boolean;
  requiredScope: string;
  fields: IntegrationActionField[];
}

export interface IntegrationProviderMetadata {
  id: IntegrationProviderId;
  name: string;
  shortInitial: string;
  category: IntegrationCategory;
  summary: string;
  description: string;
  authType: IntegrationAuthType;
  authLabel: string;
  supportsWebhooks: boolean;
  webhookNotes: string;
  requiredEnvVars: string[];
  serverConfigured: boolean;
  missingEnvVars: string[];
  permissions: IntegrationScopeDescriptor[];
  actions: IntegrationActionDescriptor[];
  docsUrl: string;
}

export interface IntegrationConnectionView {
  id: string;
  organizationId: string;
  providerId: IntegrationProviderId;
  status: IntegrationConnectionStatus;
  accountLabel: string;
  accountEmail: string;
  externalAccountId: string;
  scopes: string[];
  consentAccepted: boolean;
  consentAcceptedAt: string;
  connectedBy: string;
  lastSyncedAt: string;
  lastError: string;
  supportsWebhooks: boolean;
  hasStoredCredentials: boolean;
  requiresSessionReconnect: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationMarketplaceItem {
  provider: IntegrationProviderMetadata;
  connection: IntegrationConnectionView;
}

export interface IntegrationApprovalRecord {
  id: string;
  organizationId: string;
  providerId: IntegrationProviderId;
  actionId: string;
  actionLabel: string;
  requestedBy: string;
  requestedByEmail: string;
  summary: string;
  payloadPreview: string;
  status: 'pending' | 'approved' | 'declined' | 'executed' | 'failed';
  reviewedBy: string;
  decisionNote: string;
  resultSummary: string;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationActivityLogRecord {
  id: string;
  organizationId: string;
  providerId: IntegrationProviderId;
  actorUserId: string;
  eventType:
    | 'connected'
    | 'disconnected'
    | 'token_refreshed'
    | 'token_expired'
    | 'action_executed'
    | 'approval_requested'
    | 'approval_approved'
    | 'approval_declined'
    | 'webhook_received'
    | 'rate_limited'
    | 'error';
  status: 'success' | 'warning' | 'error';
  message: string;
  createdAt: string;
}

export interface IntegrationApp {
  id: string;
  name: string;
  initial: string;
  connected: boolean;
  category: string;
}

export interface WorkspaceTaskCard {
  id: string;
  title: string;
  summary: string;
  status: TagStatus;
  statusLabel: string;
}

export interface ApprovalItem {
  id: string;
  title: string;
  requester: string;
  status: 'pending' | 'approved' | 'declined';
}

export interface KnowledgeDoc {
  id: string;
  name: string;
  updatedAt: string;
  size: string;
}

export interface WorkflowNode {
  id: string;
  type: string;
  detail: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: 'Admin' | 'Specialist' | 'Member';
}

export interface ChatMessage {
  id: string;
  sender: 'me' | 'ai';
  author?: string;
  status?: TagStatus;
  statusLabel?: string;
  content: string;
  progress?: number;
  sources?: string;
  approvalAction?: {
    id: string;
    status: 'pending' | 'approved' | 'declined';
  };
}

export type OrchestratorIntentCategory =
  | 'operations_analysis'
  | 'document_review'
  | 'communication_draft'
  | 'integration_lookup'
  | 'workflow_planning'
  | 'approval_escalation'
  | 'general_advisory';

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

export interface OrchestrationStepRecord {
  id: string;
  taskId: string;
  organizationId: string;
  userId: string;
  stepIndex: number;
  title: string;
  description: string;
  targetAgentId: string;
  targetAgentLabel: string;
  toolId: string;
  toolInput: Record<string, string>;
  riskLevel: 'read' | 'analysis' | 'sensitive_write';
  permissionStatus: 'allowed' | 'approval_required' | 'denied';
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
  selectedAgentId: string;
  selectedAgentLabel: string;
  routingRationale: string;
  confidenceScore: number;
  uncertaintyLevel: 'low' | 'medium' | 'high';
  uncertaintyReason: string;
  requiresHumanEscalation: boolean;
  escalationReason: string;
  escalationStatus: 'none' | 'pending' | 'approved' | 'declined';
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

export interface OrchestratorCapabilities {
  architecture: string;
  agentToAgentExecutionAllowed: boolean;
  specialistAgentsImplemented: boolean;
  escalationPolicy: {
    confidenceThreshold: number;
    highUncertaintyEscalates: boolean;
    sensitiveWriteRequiresHumanApproval: boolean;
    maxTaskRetries: number;
  };
}

export type SpecialistAgentId =
  | 'document-analysis'
  | 'business-research'
  | 'data-extraction'
  | 'compliance-checking'
  | 'business-operations';

export type SpecialistAgentStatus = 'active' | 'paused';
export type SpecialistAgentExecutionStatus =
  | 'completed'
  | 'awaiting_approval'
  | 'failed';
export type SpecialistAgentTriggerSource = 'orchestrator' | 'direct_test' | 'workflow';

export interface AgentCapabilityDescriptor {
  id: string;
  title: string;
  description: string;
}

export interface AgentInputParameterDescriptor {
  key: string;
  label: string;
  required: boolean;
  description: string;
}

export interface AgentOutputFieldDescriptor {
  key: string;
  type: string;
  description: string;
}

export interface SpecialistAgentDefinitionView {
  id: SpecialistAgentId;
  name: string;
  shortRole: string;
  domain: string;
  description: string;
  capabilities: AgentCapabilityDescriptor[];
  inputContract: {
    summary: string;
    acceptsAttachments: boolean;
    parameters: AgentInputParameterDescriptor[];
  };
  outputContract: {
    summary: string;
    fields: AgentOutputFieldDescriptor[];
  };
  defaultAllowedTools: string[];
  maxAllowedTools: string[];
  defaultConfidenceThreshold: number;
  sensitiveActionGate: boolean;
}

export interface SpecialistAgentConfigRecord {
  id: SpecialistAgentId;
  organizationId: string;
  agentId: SpecialistAgentId;
  status: SpecialistAgentStatus;
  activeVersionId: string;
  activeVersionNumber: number;
  confidenceThreshold: number;
  requireHumanApproval: boolean;
  allowedTools: string[];
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SpecialistAgentVersionRecord {
  id: string;
  organizationId: string;
  agentId: SpecialistAgentId;
  versionNumber: number;
  systemInstruction: string;
  changeNote: string;
  createdBy: string;
  createdAt: string;
}

export interface SpecialistAgentExecutionRecord {
  id: string;
  organizationId: string;
  agentId: SpecialistAgentId;
  agentName: string;
  versionId: string;
  versionNumber: number;
  userId: string;
  orchestrationTaskId: string;
  triggerSource: SpecialistAgentTriggerSource;
  status: SpecialistAgentExecutionStatus;
  inputSummary: string;
  outputSummary: string;
  structuredOutput: Record<string, unknown> | null;
  toolsUsed: string[];
  confidenceScore: number;
  requiresHumanApproval: boolean;
  approvalReason: string;
  errorMessage: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  createdAt: string;
}

export interface SpecialistAgentUsageMetrics {
  totalRuns: number;
  completedRuns: number;
  approvalRequiredRuns: number;
  failedRuns: number;
  totalTokens: number;
  averageLatencyMs: number;
  lastExecutedAt: string | null;
}

export interface SpecialistAgentDirectoryEntry {
  definition: SpecialistAgentDefinitionView;
  config: SpecialistAgentConfigRecord;
  activeVersion: SpecialistAgentVersionRecord;
  metrics: SpecialistAgentUsageMetrics;
  canManageConfig: boolean;
}

export interface SpecialistAgentDirectoryResponse {
  organizationId: string;
  scope: 'organization' | 'personal';
  userRole: OrganizationRole;
  canManageConfig: boolean;
  agents: SpecialistAgentDirectoryEntry[];
}

export interface SpecialistAgentDetailResponse {
  organizationId: string;
  scope: 'organization' | 'personal';
  userRole: OrganizationRole;
  canManageConfig: boolean;
  agent: SpecialistAgentDirectoryEntry;
  versions: SpecialistAgentVersionRecord[];
  executions: SpecialistAgentExecutionRecord[];
}

export type KnowledgeProcessingStatus =
  | 'pending'
  | 'processing'
  | 'indexed'
  | 'failed';
export type KnowledgeItemStatus = 'active' | 'archived';
export type KnowledgeProcessingJobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed';
export type KnowledgeProcessingStage =
  | 'queued'
  | 'extracting'
  | 'chunking'
  | 'indexing'
  | 'completed'
  | 'failed';

export interface KnowledgeCollectionRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  status: KnowledgeItemStatus;
  sourceCount: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeSourceRecord {
  id: string;
  organizationId: string;
  collectionId: string;
  title: string;
  description: string;
  tags: string[];
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  processingStatus: KnowledgeProcessingStatus;
  status: KnowledgeItemStatus;
  chunkCount: number;
  extractedCharCount: number;
  errorMessage: string;
  uploadedBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeProcessingRecord {
  id: string;
  organizationId: string;
  sourceId: string;
  status: KnowledgeProcessingJobStatus;
  stage: KnowledgeProcessingStage;
  errorMessage: string;
  chunkCount: number;
  triggeredBy: string;
  startedAt: string;
  completedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeChunkRecord {
  id: string;
  organizationId: string;
  sourceId: string;
  collectionId: string;
  chunkIndex: number;
  content: string;
  charCount: number;
  tokenEstimate: number;
  createdAt: string;
}

export interface KnowledgeCitation {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  fileName: string;
  collectionId: string;
  collectionName: string;
  chunkIndex: number;
  snippet: string;
  score: number;
}

export interface KnowledgeDashboardSummary {
  totalCollections: number;
  activeCollections: number;
  totalSources: number;
  activeSources: number;
  indexedSources: number;
  processingOrPendingSources: number;
  failedSources: number;
  archivedSources: number;
  totalChunks: number;
  totalSizeBytes: number;
}

export interface KnowledgeOverviewResponse {
  organizationId: string;
  summary: KnowledgeDashboardSummary;
  collections: KnowledgeCollectionRecord[];
  sources: KnowledgeSourceRecord[];
}

export interface KnowledgeSourceDetailResponse {
  source: KnowledgeSourceRecord;
  collection: KnowledgeCollectionRecord | null;
  processingJobs: KnowledgeProcessingRecord[];
  chunks: KnowledgeChunkRecord[];
}

export interface KnowledgeSourceMutationResponse {
  source: KnowledgeSourceRecord;
  collection: KnowledgeCollectionRecord;
  processingJob: KnowledgeProcessingRecord;
  chunks: KnowledgeChunkRecord[];
}

export interface KnowledgeSearchResponse {
  organizationId: string;
  query: string;
  hits: KnowledgeCitation[];
  indexedSourceCount: number;
  pendingOrFailedExcludedCount: number;
}

export type DocumentCategory =
  | 'contract'
  | 'invoice'
  | 'purchase_order'
  | 'policy'
  | 'report'
  | 'receipt'
  | 'compliance'
  | 'general';

export type DocumentStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'needs_review'
  | 'failed'
  | 'archived';

export type DocumentProcessingStage =
  | 'queued'
  | 'extracting_text'
  | 'ai_extracting'
  | 'validating'
  | 'completed'
  | 'failed';

export type DocumentComplianceStatus =
  | 'verified_with_evidence'
  | 'partially_verified'
  | 'evidence_missing'
  | 'issues_detected'
  | 'not_applicable';

export type DocumentExtractionMethod =
  | 'text_parser'
  | 'multimodal_vision'
  | 'hybrid'
  | 'none';

export interface DocumentExtractedFact {
  key: string;
  value: string;
  category: string;
  pageOrSection: string;
  verbatimQuote: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface DocumentExtractedTable {
  title: string;
  headers: string[];
  rows: string[][];
  pageOrSection: string;
}

export interface DocumentMissingInfoItem {
  field: string;
  reason: string;
  severity: 'high' | 'medium' | 'low';
}

export interface DocumentUnreadableSection {
  location: string;
  reason: string;
}

export interface DocumentAiInterpretation {
  claim: string;
  basis: string;
  uncertaintyLevel: 'low' | 'medium' | 'high';
}

export interface DocumentAiAnalysis {
  documentType: string;
  summary: string;
  interpretations: DocumentAiInterpretation[];
  keyRisks: string[];
  overallConfidence: number;
  uncertaintyScore: number;
  uncertaintyNotes: string;
}

export interface DocumentValidationCheck {
  rule: string;
  status: 'passed' | 'warning' | 'failed' | 'unverified';
  detail: string;
  evidenceQuote: string;
  knowledgeCitationId?: string;
  knowledgeSourceTitle?: string;
}

export interface DocumentValidationResult {
  complianceStatus: DocumentComplianceStatus;
  summary: string;
  checks: DocumentValidationCheck[];
  knowledgeCitations: KnowledgeCitation[];
  warnings: string[];
}

export interface DocumentRecord {
  id: string;
  organizationId: string;
  title: string;
  category: DocumentCategory;
  description: string;
  validationFocus: string;
  tags: string[];
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  status: DocumentStatus;
  lastActiveStatus?: 'queued' | 'processing' | 'completed' | 'needs_review' | 'failed';
  processingStage: DocumentProcessingStage;
  extractionMethod: DocumentExtractionMethod;
  extractedCharCount: number;
  rawExtractedTextPreview: string;
  fullExtractedText: string;
  extractedFacts: DocumentExtractedFact[];
  tables: DocumentExtractedTable[];
  missingInformation: DocumentMissingInfoItem[];
  unreadableSections: DocumentUnreadableSection[];
  aiAnalysis: DocumentAiAnalysis | null;
  validationResult: DocumentValidationResult | null;
  linkedKnowledgeSourceId: string;
  errorMessage: string;
  uploadedBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentProcessingJob {
  id: string;
  organizationId: string;
  documentId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  stage: DocumentProcessingStage;
  errorMessage: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  triggeredBy: string;
  startedAt: string;
  completedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDashboardSummary {
  totalDocuments: number;
  activeDocuments: number;
  processingOrQueued: number;
  completedDocuments: number;
  needsReviewDocuments: number;
  failedDocuments: number;
  archivedDocuments: number;
  totalSizeBytes: number;
}

export interface DocumentsOverviewResponse {
  organizationId: string;
  summary: DocumentDashboardSummary;
  documents: DocumentRecord[];
}

export interface DocumentDetailResponse {
  document: DocumentRecord;
  processingJobs: DocumentProcessingJob[];
}

export interface DocumentMutationResponse {
  document: DocumentRecord;
  processingJob: DocumentProcessingJob;
}

export type ApprovalSourceType =
  | 'orchestrator'
  | 'integration'
  | 'specialist_agent'
  | 'document_intelligence'
  | 'workflow'
  | 'manual';

export type ApprovalRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type ApprovalReviewerRoleRequirement = 'admin' | 'specialist_or_admin';

export type ApprovalStatus =
  | 'pending'
  | 'in_review'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'execution_failed'
  | 'cancelled';

export type ApprovalAuditEventType =
  | 'created'
  | 'assigned'
  | 'commented'
  | 'changes_requested'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'execution_failed'
  | 'cancelled';

export type ApprovalCommentType =
  | 'comment'
  | 'change_request'
  | 'resubmission'
  | 'decision_note';

export type ApprovalNotificationEventType =
  | 'approval_requested'
  | 'reviewer_assigned'
  | 'changes_requested'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'execution_failed'
  | 'comment_added';

export type ApprovalNotificationSeverity = 'info' | 'warning' | 'success' | 'error';

export interface ApprovalSupportingReference {
  id: string;
  type:
    | 'knowledge_source'
    | 'document'
    | 'orchestrator_step'
    | 'agent_execution'
    | 'integration_action'
    | 'policy_rule';
  title: string;
  detail: string;
  sourceId?: string;
}

export interface ApprovalComparisonDiff {
  field: string;
  originalValue: string;
  proposedValue: string;
  note?: string;
}

export interface ApprovalComparisonFact {
  key: string;
  value: string;
  source?: string;
}

export interface ApprovalComparisonSection {
  originalLabel: string;
  originalSummary: string;
  originalFacts: ApprovalComparisonFact[];
  proposedLabel: string;
  proposedSummary: string;
  proposedPayload: Record<string, unknown> | null;
  differences: ApprovalComparisonDiff[];
}

export interface ApprovalRequestRecord {
  id: string;
  organizationId: string;
  sourceType: ApprovalSourceType;
  sourceTaskId: string;
  sourceStepId: string;
  sourceDocumentId: string;
  sourceExecutionId: string;
  sourceIntegrationApprovalId: string;
  sourceWorkflowRunId: string;
  title: string;
  actionSummary: string;
  riskLevel: ApprovalRiskLevel;
  requiredReviewerRole: ApprovalReviewerRoleRequirement;
  status: ApprovalStatus;
  requestedBy: string;
  requestedByEmail: string;
  assignedReviewerId: string;
  reviewedBy: string;
  aiConfidenceScore: number;
  uncertaintyLevel: 'low' | 'medium' | 'high';
  aiExplanation: string;
  originalPreview: string;
  proposedPreview: string;
  comparison: ApprovalComparisonSection;
  supportingReferences: ApprovalSupportingReference[];
  decisionNote: string;
  changeRequestNote: string;
  executionSummary: string;
  canExecuteOnApprove: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalCommentRecord {
  id: string;
  organizationId: string;
  approvalId: string;
  authorId: string;
  authorName: string;
  authorRole: OrganizationRole;
  commentType: ApprovalCommentType;
  body: string;
  createdAt: string;
}

export interface ApprovalAuditRecord {
  id: string;
  organizationId: string;
  approvalId: string;
  actorId: string;
  actorEmail: string;
  actorRole: OrganizationRole | 'system';
  eventType: ApprovalAuditEventType;
  fromStatus: string;
  toStatus: string;
  note: string;
  createdAt: string;
}

export interface ApprovalNotificationRecord {
  id: string;
  organizationId: string;
  approvalId: string;
  recipientUserId: string;
  eventType: ApprovalNotificationEventType;
  title: string;
  message: string;
  severity: ApprovalNotificationSeverity;
  read: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalDashboardSummary {
  totalRequests: number;
  pendingCount: number;
  inReviewCount: number;
  changesRequestedCount: number;
  approvedCount: number;
  executedCount: number;
  executionFailedCount: number;
  rejectedCount: number;
  assignedToMeCount: number;
  unreadNotificationCount: number;
}

export interface ApprovalReviewerCandidate {
  userId: string;
  role: OrganizationRole;
  roleLabel?: string;
  email?: string;
  canReviewHighRisk?: boolean;
  status: 'active' | 'invited' | 'suspended';
  displayLabel: string;
}

export interface ApprovalReviewerPermissions {
  userRole: OrganizationRole;
  canReview: boolean;
  canAssign: boolean;
  canResubmit: boolean;
  blockReason: string;
}

export interface ApprovalOverviewResponse {
  organizationId: string;
  userRole: OrganizationRole;
  summary: ApprovalDashboardSummary;
  requests: ApprovalRequestRecord[];
  reviewers: ApprovalReviewerCandidate[];
  notifications: ApprovalNotificationRecord[];
}

export interface ApprovalDetailResponse {
  approval: ApprovalRequestRecord;
  permissions: ApprovalReviewerPermissions;
  comments: ApprovalCommentRecord[];
  auditHistory: ApprovalAuditRecord[];
  reviewers: ApprovalReviewerCandidate[];
  linkedDocument: DocumentRecord | null;
  linkedTaskBundle: OrchestrationTaskBundle | null;
}

export interface ApprovalMutationResponse {
  approval: ApprovalRequestRecord;
  auditHistory: ApprovalAuditRecord[];
  comments: ApprovalCommentRecord[];
  notifications: ApprovalNotificationRecord[];
}

export interface ApprovalDecisionResponse {
  approval: ApprovalRequestRecord;
  executionResult?: { summary: string; data?: unknown };
  executionFailed?: boolean;
  executionError?: string;
}

export type WorkflowCategory =
  | 'operations'
  | 'compliance'
  | 'research'
  | 'document_intake'
  | 'custom';

export type WorkflowStatus = 'draft' | 'active' | 'paused' | 'archived';

export type WorkflowTriggerType = 'manual' | 'event' | 'schedule_ready';

export type WorkflowFailurePolicy =
  | 'fail_fast'
  | 'retry_then_fail'
  | 'continue_on_branch';

export type WorkflowStepType =
  | 'trigger'
  | 'knowledge_search'
  | 'specialist_agent'
  | 'orchestrator_task'
  | 'condition'
  | 'human_approval'
  | 'output';

export type WorkflowRunStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type WorkflowRunTriggerSource =
  | 'manual'
  | 'event'
  | 'schedule_ready'
  | 'orchestrator';

export type WorkflowStepRunStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'awaiting_approval'
  | 'failed'
  | 'skipped';

export type WorkflowAuditEventType =
  | 'run_queued'
  | 'run_started'
  | 'step_started'
  | 'step_completed'
  | 'step_retried'
  | 'step_failed'
  | 'branch_evaluated'
  | 'approval_requested'
  | 'approval_approved'
  | 'approval_rejected'
  | 'run_paused'
  | 'run_resumed'
  | 'run_cancelled'
  | 'run_completed'
  | 'run_failed';

export type WorkflowConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'greater_than'
  | 'less_than'
  | 'exists'
  | 'is_true'
  | 'is_false';

export interface WorkflowConditionRule {
  field: string;
  operator: WorkflowConditionOperator;
  value: string;
}

export interface WorkflowEdgeDefinition {
  id: string;
  sourceStepId: string;
  targetStepId: string;
  label: string;
  isDefault: boolean;
  matchMode: 'all' | 'any';
  rules: WorkflowConditionRule[];
}

export interface WorkflowStepConfig {
  triggerEventName?: string;
  sampleInputJson?: string;
  queryTemplate?: string;
  collectionId?: string;
  resultLimit?: number;
  agentId?: SpecialistAgentId;
  promptTemplate?: string;
  requestedTools?: string[];
  orchestratorPromptTemplate?: string;
  conditionDescription?: string;
  approvalTitle?: string;
  approvalSummary?: string;
  riskLevel?: ApprovalRiskLevel;
  requiredReviewerRole?: ApprovalReviewerRoleRequirement;
  assignedReviewerId?: string;
  outputTemplate?: string;
  maxRetries?: number;
}

export interface WorkflowStepDefinition {
  id: string;
  type: WorkflowStepType;
  title: string;
  description: string;
  position: {
    x: number;
    y: number;
  };
  config: WorkflowStepConfig;
}

export interface WorkflowDefinitionRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  category: WorkflowCategory;
  status: WorkflowStatus;
  triggerType: WorkflowTriggerType;
  activeVersionId: string;
  activeVersionNumber: number;
  stepCount: number;
  failurePolicy: WorkflowFailurePolicy;
  defaultMaxRetries: number;
  preventDuplicateActiveRuns: boolean;
  deduplicationWindowSeconds: number;
  maxConcurrentRuns: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowVersionRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  versionNumber: number;
  changeNote: string;
  steps: WorkflowStepDefinition[];
  edges: WorkflowEdgeDefinition[];
  stepCount: number;
  stepsSummary: string;
  createdBy: string;
  createdAt: string;
}

export interface WorkflowRunRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  workflowVersionId: string;
  workflowName: string;
  versionNumber: number;
  status: WorkflowRunStatus;
  triggerSource: WorkflowRunTriggerSource;
  triggeredBy: string;
  currentStepId: string;
  pendingApprovalId: string;
  idempotencyKey: string;
  inputPayload: Record<string, unknown>;
  contextState: Record<string, unknown>;
  executedStepIds: string[];
  completedStepCount: number;
  totalStepCount: number;
  retryCount: number;
  finalSummary: string;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStepRunRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  runId: string;
  stepId: string;
  stepType: WorkflowStepType;
  stepTitle: string;
  status: WorkflowStepRunStatus;
  attemptCount: number;
  maxRetries: number;
  agentId: string;
  approvalId: string;
  branchTaken: string;
  inputSnapshot: Record<string, unknown> | null;
  outputData: Record<string, unknown> | null;
  outputSummary: string;
  errorMessage: string;
  totalTokens: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowAuditLogRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  runId: string;
  actorId: string;
  actorRole: OrganizationRole | 'system';
  eventType: WorkflowAuditEventType;
  stepId: string;
  message: string;
  createdAt: string;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: WorkflowCategory;
  triggerType: WorkflowTriggerType;
  failurePolicy: WorkflowFailurePolicy;
  defaultMaxRetries: number;
  steps: WorkflowStepDefinition[];
  edges: WorkflowEdgeDefinition[];
}

export interface WorkflowDashboardSummary {
  totalWorkflows: number;
  activeWorkflows: number;
  draftWorkflows: number;
  pausedWorkflows: number;
  totalRuns: number;
  runningOrQueuedRuns: number;
  awaitingApprovalRuns: number;
  completedRuns: number;
  failedRuns: number;
}

export interface WorkflowOverviewResponse {
  organizationId: string;
  userRole: OrganizationRole;
  canAuthorWorkflows: boolean;
  canControlRuns: boolean;
  canDeleteWorkflows: boolean;
  summary: WorkflowDashboardSummary;
  workflows: WorkflowDefinitionRecord[];
  recentRuns: WorkflowRunRecord[];
  templates: WorkflowTemplate[];
}

export interface WorkflowDetailResponse {
  workflow: WorkflowDefinitionRecord;
  activeVersion: WorkflowVersionRecord;
  versions: WorkflowVersionRecord[];
  runs: WorkflowRunRecord[];
  canAuthorWorkflows: boolean;
  canDeleteWorkflows: boolean;
}

export interface WorkflowRunDetailResponse {
  run: WorkflowRunRecord;
  workflow: WorkflowDefinitionRecord;
  version: WorkflowVersionRecord;
  stepRuns: WorkflowStepRunRecord[];
  auditLogs: WorkflowAuditLogRecord[];
}

export type PermissionKey =
  | 'workspace:view'
  | 'workspace:manage'
  | 'workspace:delete'
  | 'team:view'
  | 'team:invite'
  | 'team:manage_roles'
  | 'team:manage_permissions'
  | 'team:remove_member'
  | 'ai:chat'
  | 'orchestrator:run'
  | 'agents:view'
  | 'agents:execute'
  | 'agents:configure'
  | 'knowledge:view'
  | 'knowledge:manage'
  | 'documents:view'
  | 'documents:manage'
  | 'documents:delete'
  | 'workflows:view'
  | 'workflows:author'
  | 'workflows:execute'
  | 'workflows:delete'
  | 'approvals:view'
  | 'approvals:create'
  | 'approvals:review'
  | 'approvals:review_high_risk'
  | 'integrations:view'
  | 'integrations:execute'
  | 'integrations:manage'
  | 'analytics:view'
  | 'audit:view'
  | 'billing:view'
  | 'billing:manage'
  | 'sales:view'
  | 'sales:manage'
  | 'sales:reports'
  | 'sales:delete';

export type PermissionCategoryId =
  | 'workspace'
  | 'team'
  | 'ai'
  | 'agents'
  | 'knowledge'
  | 'documents'
  | 'workflows'
  | 'approvals'
  | 'integrations'
  | 'billing'
  | 'sales'
  | 'audit';

export interface PermissionCategoryMeta {
  id: PermissionCategoryId;
  label: string;
  description: string;
}

export interface PermissionDefinition {
  key: PermissionKey;
  category: PermissionCategoryId;
  label: string;
  description: string;
  sensitive: boolean;
}

export interface RoleDefinition {
  id: PrimaryOrganizationRole;
  label: string;
  description: string;
  hierarchyRank: number;
  isSystemProtected: boolean;
  defaultPermissions: PermissionKey[];
}

export type TeamInvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export type TeamAuditEventType =
  | 'member_invited'
  | 'invitation_resent'
  | 'invitation_revoked'
  | 'invitation_accepted'
  | 'role_assigned'
  | 'permissions_updated'
  | 'role_policy_updated'
  | 'member_suspended'
  | 'member_reactivated'
  | 'member_removed'
  | 'ownership_transferred';

export interface TeamInvitationPublicView {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  displayName: string;
  role: PrimaryOrganizationRole;
  status: TeamInvitationStatus;
  inviteCode?: string;
  invitedBy: string;
  invitedByEmail: string;
  acceptedByUserId: string;
  note: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrgRolePolicyRecord {
  organizationId: string;
  role: PrimaryOrganizationRole;
  permissions: PermissionKey[];
  isCustomized: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface TeamMemberView {
  id: string;
  organizationId: string;
  userId: string;
  email: string;
  displayName: string;
  rawRole: OrganizationRole;
  effectiveRole: PrimaryOrganizationRole;
  roleLabel: string;
  isOwner: boolean;
  status: MembershipStatus;
  rolePermissions: PermissionKey[];
  grantedPermissions: PermissionKey[];
  revokedPermissions: PermissionKey[];
  effectivePermissions: PermissionKey[];
  hasCustomOverrides: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TeamAuditLogRecord {
  id: string;
  organizationId: string;
  actorUserId: string;
  actorEmail: string;
  actorRole: OrganizationRole;
  eventType: TeamAuditEventType;
  targetUserId: string;
  targetEmail: string;
  summary: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface EffectiveMemberPermissions {
  organizationId: string;
  userId: string;
  rawRole: OrganizationRole;
  effectiveRole: PrimaryOrganizationRole;
  isOwner: boolean;
  rolePermissions: PermissionKey[];
  grantedPermissions: PermissionKey[];
  revokedPermissions: PermissionKey[];
  effectivePermissions: PermissionKey[];
}

export interface TeamDashboardSummary {
  totalMembers: number;
  activeMembers: number;
  suspendedMembers: number;
  pendingInvitations: number;
  ownerCount: number;
  customPolicyCount: number;
  customOverrideMemberCount: number;
}

export interface TeamOverviewResponse {
  organizationId: string;
  organizationName: string;
  currentUser: {
    userId: string;
    rawRole: OrganizationRole;
    effectiveRole: PrimaryOrganizationRole;
    isOwner: boolean;
    effectivePermissions: PermissionKey[];
  };
  summary: TeamDashboardSummary;
  members: TeamMemberView[];
  invitations: TeamInvitationPublicView[];
  rolePolicies: OrgRolePolicyRecord[];
  roles: RoleDefinition[];
  permissionCatalog: PermissionDefinition[];
  permissionCategories: PermissionCategoryMeta[];
  auditLogs: TeamAuditLogRecord[];
}

export interface TeamMemberApprovalLink {
  id: string;
  title: string;
  status: ApprovalStatus;
  riskLevel: ApprovalRiskLevel;
  relation: 'reviewed' | 'assigned' | 'requested';
  updatedAt: string;
}

export interface TeamMemberWorkflowRunLink {
  id: string;
  workflowId: string;
  workflowName: string;
  status: WorkflowRunStatus;
  createdAt: string;
}

export interface TeamMemberDetailResponse {
  organizationId: string;
  organizationName: string;
  member: TeamMemberView;
  recentApprovals: TeamMemberApprovalLink[];
  recentWorkflowRuns: TeamMemberWorkflowRunLink[];
  auditLogs: TeamAuditLogRecord[];
}

export type AnalyticsDatePreset = '7d' | '30d' | '90d' | 'all' | 'custom';

export type UsageModule =
  | 'ai_chat'
  | 'orchestrator'
  | 'specialist_agent'
  | 'document_intelligence'
  | 'workflow';

export type ActivityCategory =
  | 'ai'
  | 'orchestrator'
  | 'agents'
  | 'workflows'
  | 'documents'
  | 'knowledge'
  | 'approvals'
  | 'integrations'
  | 'billing'
  | 'sales';

export type ActivityStatus = 'success' | 'warning' | 'error' | 'info';

export type SecurityAuditCategory =
  | 'rbac'
  | 'auth'
  | 'access_control'
  | 'governance'
  | 'integration_security'
  | 'data_lifecycle'
  | 'billing';

export type SecurityAuditSeverity = 'low' | 'medium' | 'high' | 'critical';

export type AnalyticsExportFormat = 'csv' | 'json' | 'markdown';
export type AnalyticsExportScope = 'summary' | 'activity' | 'audit' | 'full';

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

export interface AnalyticsPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface UsageEventsResponse {
  organizationId: string;
  dateRange: AnalyticsDateRange;
  items: UsageEventRecord[];
  pagination: AnalyticsPaginationMeta;
  totals: {
    requests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
}

export interface ActivityFeedResponse {
  organizationId: string;
  dateRange: AnalyticsDateRange;
  items: ActivityEventRecord[];
  pagination: AnalyticsPaginationMeta;
  facets: {
    categories: Array<{ category: ActivityCategory; count: number }>;
    statuses: Array<{ status: ActivityStatus; count: number }>;
  };
}

export interface SecurityAuditFeedResponse {
  organizationId: string;
  dateRange: AnalyticsDateRange;
  items: SecurityAuditLogRecord[];
  pagination: AnalyticsPaginationMeta;
  facets: {
    categories: Array<{ category: SecurityAuditCategory; count: number }>;
    severities: Array<{ severity: SecurityAuditSeverity; count: number }>;
  };
}

export type BillingInterval = 'monthly' | 'annual';

export type SubscriptionStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'incomplete'
  | 'unpaid'
  | 'paused';

export type UsageMetricKey =
  | 'teamMembers'
  | 'aiRequests'
  | 'aiTokens'
  | 'agentRuns'
  | 'workflowRuns'
  | 'documents';

export interface PlanLimits {
  teamMembers: number;
  aiRequests: number;
  aiTokens: number;
  agentRuns: number;
  workflowRuns: number;
  documents: number;
}

export interface BillingPlanDefinition {
  id: OrganizationPlan;
  name: string;
  tagline: string;
  description: string;
  badge: string;
  highlighted: boolean;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  currency: 'USD';
  limits: PlanLimits;
  features: string[];
  stripeMonthlyConfigured: boolean;
  stripeAnnualConfigured: boolean;
}

export interface PlanComparisonRow {
  id: string;
  label: string;
  category: 'Quotas' | 'Platform' | 'Security & Governance';
  starter: string;
  business: string;
  enterprise: string;
}

export interface PaymentMethodSummary {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  funding: string;
  isDefault: boolean;
}

export interface OrganizationSubscriptionRecord {
  id: string;
  organizationId: string;
  plan: OrganizationPlan;
  effectiveLimitPlan: OrganizationPlan;
  billingInterval: BillingInterval;
  status: SubscriptionStatus;
  provider: 'stripe' | 'none';
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripePriceId: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string;
  pastDueSince: string;
  latestInvoiceId: string;
  latestPaymentError: string;
  defaultPaymentMethod: PaymentMethodSummary | null;
  lastVerifiedSyncAt: string;
  createdAt: string;
  updatedAt: string;
}

export type BillingInvoiceStatus =
  | 'draft'
  | 'open'
  | 'paid'
  | 'void'
  | 'uncollectible';

export interface BillingInvoiceRecord {
  id: string;
  organizationId: string;
  stripeInvoiceId: string;
  number: string;
  status: BillingInvoiceStatus;
  currency: string;
  amountDueCents: number;
  amountPaidCents: number;
  amountRemainingCents: number;
  periodStart: string;
  periodEnd: string;
  hostedInvoiceUrl: string;
  invoicePdfUrl: string;
  billingReason: string;
  createdAt: string;
}

export type BillingEventStatus = 'info' | 'success' | 'warning' | 'error';

export interface BillingEventLogRecord {
  id: string;
  organizationId: string;
  eventType: string;
  status: BillingEventStatus;
  source: 'stripe_webhook' | 'stripe_sync' | 'billing_api' | 'quota_enforcement';
  stripeEventId: string;
  actorUserId: string;
  actorEmail: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export type UsageWarningLevel = 'ok' | 'warning' | 'exceeded';

export interface UsageMetricStatus {
  metric: UsageMetricKey;
  label: string;
  unit: string;
  used: number;
  limit: number;
  remaining: number;
  percentUsed: number;
  warningLevel: UsageWarningLevel;
}

export interface BillingUsageSummary {
  organizationId: string;
  periodStart: string;
  periodEnd: string;
  effectivePlan: OrganizationPlan;
  metrics: UsageMetricStatus[];
  warnings: Array<{
    metric: UsageMetricKey;
    level: 'warning' | 'exceeded';
    message: string;
  }>;
  hasWarnings: boolean;
  hasExceeded: boolean;
}

export interface StripeConfigurationStatus {
  provider: 'stripe';
  configured: boolean;
  webhookConfigured: boolean;
  publishableKeyConfigured: boolean;
  configuredPrices: {
    businessMonthly: boolean;
    businessAnnual: boolean;
    enterpriseMonthly: boolean;
    enterpriseAnnual: boolean;
  };
  missingEnvVars: string[];
}

export interface BillingOverviewResponse {
  organizationId: string;
  organizationName: string;
  capabilities: {
    canViewBilling: boolean;
    canManageBilling: boolean;
  };
  providerStatus: StripeConfigurationStatus;
  plans: BillingPlanDefinition[];
  comparisonRows: PlanComparisonRow[];
  subscription: OrganizationSubscriptionRecord;
  paymentMethods: PaymentMethodSummary[];
  invoices: BillingInvoiceRecord[];
  billingEvents: BillingEventLogRecord[];
  usage: BillingUsageSummary;
}

export interface BillingCheckoutSessionResponse {
  sessionId: string;
  url: string;
  plan: Exclude<OrganizationPlan, 'starter'>;
  billingInterval: BillingInterval;
}

export interface BillingPortalSessionResponse {
  sessionId: string;
  url: string;
}

export interface BillingSyncResponse {
  verified: boolean;
  message: string;
  overview: BillingOverviewResponse;
}

export interface BillingChangePlanResponse {
  action: 'updated' | 'checkout_required' | 'cancel_scheduled' | 'no_change';
  message: string;
  checkoutUrl?: string;
  sessionId?: string;
  overview: BillingOverviewResponse;
}

export * from './sales';


export type MarketingResourceKind =
  | 'goal' | 'strategy' | 'campaign' | 'campaign_channel' | 'content_item' | 'product_service' | 'competitor'
  | 'media_asset' | 'social_account' | 'email_campaign' | 'contact'
  | 'audience_segment' | 'lead' | 'analytics';
export type MarketingResourceStatus = 'draft' | 'active' | 'paused' | 'archived' | 'completed';
export type MarketingImageProviderId = 'openai'|'gemini';
export interface MarketingImageModelCapability {
 provider:MarketingImageProviderId;model:string;aspectRatios:string[];resolutions:string[];outputFormats:string[];
 supportsTextToImage:boolean;supportsImageToImage:boolean;maxReferenceImages:number;supportsNativeVariations:boolean;
}
export interface MarketingImageProviderConfiguration {providers:{id:MarketingImageProviderId;configured:boolean;models:MarketingImageModelCapability[]}[]}
export interface MarketingImageJobRecord {
 id:string;organizationId:string;createdBy:string;provider:MarketingImageProviderId;model:string;operation:'generate'|'edit';
 status:'queued'|'running'|'succeeded'|'failed';aspectRatio:string;resolution:string;outputFormat:string;
 requestedCount:number;completedCount:number;assetIds:string[];usage:{inputTokens?:number;outputTokens?:number;totalTokens?:number};
 estimatedCostUsd:number|null;costStatus:'provider_did_not_report_cost'|'estimate_unavailable';
 errorCode?:string;errorMessage?:string;createdAt:string;updatedAt:string;completedAt?:string;
}
export interface MarketingGeneratedImageData {assetId:string;mimeType:string;base64Data:string}
export type MarketingCampaignChannel = 'facebook'|'instagram'|'linkedin'|'tiktok'|'youtube'|'email'|'website_blog'|'google_ads';
export interface MarketingCampaignRecord { objective:string; targetAudience:string; channels:MarketingCampaignChannel[]; budget:{currency:string;amountMinor:number}; startsAt?:string; endsAt?:string; approvalId?:string; workflowId?:string; activities:{id?:string;channel:MarketingCampaignChannel;title:string;description:string;status:'planned'|'in_progress'|'completed'|'cancelled'}[]; }
export interface MarketingCampaignHistoryRecord {id:string;action:string;actorUserId:string;note?:string;createdAt:string}
export interface MarketingResourceRecord {
  id: string;
  organizationId: string;
  kind: MarketingResourceKind;
  name: string;
  summary: string;
  details?: string;
  status: MarketingResourceStatus;
  tags: string[];
  referenceIds: string[];
  createdAt: string;
  updatedAt: string;
  campaign?: MarketingCampaignRecord;
  history?: MarketingCampaignHistoryRecord[];
}
export interface MarketingSettingsRecord {
  organizationId: string;
  enabled: boolean;
  defaultMode: 'assistant' | 'autonomous';
  approvalRequiredForExternalWrites: boolean;
  autonomyBudget: {
    currency: string;
    perOperationLimitMinor: number;
    rollingPeriodLimitMinor: number;
    rollingPeriodDays: number;
  };
  allowedChannels: string[];
  updatedAt: string;
}
export interface MarketingBrandProfileRecord {
  organizationId: string;
  brandName: string;
  tagline: string;
  websiteUrl: string;
  industry: string;
  audienceSummary: string;
  companyDescription: string;
  targetMarkets: string[];
  customerProfiles: string[];
  pricingInformation: string;
  uniqueSellingPropositions: string[];
  brandGuidelines: string;
  brandImageAssetIds: string[];
  voiceTraits: string[];
  prohibitedClaims: string[];
  primaryColor: string;
  secondaryColor: string;
  logoAssetId: string;
  createdAt: string;
  updatedAt: string;
}

export type MarketingVideoProviderId='byteplus_seedance'|'google_veo';
export interface MarketingVideoModelCapability {
 provider:MarketingVideoProviderId;model:string;aspectRatios:string[];durations:number[];resolutions:string[];referenceMimeTypes:string[];
 textToVideo:boolean;imageToVideo:boolean;maxVariations:number;
}
export interface MarketingVideoProviderConfiguration {providers:{id:MarketingVideoProviderId;configured:boolean;models:MarketingVideoModelCapability[]}[]}
export interface MarketingVideoJobRecord {
 id:string;organizationId:string;createdBy:string;provider:MarketingVideoProviderId;model:string;
 status:'queued'|'running'|'succeeded'|'failed';allowFallback:boolean;fallbackFrom?:MarketingVideoProviderId;aspectRatio:string;durationSeconds:number;resolution:string;
 assetId?:string;usage:{inputTokens?:number;outputTokens?:number;totalTokens?:number};
 estimatedCostUsd:number|null;costStatus:'provider_did_not_report_cost'|'estimate_unavailable';
 retryCount:number;errorCode?:string;errorMessage?:string;createdAt:string;updatedAt:string;completedAt?:string;
}
