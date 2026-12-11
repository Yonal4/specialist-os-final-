import { AppError } from '../errors.ts';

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

export type IntegrationLogEventType =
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

export type IntegrationApprovalStatus =
  | 'pending'
  | 'approved'
  | 'declined'
  | 'executed'
  | 'failed';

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

export interface IntegrationCredentialsSecret {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string;
  shopDomain?: string;
  accountReference?: string;
  tokenType?: string;
  grantedScopes?: string[];
}

export interface IntegrationConnectionRecord {
  id: string;
  organizationId: string;
  providerId: IntegrationProviderId;
  status: Exclude<IntegrationConnectionStatus, 'not_configured'>;
  accountLabel: string;
  accountEmail: string;
  externalAccountId: string;
  scopes: string[];
  consentAccepted: boolean;
  consentAcceptedAt: string;
  connectedBy: string;
  lastSyncedAt: string;
  lastError: string;
  encryptedCredentials: string;
  createdAt: string;
  updatedAt: string;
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
  inputPayload: Record<string, string>;
  status: IntegrationApprovalStatus;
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
  eventType: IntegrationLogEventType;
  status: 'success' | 'warning' | 'error';
  message: string;
  createdAt: string;
}

export class IntegrationNotConfiguredError extends AppError {
  constructor(providerName: string, missingEnvVars: string[]) {
    super(
      `${providerName} is not configured on the server yet. Missing: ${missingEnvVars.join(', ')}`,
      400,
      'INTEGRATION_NOT_CONFIGURED',
      { missingEnvVars }
    );
  }
}

export class IntegrationTokenExpiredError extends AppError {
  constructor(message = 'The integration authorization token has expired. Please reconnect.') {
    super(message, 401, 'INTEGRATION_TOKEN_EXPIRED');
  }
}

export class UpstreamRateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(providerName: string, retryAfterSeconds: number) {
    super(
      `${providerName} rate limit reached. Please retry in ${retryAfterSeconds} second(s).`,
      429,
      'UPSTREAM_RATE_LIMITED',
      { retryAfterSeconds }
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class UpstreamProviderError extends AppError {
  constructor(providerName: string, message: string, statusCode = 502) {
    super(`${providerName}: ${message}`, statusCode, 'UPSTREAM_PROVIDER_ERROR');
  }
}
