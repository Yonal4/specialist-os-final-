import type {
  ActivityCategory,
  ActivityFeedResponse,
  ActivityStatus,
  AiAttachmentUpload,
  AiConversation,
  AiMessage,
  AiUsageRecord,
  AiUsageSummary,
  AnalyticsDatePreset,
  AnalyticsExportFormat,
  AnalyticsExportScope,
  AnalyticsOverviewResponse,
  ApprovalAuditRecord,
  ApprovalCommentRecord,
  ApprovalDecisionResponse,
  ApprovalDetailResponse,
  ApprovalMutationResponse,
  ApprovalNotificationRecord,
  ApprovalOverviewResponse,
  ApprovalRequestRecord,
  ApprovalRiskLevel,
  ApprovalSourceType,
  ApprovalStatus,
  ApprovalSupportingReference,
  AuthUser,
  BillingChangePlanResponse,
  BillingCheckoutSessionResponse,
  BillingInterval,
  BillingOverviewResponse,
  BillingPortalSessionResponse,
  BillingSyncResponse,
  CreateOrganizationPayload,
  DocumentCategory,
  DocumentDetailResponse,
  DocumentMutationResponse,
  DocumentRecord,
  DocumentStatus,
  DocumentsOverviewResponse,
  EffectiveMemberPermissions,
  IntegrationActivityLogRecord,
  IntegrationApprovalRecord,
  IntegrationConnectionView,
  IntegrationMarketplaceItem,
  IntegrationProviderId,
  KnowledgeCitation,
  KnowledgeCollectionRecord,
  KnowledgeOverviewResponse,
  KnowledgeProcessingStatus,
  KnowledgeItemStatus,
  KnowledgeSearchResponse,
  KnowledgeSourceDetailResponse,
  KnowledgeSourceMutationResponse,
  KnowledgeSourceRecord,
  MembershipStatus,
  MessageFeedback,
  MarketingBrandProfileRecord,
  MarketingGeneratedImageData,
  MarketingVideoJobRecord,
  MarketingVideoProviderConfiguration,
  MarketingVideoProviderId,
  MarketingImageJobRecord,
  MarketingImageProviderConfiguration,
  MarketingImageProviderId,
  MarketingResourceKind,
  MarketingResourceRecord,
  MarketingResourceStatus,
  MarketingSettingsRecord,
  OrchestrationExecutionLog,
  OrchestrationStepRecord,
  OrchestrationTaskBundle,
  OrchestrationTaskRecord,
  OrchestratorCapabilities,
  OrganizationBundle,
  OrganizationMembership,
  OrganizationPlan,
  OrganizationRole,
  OrgRolePolicyRecord,
  PermissionKey,
  PrimaryOrganizationRole,
  SalesArchitectureResponse,
  SalesCustomersListResponse,
  SalesFollowUpsListResponse,
  SalesLeadsListResponse,
  SalesOverviewResponse,
  SalesPipelineResponse,
  SalesReportsResponse,
  SalesThreadsListResponse,
  SecurityAuditCategory,
  SecurityAuditFeedResponse,
  SecurityAuditSeverity,
  SpecialistAgentConfigRecord,
  SpecialistAgentDetailResponse,
  SpecialistAgentDirectoryResponse,
  SpecialistAgentExecutionRecord,
  SpecialistAgentId,
  SpecialistAgentStatus,
  SpecialistAgentVersionRecord,
  TeamAuditLogRecord,
  TeamInvitationPublicView,
  TeamMemberDetailResponse,
  TeamMemberView,
  TeamOverviewResponse,
  UpdateOrganizationPayload,
  UpdateOrganizationProfilePayload,
  UsageEventsResponse,
  UsageModule,
  UserSessionView,
  WorkflowCategory,
  WorkflowDefinitionRecord,
  WorkflowDetailResponse,
  WorkflowEdgeDefinition,
  WorkflowFailurePolicy,
  WorkflowOverviewResponse,
  WorkflowRunDetailResponse,
  WorkflowRunRecord,
  WorkflowRunStatus,
  WorkflowRunTriggerSource,
  WorkflowStatus,
  WorkflowStepDefinition,
  WorkflowTriggerType,
  WorkflowVersionRecord,
} from '../types';
import { auth } from './firebase';
import { getCachedGoogleWorkspaceToken } from './googleWorkspace';

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly requestId?: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode: number,
    code = 'API_ERROR',
    requestId?: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export interface HealthResponse {
  status: 'ok';
  service: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
  database: {
    provider: string;
    configured: boolean;
    projectId: string | null;
    databaseId: string | null;
  };
  migrations: {
    count: number;
    latestVersion: string | null;
  };
}

export interface SystemFoundationResponse {
  product: string;
  apiVersion: string;
  multiTenant: {
    isolationMode: string;
    tenantKey: string;
  };
  databaseConfigured: boolean;
  modules: Record<string, string>;
}

export interface AuthSessionResponse {
  user: AuthUser;
  session: {
    id: string;
    deviceLabel: string;
    createdAt: string;
    expiresAt: string;
  };
}

export interface AuthMeResponse {
  user: AuthUser;
  sessionId: string | null;
}

export interface StreamCallbacks {
  onStart?: (payload: {
    conversation: AiConversation;
    userMessage: AiMessage;
    assistantMessageId: string;
    provider: string;
    model: string;
    taskId?: string;
    executionMode?: 'direct' | 'orchestrator';
  }) => void;
  onTaskUpdate?: (bundle: OrchestrationTaskBundle) => void;
  onStepUpdate?: (payload: {
    step: OrchestrationStepRecord;
    task: OrchestrationTaskRecord;
  }) => void;
  onLog?: (log: OrchestrationExecutionLog) => void;
  onDelta?: (payload: { messageId: string; text: string }) => void;
  onStreamReset?: (payload: { messageId: string; model?: string }) => void;
  onDone?: (payload: {
    conversation: AiConversation;
    userMessage: AiMessage;
    assistantMessage: AiMessage;
    usageRecord?: AiUsageRecord;
    bundle?: OrchestrationTaskBundle;
  }) => void;
  onError?: (payload: {
    code: string;
    message: string;
    retryable?: boolean;
    conversation?: AiConversation;
    assistantMessage?: AiMessage;
    usageRecord?: AiUsageRecord;
  }) => void;
}

export interface OrchestratorRunCallbacks {
  onConversationStart?: (payload: {
    conversation: AiConversation;
    userMessage: AiMessage;
    assistantMessageId: string;
    taskId: string;
  }) => void;
  onTaskUpdate?: (bundle: OrchestrationTaskBundle) => void;
  onStepUpdate?: (payload: {
    step: OrchestrationStepRecord;
    task: OrchestrationTaskRecord;
  }) => void;
  onLog?: (log: OrchestrationExecutionLog) => void;
  onDelta?: (payload: { messageId: string; text: string }) => void;
  onStreamReset?: (payload: { messageId: string; model?: string }) => void;
  onDone?: (payload: {
    bundle: OrchestrationTaskBundle;
    conversation?: AiConversation;
    userMessage?: AiMessage;
    assistantMessage?: AiMessage;
  }) => void;
  onError?: (payload: {
    code: string;
    message: string;
    retryable?: boolean;
  }) => void;
}

const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '';

let sessionExpiredListener: (() => void) | null = null;
let inflightSessionRecovery: Promise<boolean> | null = null;
let inflightOrgRecovery: Promise<boolean> | null = null;

export function setSessionExpiredListener(listener: (() => void) | null): void {
  sessionExpiredListener = listener;
}

async function recoverServerSessionIfPossible(): Promise<boolean> {
  if (!auth.currentUser) return false;
  if (inflightSessionRecovery) return inflightSessionRecovery;

  inflightSessionRecovery = (async () => {
    try {
      const idToken = await auth.currentUser?.getIdToken(true);
      if (!idToken) return false;

      const sessionRes = await fetch(`${API_BASE_URL}/api/v1/auth/session`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ deviceLabel: 'Web Browser' }),
      });

      return sessionRes.ok;
    } catch {
      return false;
    } finally {
      inflightSessionRecovery = null;
    }
  })();

  return inflightSessionRecovery;
}

function extractOrgIdHint(path: string, body?: BodyInit | null): string | undefined {
  try {
    const qsIdx = path.indexOf('?');
    if (qsIdx !== -1) {
      const qs = new URLSearchParams(path.slice(qsIdx + 1));
      const fromQuery = qs.get('organizationId')?.trim();
      if (fromQuery && fromQuery !== 'personal') return fromQuery;
    }
    const orgPathMatch = path.match(
      /\/api\/v1\/(?:organizations|integrations|orchestrator\/[^/]+)\/([a-zA-Z0-9_-]+)/
    );
    if (
      orgPathMatch?.[1] &&
      orgPathMatch[1] !== 'personal' &&
      orgPathMatch[1] !== 'sync-firestore' &&
      orgPathMatch[1] !== 'executions' &&
      orgPathMatch[1] !== 'marketplace' &&
      orgPathMatch[1] !== 'capabilities'
    ) {
      return orgPathMatch[1];
    }
    if (typeof body === 'string' && body.trim().startsWith('{')) {
      const parsed = JSON.parse(body) as { organizationId?: unknown };
      if (
        typeof parsed.organizationId === 'string' &&
        parsed.organizationId.trim() &&
        parsed.organizationId.trim() !== 'personal'
      ) {
        return parsed.organizationId.trim();
      }
    }
  } catch {
    // Ignore parse errors
  }
  return undefined;
}

async function recoverMissingOrganizationIfPossible(
  orgIdHint?: string
): Promise<boolean> {
  if (!auth.currentUser) return false;
  if (inflightOrgRecovery) return inflightOrgRecovery;

  inflightOrgRecovery = (async () => {
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return false;

      const payload: {
        organizationIds?: string[];
        activeOrganizationId?: string;
      } = {};
      if (orgIdHint) {
        payload.organizationIds = [orgIdHint];
        payload.activeOrganizationId = orgIdHint;
      }

      const syncRes = await fetch(
        `${API_BASE_URL}/api/v1/organizations/sync-firestore`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            'X-Firebase-Id-Token': idToken,
          },
          body: JSON.stringify(payload),
        }
      );

      if (!syncRes.ok) return false;
      const body = (await syncRes.json()) as {
        organizations?: OrganizationBundle[];
      };
      return Array.isArray(body.organizations) && body.organizations.length > 0;
    } catch {
      return false;
    } finally {
      inflightOrgRecovery = null;
    }
  })();

  return inflightOrgRecovery;
}

async function fetchWithOrgRecovery(
  path: string,
  init: RequestInit
): Promise<Response> {
  const url = `${API_BASE_URL}${path}`;
  let response = await fetch(url, init);

  if (
    response.status === 401 &&
    !path.startsWith('/api/v1/auth/session') &&
    !path.startsWith('/api/v1/auth/logout') &&
    auth.currentUser
  ) {
    const recoveredSession = await recoverServerSessionIfPossible();
    if (recoveredSession) {
      response = await fetch(url, init);
    }
  }

  if (
    response.status === 404 &&
    !path.startsWith('/api/v1/organizations/sync-firestore')
  ) {
    try {
      const cloned = response.clone();
      const ct = cloned.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const errBody = (await cloned.json()) as ApiErrorPayload | null;
        if (errBody?.error?.message === 'Organization not found') {
          const hint = extractOrgIdHint(path, init.body);
          const recovered = await recoverMissingOrganizationIfPossible(hint);
          if (recovered) {
            return fetch(url, init);
          }
        }
      }
    } catch {
      // Fall through to original 404 response
    }
  }

  return response;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }

  const response = await fetchWithOrgRecovery(path, {
    ...options,
    credentials: 'include',
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const body = isJson ? await response.json() : null;

  if (!response.ok) {
    const errObj = (body as ApiErrorPayload | null)?.error;
    const errorCode = errObj?.code || 'HTTP_ERROR';
    if (response.status === 401 && errorCode === 'SESSION_EXPIRED' && sessionExpiredListener) {
      sessionExpiredListener();
    }
    throw new ApiClientError(
      errObj?.message || `Request failed with status ${response.status}`,
      response.status,
      errorCode,
      errObj?.requestId,
      errObj?.details
    );
  }

  return body as T;
}

async function downloadAuthorizedFile(
  path: string,
  fallbackFileName: string
): Promise<void> {
  const response = await fetchWithOrgRecovery(path, {
    method: 'GET',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
    },
  });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const errBody = contentType.includes('application/json')
      ? ((await response.json()) as ApiErrorPayload | null)
      : null;
    const errorCode = errBody?.error?.code || 'HTTP_ERROR';
    if (response.status === 401 && errorCode === 'SESSION_EXPIRED' && sessionExpiredListener) {
      sessionExpiredListener();
    }
    throw new ApiClientError(
      errBody?.error?.message || `Download failed with status ${response.status}`,
      response.status,
      errorCode,
      errBody?.error?.requestId,
      errBody?.error?.details
    );
  }

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const quotedMatch = disposition.match(/filename="([^"]+)"/i);
  let resolvedName = fallbackFileName;
  if (utf8Match?.[1]) {
    try {
      resolvedName = decodeURIComponent(utf8Match[1]);
    } catch {
      resolvedName = utf8Match[1];
    }
  } else if (quotedMatch?.[1]) {
    resolvedName = quotedMatch[1];
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = resolvedName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

async function streamSseRequest(
  path: string,
  bodyPayload: unknown,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  });
  const googleAccessToken = getCachedGoogleWorkspaceToken();
  if (googleAccessToken) {
    headers.set('X-Workspace-Access-Token', googleAccessToken);
  }

  const response = await fetchWithOrgRecovery(path, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: bodyPayload !== undefined ? JSON.stringify(bodyPayload) : undefined,
    signal,
  });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const errBody = contentType.includes('application/json')
      ? ((await response.json()) as ApiErrorPayload | null)
      : null;
    const errorCode = errBody?.error?.code || 'HTTP_ERROR';
    if (response.status === 401 && errorCode === 'SESSION_EXPIRED' && sessionExpiredListener) {
      sessionExpiredListener();
    }
    throw new ApiClientError(
      errBody?.error?.message || `Request failed with status ${response.status}`,
      response.status,
      errorCode,
      errBody?.error?.requestId,
      errBody?.error?.details
    );
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Streaming response body is unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchBlock = (block: string) => {
    const trimmed = block.trim();
    if (!trimmed) return;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }
    if (dataLines.length === 0) return;

    const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    if (eventName === 'user_message' || eventName === 'retry_started') {
      callbacks.onStart?.(
        parsed as unknown as Parameters<NonNullable<StreamCallbacks['onStart']>>[0]
      );
    } else if (eventName === 'task_update') {
      callbacks.onTaskUpdate?.(parsed as unknown as OrchestrationTaskBundle);
    } else if (eventName === 'step_update') {
      callbacks.onStepUpdate?.(
        parsed as unknown as Parameters<
          NonNullable<StreamCallbacks['onStepUpdate']>
        >[0]
      );
    } else if (eventName === 'log') {
      callbacks.onLog?.(parsed as unknown as OrchestrationExecutionLog);
    } else if (eventName === 'delta') {
      callbacks.onDelta?.(
        parsed as unknown as Parameters<NonNullable<StreamCallbacks['onDelta']>>[0]
      );
    } else if (eventName === 'stream_reset') {
      callbacks.onStreamReset?.(
        parsed as unknown as Parameters<NonNullable<StreamCallbacks['onStreamReset']>>[0]
      );
    } else if (eventName === 'done') {
      callbacks.onDone?.(
        parsed as unknown as Parameters<NonNullable<StreamCallbacks['onDone']>>[0]
      );
    } else if (eventName === 'error') {
      callbacks.onError?.(
        parsed as unknown as Parameters<NonNullable<StreamCallbacks['onError']>>[0]
      );
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let separatorIdx = buffer.indexOf('\n\n');
    while (separatorIdx !== -1) {
      const block = buffer.slice(0, separatorIdx);
      buffer = buffer.slice(separatorIdx + 2);
      dispatchBlock(block);
      separatorIdx = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    dispatchBlock(buffer);
  }
}

export const apiClient = {
  getHealth: () => apiRequest<HealthResponse>('/api/health'),
  getSystemFoundation: () =>
    apiRequest<SystemFoundationResponse>('/api/v1/system/foundation'),

  auth: {
    createSession: (
      idToken: string,
      payload?: { deviceLabel?: string; ttlMs?: number }
    ) =>
      apiRequest<AuthSessionResponse>('/api/v1/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload || {}),
      }),

    getMe: (idToken?: string) =>
      apiRequest<AuthMeResponse>('/api/v1/auth/me', {
        method: 'GET',
        headers: idToken
          ? {
              Authorization: `Bearer ${idToken}`,
            }
          : undefined,
      }),

    refreshVerification: (idToken: string) =>
      apiRequest<{ uid: string; emailVerified: boolean }>(
        '/api/v1/auth/refresh-verification',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
        }
      ),

    listSessions: () =>
      apiRequest<{ sessions: UserSessionView[] }>('/api/v1/auth/sessions', {
        method: 'GET',
      }),

    revokeSession: (sessionId: string) =>
      apiRequest<{ revoked: boolean; sessionId: string }>(
        `/api/v1/auth/sessions/${encodeURIComponent(sessionId)}/revoke`,
        {
          method: 'POST',
        }
      ),

    logout: () =>
      apiRequest<{ loggedOut: boolean }>('/api/v1/auth/logout', {
        method: 'POST',
      }),
  },

  organizations: {
    list: () =>
      apiRequest<{
        organizations: OrganizationBundle[];
        activeOrganizationId: string | null;
      }>('/api/v1/organizations', { method: 'GET' }),

    syncFromFirestore: (
      idToken: string,
      payload?: { organizationIds?: string[]; activeOrganizationId?: string }
    ) =>
      apiRequest<{
        organizations: OrganizationBundle[];
        activeOrganizationId: string | null;
        hydratedCount: number;
      }>('/api/v1/organizations/sync-firestore', {
        method: 'POST',
        headers: {
          'X-Firebase-Id-Token': idToken,
        },
        body: JSON.stringify(payload || {}),
      }),

    create: (payload: CreateOrganizationPayload) =>
      apiRequest<OrganizationBundle>('/api/v1/organizations', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    get: (organizationId: string) =>
      apiRequest<OrganizationBundle>(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    update: (organizationId: string, payload: UpdateOrganizationPayload) =>
      apiRequest<OrganizationBundle>(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),

    updateProfile: (
      organizationId: string,
      payload: UpdateOrganizationProfilePayload
    ) =>
      apiRequest<OrganizationBundle>(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/profile`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      ),

    switchActive: (organizationId: string) =>
      apiRequest<{ activeOrganizationId: string } & OrganizationBundle>(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/switch`,
        { method: 'POST' }
      ),

    listMemberships: (organizationId: string) =>
      apiRequest<{
        organizationId: string;
        memberships: OrganizationMembership[];
      }>(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/memberships`,
        { method: 'GET' }
      ),

    delete: (
      organizationId: string,
      payload: { confirmText: string; acknowledgeMemberRemoval?: boolean }
    ) =>
      apiRequest<{
        deleted: true;
        organizationId: string;
        nextActiveOrganizationId: string | null;
      }>(`/api/v1/organizations/${encodeURIComponent(organizationId)}`, {
        method: 'DELETE',
        body: JSON.stringify(payload),
      }),
  },

  ai: {
    listConversations: (params?: { organizationId?: string | null; search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.organizationId) {
        qs.set('organizationId', params.organizationId);
      }
      if (params?.search?.trim()) {
        qs.set('q', params.search.trim());
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return apiRequest<{ conversations: AiConversation[] }>(
        `/api/v1/ai/conversations${suffix}`,
        { method: 'GET' }
      );
    },

    createConversation: (payload: {
      organizationId?: string | null;
      title?: string;
    }) =>
      apiRequest<{ conversation: AiConversation }>('/api/v1/ai/conversations', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: payload.organizationId || undefined,
          title: payload.title,
        }),
      }),

    getConversation: (conversationId: string) =>
      apiRequest<{ conversation: AiConversation; messages: AiMessage[] }>(
        `/api/v1/ai/conversations/${encodeURIComponent(conversationId)}`,
        { method: 'GET' }
      ),

    updateConversation: (
      conversationId: string,
      payload: { title?: string; status?: 'active' | 'archived' }
    ) =>
      apiRequest<{ conversation: AiConversation }>(
        `/api/v1/ai/conversations/${encodeURIComponent(conversationId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),

    deleteConversation: (conversationId: string) =>
      apiRequest<{ deleted: true; id: string }>(
        `/api/v1/ai/conversations/${encodeURIComponent(conversationId)}`,
        { method: 'DELETE' }
      ),

    streamMessage: (
      conversationId: string,
      payload: {
        content: string;
        attachments?: AiAttachmentUpload[];
        mode?: 'direct' | 'auto';
      },
      callbacks: StreamCallbacks,
      signal?: AbortSignal
    ) =>
      streamSseRequest(
        `/api/v1/ai/conversations/${encodeURIComponent(conversationId)}/messages`,
        payload,
        callbacks,
        signal
      ),

    retryMessage: (
      conversationId: string,
      messageId: string,
      callbacks: StreamCallbacks,
      signal?: AbortSignal
    ) =>
      streamSseRequest(
        `/api/v1/ai/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/retry`,
        {},
        callbacks,
        signal
      ),

    setFeedback: (
      conversationId: string,
      messageId: string,
      feedback: MessageFeedback
    ) =>
      apiRequest<{ message: AiMessage }>(
        `/api/v1/ai/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/feedback`,
        {
          method: 'PATCH',
          body: JSON.stringify({ feedback }),
        }
      ),

    getUsage: (organizationId?: string | null) => {
      const qs = organizationId
        ? `?organizationId=${encodeURIComponent(organizationId)}`
        : '';
      return apiRequest<{ usage: AiUsageSummary }>(`/api/v1/ai/usage${qs}`, {
        method: 'GET',
      });
    },
  },

  integrations: {
    list: (organizationId: string) =>
      apiRequest<{
        organizationId: string;
        integrations: IntegrationMarketplaceItem[];
      }>(
        `/api/v1/integrations?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    getDetail: (organizationId: string, providerId: IntegrationProviderId) =>
      apiRequest<
        IntegrationMarketplaceItem & { logs: IntegrationActivityLogRecord[] }
      >(
        `/api/v1/integrations/${encodeURIComponent(providerId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    getOAuthUrl: (params: {
      organizationId: string;
      providerId: IntegrationProviderId;
      consentAccepted: boolean;
      shop?: string;
    }) => {
      const qs = new URLSearchParams({
        organizationId: params.organizationId,
        consentAccepted: String(params.consentAccepted),
      });
      if (params.shop?.trim()) {
        qs.set('shop', params.shop.trim());
      }
      return apiRequest<{
        url: string;
        providerId: IntegrationProviderId;
        organizationId: string;
      }>(
        `/api/v1/integrations/${encodeURIComponent(params.providerId)}/oauth/url?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    connect: (params: {
      organizationId: string;
      providerId: IntegrationProviderId;
      consentAccepted: boolean;
      googleAccessToken?: string;
      accountReference?: string;
      testTrackingNumber?: string;
    }) =>
      apiRequest<{ connection: IntegrationConnectionView }>(
        `/api/v1/integrations/${encodeURIComponent(params.providerId)}/connect`,
        {
          method: 'POST',
          headers: params.googleAccessToken
            ? { 'X-Workspace-Access-Token': params.googleAccessToken }
            : undefined,
          body: JSON.stringify({
            organizationId: params.organizationId,
            consentAccepted: params.consentAccepted,
            accountReference: params.accountReference,
            testTrackingNumber: params.testTrackingNumber,
          }),
        }
      ),

    disconnect: (organizationId: string, providerId: IntegrationProviderId) =>
      apiRequest<{ connection: IntegrationConnectionView }>(
        `/api/v1/integrations/${encodeURIComponent(providerId)}/disconnect`,
        {
          method: 'POST',
          body: JSON.stringify({ organizationId }),
        }
      ),

    executeAction: (params: {
      organizationId: string;
      providerId: IntegrationProviderId;
      actionId: string;
      input?: Record<string, string>;
      googleAccessToken?: string;
    }) =>
      apiRequest<
        | { approvalRequired: true; approval: IntegrationApprovalRecord }
        | { approvalRequired: false; summary: string; data: unknown }
      >(
        `/api/v1/integrations/${encodeURIComponent(params.providerId)}/actions/${encodeURIComponent(params.actionId)}`,
        {
          method: 'POST',
          headers: params.googleAccessToken
            ? { 'X-Workspace-Access-Token': params.googleAccessToken }
            : undefined,
          body: JSON.stringify({
            organizationId: params.organizationId,
            input: params.input || {},
          }),
        }
      ),

    listApprovals: (organizationId: string) =>
      apiRequest<{
        organizationId: string;
        approvals: IntegrationApprovalRecord[];
      }>(
        `/api/v1/integrations/approvals?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    decideApproval: (params: {
      organizationId: string;
      approvalId: string;
      decision: 'approve' | 'decline';
      decisionNote?: string;
      googleAccessToken?: string;
    }) =>
      apiRequest<{
        approval: IntegrationApprovalRecord;
        executionResult?: { summary: string; data: unknown };
      }>(
        `/api/v1/integrations/approvals/${encodeURIComponent(params.approvalId)}/decision`,
        {
          method: 'POST',
          headers: params.googleAccessToken
            ? { 'X-Workspace-Access-Token': params.googleAccessToken }
            : undefined,
          body: JSON.stringify({
            organizationId: params.organizationId,
            decision: params.decision,
            decisionNote: params.decisionNote,
          }),
        }
      ),

    listLogs: (organizationId: string, providerId?: IntegrationProviderId) => {
      const qs = new URLSearchParams({ organizationId });
      if (providerId) qs.set('providerId', providerId);
      return apiRequest<{
        organizationId: string;
        logs: IntegrationActivityLogRecord[];
      }>(`/api/v1/integrations/logs?${qs.toString()}`, { method: 'GET' });
    },
  },

  orchestrator: {
    getCapabilities: () =>
      apiRequest<OrchestratorCapabilities>('/api/v1/orchestrator/capabilities', {
        method: 'GET',
      }),

    listTasks: (params?: {
      organizationId?: string | null;
      conversationId?: string;
      includeOrgEscalations?: boolean;
    }) => {
      const qs = new URLSearchParams();
      if (params?.organizationId) qs.set('organizationId', params.organizationId);
      if (params?.conversationId) qs.set('conversationId', params.conversationId);
      if (params?.includeOrgEscalations) qs.set('includeOrgEscalations', 'true');
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return apiRequest<{ tasks: OrchestrationTaskBundle[] }>(
        `/api/v1/orchestrator/tasks${suffix}`,
        { method: 'GET' }
      );
    },

    getTask: (taskId: string, organizationId?: string | null) => {
      const suffix = organizationId
        ? `?organizationId=${encodeURIComponent(organizationId)}`
        : '';
      return apiRequest<OrchestrationTaskBundle>(
        `/api/v1/orchestrator/tasks/${encodeURIComponent(taskId)}${suffix}`,
        { method: 'GET' }
      );
    },

    retryTask: (taskId: string) => {
      const googleAccessToken = getCachedGoogleWorkspaceToken();
      return apiRequest<OrchestrationTaskBundle>(
        `/api/v1/orchestrator/tasks/${encodeURIComponent(taskId)}/retry`,
        {
          method: 'POST',
          headers: googleAccessToken
            ? { 'X-Workspace-Access-Token': googleAccessToken }
            : undefined,
        }
      );
    },

    decideEscalation: (
      taskId: string,
      payload: { decision: 'approve' | 'decline'; decisionNote?: string }
    ) => {
      const googleAccessToken = getCachedGoogleWorkspaceToken();
      return apiRequest<OrchestrationTaskBundle>(
        `/api/v1/orchestrator/tasks/${encodeURIComponent(taskId)}/decision`,
        {
          method: 'POST',
          headers: googleAccessToken
            ? { 'X-Workspace-Access-Token': googleAccessToken }
            : undefined,
          body: JSON.stringify(payload),
        }
      );
    },

    streamRun: async (
      payload: {
        organizationId?: string | null;
        conversationId?: string;
        prompt: string;
        attachments?: AiAttachmentUpload[];
      },
      callbacks: OrchestratorRunCallbacks,
      signal?: AbortSignal
    ) => {
      const headers = new Headers({
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'X-Requested-With': 'XMLHttpRequest',
      });
      const googleAccessToken = getCachedGoogleWorkspaceToken();
      if (googleAccessToken) {
        headers.set('X-Workspace-Access-Token', googleAccessToken);
      }

      const response = await fetchWithOrgRecovery('/api/v1/orchestrator/run', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          organizationId: payload.organizationId || undefined,
          conversationId: payload.conversationId || undefined,
          prompt: payload.prompt,
          attachments: payload.attachments || [],
          stream: true,
        }),
        signal,
      });

      if (!response.ok) {
        const contentType = response.headers.get('content-type') || '';
        const errBody = contentType.includes('application/json')
          ? ((await response.json()) as ApiErrorPayload | null)
          : null;
        const errorCode = errBody?.error?.code || 'HTTP_ERROR';
        if (response.status === 401 && errorCode === 'SESSION_EXPIRED' && sessionExpiredListener) {
          sessionExpiredListener();
        }
        throw new ApiClientError(
          errBody?.error?.message || `Request failed with status ${response.status}`,
          response.status,
          errorCode,
          errBody?.error?.requestId,
          errBody?.error?.details
        );
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Streaming response body is unavailable.');
      }

      const decoder = new TextDecoder();
      let buffer = '';

      const dispatchBlock = (block: string) => {
        const trimmed = block.trim();
        if (!trimmed) return;
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of trimmed.split('\n')) {
          if (line.startsWith('event:')) {
            eventName = line.slice('event:'.length).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice('data:'.length).trim());
          }
        }
        if (dataLines.length === 0) return;

        const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
        if (eventName === 'user_message') {
          callbacks.onConversationStart?.(
            parsed as unknown as Parameters<
              NonNullable<OrchestratorRunCallbacks['onConversationStart']>
            >[0]
          );
        } else if (eventName === 'task_update') {
          callbacks.onTaskUpdate?.(parsed as unknown as OrchestrationTaskBundle);
        } else if (eventName === 'step_update') {
          callbacks.onStepUpdate?.(
            parsed as unknown as Parameters<
              NonNullable<OrchestratorRunCallbacks['onStepUpdate']>
            >[0]
          );
        } else if (eventName === 'log') {
          callbacks.onLog?.(parsed as unknown as OrchestrationExecutionLog);
        } else if (eventName === 'delta') {
          callbacks.onDelta?.(
            parsed as unknown as Parameters<
              NonNullable<OrchestratorRunCallbacks['onDelta']>
            >[0]
          );
        } else if (eventName === 'stream_reset') {
          callbacks.onStreamReset?.(
            parsed as unknown as Parameters<
              NonNullable<OrchestratorRunCallbacks['onStreamReset']>
            >[0]
          );
        } else if (eventName === 'done') {
          callbacks.onDone?.(
            parsed as unknown as Parameters<
              NonNullable<OrchestratorRunCallbacks['onDone']>
            >[0]
          );
        } else if (eventName === 'error') {
          callbacks.onError?.(
            parsed as unknown as Parameters<
              NonNullable<OrchestratorRunCallbacks['onError']>
            >[0]
          );
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        let separatorIdx = buffer.indexOf('\n\n');
        while (separatorIdx !== -1) {
          const block = buffer.slice(0, separatorIdx);
          buffer = buffer.slice(separatorIdx + 2);
          dispatchBlock(block);
          separatorIdx = buffer.indexOf('\n\n');
        }
      }

      if (buffer.trim()) {
        dispatchBlock(buffer);
      }
    },
  },

  agents: {
    list: (organizationId?: string | null) => {
      const qs = organizationId
        ? `?organizationId=${encodeURIComponent(organizationId)}`
        : '';
      return apiRequest<SpecialistAgentDirectoryResponse>(`/api/v1/agents${qs}`, {
        method: 'GET',
      });
    },

    getDetail: (agentId: SpecialistAgentId, organizationId?: string | null) => {
      const qs = organizationId
        ? `?organizationId=${encodeURIComponent(organizationId)}`
        : '';
      return apiRequest<SpecialistAgentDetailResponse>(
        `/api/v1/agents/${encodeURIComponent(agentId)}${qs}`,
        { method: 'GET' }
      );
    },

    updateConfig: (
      agentId: SpecialistAgentId,
      payload: {
        organizationId: string;
        status?: SpecialistAgentStatus;
        confidenceThreshold?: number;
        requireHumanApproval?: boolean;
        allowedTools?: string[];
      }
    ) =>
      apiRequest<{ config: SpecialistAgentConfigRecord }>(
        `/api/v1/agents/${encodeURIComponent(agentId)}/config`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),

    createVersion: (
      agentId: SpecialistAgentId,
      payload: {
        organizationId: string;
        systemInstruction: string;
        changeNote?: string;
        activate?: boolean;
      }
    ) =>
      apiRequest<{
        config: SpecialistAgentConfigRecord;
        version: SpecialistAgentVersionRecord;
        versions: SpecialistAgentVersionRecord[];
      }>(`/api/v1/agents/${encodeURIComponent(agentId)}/versions`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    activateVersion: (
      agentId: SpecialistAgentId,
      versionId: string,
      organizationId: string
    ) =>
      apiRequest<{
        config: SpecialistAgentConfigRecord;
        activeVersion: SpecialistAgentVersionRecord;
      }>(
        `/api/v1/agents/${encodeURIComponent(agentId)}/versions/${encodeURIComponent(versionId)}/activate`,
        {
          method: 'POST',
          body: JSON.stringify({ organizationId }),
        }
      ),

    execute: (
      agentId: SpecialistAgentId,
      payload: {
        organizationId?: string | null;
        prompt: string;
        parameters?: Record<string, string>;
        requestedTools?: string[];
      }
    ) => {
      const googleAccessToken = getCachedGoogleWorkspaceToken();
      return apiRequest<{ execution: SpecialistAgentExecutionRecord }>(
        `/api/v1/agents/${encodeURIComponent(agentId)}/execute`,
        {
          method: 'POST',
          headers: googleAccessToken
            ? { 'X-Workspace-Access-Token': googleAccessToken }
            : undefined,
          body: JSON.stringify({
            organizationId: payload.organizationId || undefined,
            prompt: payload.prompt,
            parameters: payload.parameters,
            requestedTools: payload.requestedTools,
          }),
        }
      );
    },

    listExecutions: (params?: {
      organizationId?: string | null;
      agentId?: SpecialistAgentId;
      limit?: number;
    }) => {
      const qs = new URLSearchParams();
      if (params?.organizationId) qs.set('organizationId', params.organizationId);
      if (params?.agentId) qs.set('agentId', params.agentId);
      if (params?.limit) qs.set('limit', String(params.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return apiRequest<{ executions: SpecialistAgentExecutionRecord[] }>(
        `/api/v1/agents/executions${suffix}`,
        { method: 'GET' }
      );
    },
  },

  knowledge: {
    overview: (organizationId: string) =>
      apiRequest<KnowledgeOverviewResponse>(
        `/api/v1/knowledge/overview?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    listCollections: (organizationId: string, includeArchived = false) =>
      apiRequest<{ organizationId: string; collections: KnowledgeCollectionRecord[] }>(
        `/api/v1/knowledge/collections?organizationId=${encodeURIComponent(organizationId)}&includeArchived=${String(includeArchived)}`,
        { method: 'GET' }
      ),

    createCollection: (payload: {
      organizationId: string;
      name: string;
      description?: string;
    }) =>
      apiRequest<{ collection: KnowledgeCollectionRecord }>(
        '/api/v1/knowledge/collections',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    updateCollection: (
      collectionId: string,
      payload: {
        organizationId: string;
        name?: string;
        description?: string;
        status?: KnowledgeItemStatus;
      }
    ) =>
      apiRequest<{ collection: KnowledgeCollectionRecord }>(
        `/api/v1/knowledge/collections/${encodeURIComponent(collectionId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),

    deleteCollection: (organizationId: string, collectionId: string) =>
      apiRequest<{ deleted: true; id: string }>(
        `/api/v1/knowledge/collections/${encodeURIComponent(collectionId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'DELETE' }
      ),

    listSources: (params: {
      organizationId: string;
      collectionId?: string;
      status?: KnowledgeItemStatus | 'all';
      processingStatus?: KnowledgeProcessingStatus | 'all';
    }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.collectionId) qs.set('collectionId', params.collectionId);
      if (params.status) qs.set('status', params.status);
      if (params.processingStatus) qs.set('processingStatus', params.processingStatus);
      return apiRequest<{ organizationId: string; sources: KnowledgeSourceRecord[] }>(
        `/api/v1/knowledge/sources?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    uploadSource: (payload: {
      organizationId: string;
      collectionId: string;
      title?: string;
      description?: string;
      tags?: string[];
      fileName: string;
      mimeType: string;
      base64Data?: string;
      textContent?: string;
      processImmediately?: boolean;
    }) =>
      apiRequest<KnowledgeSourceMutationResponse>('/api/v1/knowledge/sources/upload', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    getSource: (organizationId: string, sourceId: string) =>
      apiRequest<KnowledgeSourceDetailResponse>(
        `/api/v1/knowledge/sources/${encodeURIComponent(sourceId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    updateSource: (
      sourceId: string,
      payload: {
        organizationId: string;
        title?: string;
        description?: string;
        tags?: string[];
        collectionId?: string;
        status?: KnowledgeItemStatus;
      }
    ) =>
      apiRequest<{ source: KnowledgeSourceRecord }>(
        `/api/v1/knowledge/sources/${encodeURIComponent(sourceId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),

    reprocessSource: (organizationId: string, sourceId: string) =>
      apiRequest<KnowledgeSourceMutationResponse>(
        `/api/v1/knowledge/sources/${encodeURIComponent(sourceId)}/reprocess`,
        {
          method: 'POST',
          body: JSON.stringify({ organizationId }),
        }
      ),

    deleteSource: (organizationId: string, sourceId: string) =>
      apiRequest<{ deleted: true; id: string }>(
        `/api/v1/knowledge/sources/${encodeURIComponent(sourceId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'DELETE' }
      ),

    search: (params: {
      organizationId: string;
      q: string;
      collectionId?: string;
      limit?: number;
    }) => {
      const qs = new URLSearchParams({
        organizationId: params.organizationId,
        q: params.q,
      });
      if (params.collectionId) qs.set('collectionId', params.collectionId);
      if (params.limit) qs.set('limit', String(params.limit));
      return apiRequest<KnowledgeSearchResponse>(
        `/api/v1/knowledge/search?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    retrieve: (payload: {
      organizationId: string;
      query: string;
      collectionId?: string;
      limit?: number;
    }) =>
      apiRequest<{
        organizationId: string;
        query: string;
        citations: KnowledgeCitation[];
        indexedSourceCount: number;
        pendingOrFailedExcludedCount: number;
      }>('/api/v1/knowledge/retrieve', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  documents: {
    overview: (organizationId: string) =>
      apiRequest<DocumentsOverviewResponse>(
        `/api/v1/documents/overview?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    list: (params: {
      organizationId: string;
      status?: DocumentStatus | 'all' | 'active';
      category?: DocumentCategory | 'all';
      q?: string;
    }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.status) qs.set('status', params.status);
      if (params.category) qs.set('category', params.category);
      if (params.q?.trim()) qs.set('q', params.q.trim());
      return apiRequest<{ organizationId: string; documents: DocumentRecord[] }>(
        `/api/v1/documents?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    upload: (payload: {
      organizationId: string;
      title?: string;
      category?: DocumentCategory;
      description?: string;
      validationFocus?: string;
      tags?: string[];
      fileName: string;
      mimeType: string;
      base64Data?: string;
      textContent?: string;
      processMode?: 'async' | 'sync';
    }) =>
      apiRequest<DocumentMutationResponse>('/api/v1/documents/upload', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    getDetail: (organizationId: string, documentId: string) =>
      apiRequest<DocumentDetailResponse>(
        `/api/v1/documents/${encodeURIComponent(documentId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    update: (
      documentId: string,
      payload: {
        organizationId: string;
        title?: string;
        category?: DocumentCategory;
        description?: string;
        validationFocus?: string;
        tags?: string[];
        archived?: boolean;
      }
    ) =>
      apiRequest<{ document: DocumentRecord }>(
        `/api/v1/documents/${encodeURIComponent(documentId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),

    reprocess: (
      documentId: string,
      payload: {
        organizationId: string;
        validationFocus?: string;
        processMode?: 'async' | 'sync';
      }
    ) =>
      apiRequest<DocumentMutationResponse>(
        `/api/v1/documents/${encodeURIComponent(documentId)}/reprocess`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    delete: (organizationId: string, documentId: string) =>
      apiRequest<{ deleted: true; id: string }>(
        `/api/v1/documents/${encodeURIComponent(documentId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'DELETE' }
      ),

    downloadOriginal: (
      organizationId: string,
      documentId: string,
      fallbackFileName: string
    ) =>
      downloadAuthorizedFile(
        `/api/v1/documents/${encodeURIComponent(documentId)}/download?organizationId=${encodeURIComponent(organizationId)}`,
        fallbackFileName
      ),

    exportReport: (
      organizationId: string,
      documentId: string,
      format: 'json' | 'markdown',
      fallbackFileName: string
    ) =>
      downloadAuthorizedFile(
        `/api/v1/documents/${encodeURIComponent(documentId)}/export?organizationId=${encodeURIComponent(organizationId)}&format=${format}`,
        fallbackFileName
      ),

    publishToKnowledge: (
      documentId: string,
      payload: {
        organizationId: string;
        collectionId: string;
        title?: string;
      }
    ) =>
      apiRequest<{
        document: DocumentRecord;
        knowledgeResult: KnowledgeSourceMutationResponse;
      }>(
        `/api/v1/documents/${encodeURIComponent(documentId)}/publish-to-knowledge`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
  },

  approvals: {
    overview: (
      organizationId: string,
      filters?: {
        status?: ApprovalStatus;
        sourceType?: ApprovalSourceType;
      }
    ) => {
      const qs = new URLSearchParams({ organizationId });
      if (filters?.status) qs.set('status', filters.status);
      if (filters?.sourceType) qs.set('sourceType', filters.sourceType);
      return apiRequest<ApprovalOverviewResponse>(
        `/api/v1/approvals/overview?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    create: (payload: {
      organizationId: string;
      sourceType: ApprovalSourceType;
      sourceTaskId?: string;
      sourceStepId?: string;
      sourceDocumentId?: string;
      sourceExecutionId?: string;
      sourceIntegrationApprovalId?: string;
      sourceWorkflowRunId?: string;
      title: string;
      actionSummary: string;
      riskLevel: ApprovalRiskLevel;
      requiredReviewerRole?: 'admin' | 'specialist_or_admin';
      assignedReviewerId?: string;
      aiConfidenceScore?: number;
      uncertaintyLevel?: 'low' | 'medium' | 'high';
      aiExplanation?: string;
      originalPreview?: string;
      proposedPreview?: string;
      supportingReferences?: ApprovalSupportingReference[];
    }) =>
      apiRequest<ApprovalMutationResponse>('/api/v1/approvals', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    getDetail: (organizationId: string, approvalId: string) =>
      apiRequest<ApprovalDetailResponse>(
        `/api/v1/approvals/${encodeURIComponent(approvalId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    assign: (
      approvalId: string,
      payload: {
        organizationId: string;
        assignedReviewerId: string;
        note?: string;
      }
    ) =>
      apiRequest<{
        approval: ApprovalRequestRecord;
        latestAudit: ApprovalAuditRecord;
      }>(`/api/v1/approvals/${encodeURIComponent(approvalId)}/assign`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    decide: (
      approvalId: string,
      payload: {
        organizationId: string;
        decision: 'approve' | 'reject' | 'request_changes';
        note?: string;
      }
    ) => {
      const googleAccessToken = getCachedGoogleWorkspaceToken();
      return apiRequest<ApprovalDecisionResponse>(
        `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision`,
        {
          method: 'POST',
          headers: googleAccessToken
            ? { 'X-Workspace-Access-Token': googleAccessToken }
            : undefined,
          body: JSON.stringify(payload),
        }
      );
    },

    resubmit: (
      approvalId: string,
      payload: {
        organizationId: string;
        actionSummary?: string;
        proposedPreview?: string;
        note: string;
      }
    ) =>
      apiRequest<{
        approval: ApprovalRequestRecord;
        comment: ApprovalCommentRecord;
        latestAudit: ApprovalAuditRecord;
      }>(`/api/v1/approvals/${encodeURIComponent(approvalId)}/resubmit`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    addComment: (
      approvalId: string,
      payload: {
        organizationId: string;
        body: string;
      }
    ) =>
      apiRequest<{
        comment: ApprovalCommentRecord;
        latestAudit: ApprovalAuditRecord;
      }>(`/api/v1/approvals/${encodeURIComponent(approvalId)}/comments`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    listNotifications: (organizationId: string) =>
      apiRequest<{
        organizationId: string;
        unreadCount: number;
        notifications: ApprovalNotificationRecord[];
      }>(
        `/api/v1/approvals/notifications/list?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    markNotificationsRead: (payload: {
      organizationId: string;
      notificationId?: string;
      markAll?: boolean;
    }) =>
      apiRequest<{
        organizationId: string;
        updatedCount: number;
        unreadCount: number;
        notifications: ApprovalNotificationRecord[];
      }>('/api/v1/approvals/notifications/read', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  workflows: {
    overview: (organizationId: string) =>
      apiRequest<WorkflowOverviewResponse>(
        `/api/v1/workflows/overview?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    create: (payload: {
      organizationId: string;
      templateId?: string;
      name: string;
      description?: string;
      category?: WorkflowCategory;
      status?: 'draft' | 'active' | 'paused';
      triggerType?: WorkflowTriggerType;
      failurePolicy?: WorkflowFailurePolicy;
      defaultMaxRetries?: number;
      preventDuplicateActiveRuns?: boolean;
      deduplicationWindowSeconds?: number;
      maxConcurrentRuns?: number;
      changeNote?: string;
      steps?: WorkflowStepDefinition[];
      edges?: WorkflowEdgeDefinition[];
    }) =>
      apiRequest<{
        workflow: WorkflowDefinitionRecord;
        version: WorkflowVersionRecord;
      }>('/api/v1/workflows', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    getDetail: (organizationId: string, workflowId: string) =>
      apiRequest<WorkflowDetailResponse>(
        `/api/v1/workflows/${encodeURIComponent(workflowId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    update: (
      workflowId: string,
      payload: {
        organizationId: string;
        name?: string;
        description?: string;
        category?: WorkflowCategory;
        status?: WorkflowStatus;
        triggerType?: WorkflowTriggerType;
        failurePolicy?: WorkflowFailurePolicy;
        defaultMaxRetries?: number;
        preventDuplicateActiveRuns?: boolean;
        deduplicationWindowSeconds?: number;
        maxConcurrentRuns?: number;
        changeNote?: string;
        steps?: WorkflowStepDefinition[];
        edges?: WorkflowEdgeDefinition[];
      }
    ) =>
      apiRequest<{
        workflow: WorkflowDefinitionRecord;
        activeVersion: WorkflowVersionRecord;
        createdNewVersion: boolean;
      }>(`/api/v1/workflows/${encodeURIComponent(workflowId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),

    duplicate: (organizationId: string, workflowId: string) =>
      apiRequest<{
        workflow: WorkflowDefinitionRecord;
        version: WorkflowVersionRecord;
      }>(`/api/v1/workflows/${encodeURIComponent(workflowId)}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({ organizationId }),
      }),

    restoreVersion: (
      workflowId: string,
      versionId: string,
      payload: { organizationId: string; changeNote?: string }
    ) =>
      apiRequest<{
        workflow: WorkflowDefinitionRecord;
        activeVersion: WorkflowVersionRecord;
      }>(
        `/api/v1/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}/restore`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    delete: (organizationId: string, workflowId: string) =>
      apiRequest<{ deleted: true; id: string }>(
        `/api/v1/workflows/${encodeURIComponent(workflowId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'DELETE' }
      ),

    trigger: (
      workflowId: string,
      payload: {
        organizationId: string;
        triggerSource?: WorkflowRunTriggerSource;
        idempotencyKey?: string;
        input?: Record<string, unknown>;
        executionMode?: 'sync' | 'async';
      }
    ) =>
      apiRequest<WorkflowRunDetailResponse>(
        `/api/v1/workflows/${encodeURIComponent(workflowId)}/trigger`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    listRuns: (
      organizationId: string,
      filters?: { workflowId?: string; status?: WorkflowRunStatus }
    ) => {
      const qs = new URLSearchParams({ organizationId });
      if (filters?.workflowId) qs.set('workflowId', filters.workflowId);
      if (filters?.status) qs.set('status', filters.status);
      return apiRequest<{ organizationId: string; runs: WorkflowRunRecord[] }>(
        `/api/v1/workflows/runs?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    getRunDetail: (organizationId: string, runId: string) =>
      apiRequest<WorkflowRunDetailResponse>(
        `/api/v1/workflows/runs/${encodeURIComponent(runId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    pauseRun: (
      runId: string,
      payload: { organizationId: string; note?: string }
    ) =>
      apiRequest<WorkflowRunDetailResponse>(
        `/api/v1/workflows/runs/${encodeURIComponent(runId)}/pause`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    resumeRun: (
      runId: string,
      payload: {
        organizationId: string;
        note?: string;
        executionMode?: 'sync' | 'async';
      }
    ) =>
      apiRequest<WorkflowRunDetailResponse>(
        `/api/v1/workflows/runs/${encodeURIComponent(runId)}/resume`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    retryRun: (
      runId: string,
      payload: {
        organizationId: string;
        note?: string;
        executionMode?: 'sync' | 'async';
      }
    ) =>
      apiRequest<WorkflowRunDetailResponse>(
        `/api/v1/workflows/runs/${encodeURIComponent(runId)}/retry`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    cancelRun: (
      runId: string,
      payload: { organizationId: string; note?: string }
    ) =>
      apiRequest<WorkflowRunDetailResponse>(
        `/api/v1/workflows/runs/${encodeURIComponent(runId)}/cancel`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
  },

  team: {
    overview: (organizationId: string) =>
      apiRequest<TeamOverviewResponse>(
        `/api/v1/team/overview?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    myPermissions: (organizationId: string) =>
      apiRequest<EffectiveMemberPermissions>(
        `/api/v1/team/my-permissions?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    myInvitations: () =>
      apiRequest<{ invitations: TeamInvitationPublicView[] }>(
        '/api/v1/team/invitations/mine',
        { method: 'GET' }
      ),

    createInvitation: (payload: {
      organizationId: string;
      email: string;
      displayName?: string;
      role: PrimaryOrganizationRole;
      note?: string;
      expiresInDays?: number;
    }) =>
      apiRequest<{
        invitation: TeamInvitationPublicView;
        auditLog: TeamAuditLogRecord;
      }>('/api/v1/team/invitations', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    resendInvitation: (invitationId: string, organizationId: string) =>
      apiRequest<{
        invitation: TeamInvitationPublicView;
        auditLog: TeamAuditLogRecord;
      }>(
        `/api/v1/team/invitations/${encodeURIComponent(invitationId)}/resend`,
        {
          method: 'POST',
          body: JSON.stringify({ organizationId }),
        }
      ),

    revokeInvitation: (invitationId: string, organizationId: string) =>
      apiRequest<{
        invitation: TeamInvitationPublicView;
        auditLog: TeamAuditLogRecord;
      }>(
        `/api/v1/team/invitations/${encodeURIComponent(invitationId)}/revoke`,
        {
          method: 'POST',
          body: JSON.stringify({ organizationId }),
        }
      ),

    acceptInvitation: (invitationId: string, inviteToken?: string) =>
      apiRequest<{
        invitation: TeamInvitationPublicView;
        bundle: OrganizationBundle;
        member: TeamMemberView;
        auditLog: TeamAuditLogRecord;
      }>(
        `/api/v1/team/invitations/${encodeURIComponent(invitationId)}/accept`,
        {
          method: 'POST',
          body: JSON.stringify(inviteToken ? { inviteToken } : {}),
        }
      ),

    acceptInviteCode: (inviteToken: string) =>
      apiRequest<{
        invitation: TeamInvitationPublicView;
        bundle: OrganizationBundle;
        member: TeamMemberView;
        auditLog: TeamAuditLogRecord;
      }>('/api/v1/team/invitations/accept-token', {
        method: 'POST',
        body: JSON.stringify({ inviteToken }),
      }),

    memberDetail: (organizationId: string, userId: string) =>
      apiRequest<TeamMemberDetailResponse>(
        `/api/v1/team/members/${encodeURIComponent(userId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    assignRole: (
      userId: string,
      payload: {
        organizationId: string;
        role: OrganizationRole;
        note?: string;
      }
    ) =>
      apiRequest<{
        member: TeamMemberView;
        auditLog: TeamAuditLogRecord;
      }>(`/api/v1/team/members/${encodeURIComponent(userId)}/role`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),

    updateStatus: (
      userId: string,
      payload: {
        organizationId: string;
        status: Extract<MembershipStatus, 'active' | 'suspended'>;
        reason?: string;
      }
    ) =>
      apiRequest<{
        member: TeamMemberView;
        auditLog: TeamAuditLogRecord;
      }>(`/api/v1/team/members/${encodeURIComponent(userId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),

    updateMemberPermissions: (
      userId: string,
      payload: {
        organizationId: string;
        grantedPermissions: PermissionKey[];
        revokedPermissions: PermissionKey[];
        note?: string;
      }
    ) =>
      apiRequest<{
        member: TeamMemberView;
        auditLog: TeamAuditLogRecord;
      }>(`/api/v1/team/members/${encodeURIComponent(userId)}/permissions`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),

    removeMember: (organizationId: string, userId: string) =>
      apiRequest<{
        removedUserId: string;
        auditLog: TeamAuditLogRecord;
      }>(
        `/api/v1/team/members/${encodeURIComponent(userId)}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'DELETE' }
      ),

    transferOwnership: (payload: {
      organizationId: string;
      targetUserId: string;
      previousOwnerNewRole?: 'admin' | 'manager';
    }) =>
      apiRequest<{
        newOwner: TeamMemberView;
        previousOwner: TeamMemberView;
        auditLog: TeamAuditLogRecord;
      }>('/api/v1/team/ownership/transfer', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    updateRolePolicy: (
      role: PrimaryOrganizationRole,
      payload: {
        organizationId: string;
        permissions: PermissionKey[];
        resetToDefault?: boolean;
      }
    ) =>
      apiRequest<{
        policy: OrgRolePolicyRecord;
        auditLog: TeamAuditLogRecord;
      }>(`/api/v1/team/roles/${encodeURIComponent(role)}/policy`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),

    listAuditLogs: (organizationId: string, limit = 200) =>
      apiRequest<{ organizationId: string; auditLogs: TeamAuditLogRecord[] }>(
        `/api/v1/team/audit?organizationId=${encodeURIComponent(organizationId)}&limit=${limit}`,
        { method: 'GET' }
      ),
  },

  analytics: {
    overview: (params: {
      organizationId: string;
      preset?: AnalyticsDatePreset;
      startDate?: string;
      endDate?: string;
    }) => {
      const qs = new URLSearchParams({
        organizationId: params.organizationId,
        preset: params.preset || '30d',
      });
      if (params.startDate) qs.set('startDate', params.startDate);
      if (params.endDate) qs.set('endDate', params.endDate);
      return apiRequest<AnalyticsOverviewResponse>(
        `/api/v1/analytics/overview?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    usage: (params: {
      organizationId: string;
      preset?: AnalyticsDatePreset;
      startDate?: string;
      endDate?: string;
      module?: UsageModule | 'all';
      status?: 'all' | 'success' | 'error' | 'timeout';
      q?: string;
      page?: number;
      limit?: number;
    }) => {
      const qs = new URLSearchParams({
        organizationId: params.organizationId,
        preset: params.preset || '30d',
        module: params.module || 'all',
        status: params.status || 'all',
        page: String(params.page ?? 1),
        limit: String(params.limit ?? 25),
      });
      if (params.startDate) qs.set('startDate', params.startDate);
      if (params.endDate) qs.set('endDate', params.endDate);
      if (params.q) qs.set('q', params.q);
      return apiRequest<UsageEventsResponse>(
        `/api/v1/analytics/usage?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    audit: (params: {
      organizationId: string;
      preset?: AnalyticsDatePreset;
      startDate?: string;
      endDate?: string;
      category?: SecurityAuditCategory | 'all';
      severity?: SecurityAuditSeverity | 'all';
      actorUserId?: string;
      q?: string;
      page?: number;
      limit?: number;
    }) => {
      const qs = new URLSearchParams({
        organizationId: params.organizationId,
        preset: params.preset || '30d',
        category: params.category || 'all',
        severity: params.severity || 'all',
        page: String(params.page ?? 1),
        limit: String(params.limit ?? 25),
      });
      if (params.startDate) qs.set('startDate', params.startDate);
      if (params.endDate) qs.set('endDate', params.endDate);
      if (params.actorUserId) qs.set('actorUserId', params.actorUserId);
      if (params.q) qs.set('q', params.q);
      return apiRequest<SecurityAuditFeedResponse>(
        `/api/v1/analytics/audit?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    exportReport: (params: {
      organizationId: string;
      format: AnalyticsExportFormat;
      scope: AnalyticsExportScope;
      preset?: AnalyticsDatePreset;
      startDate?: string;
      endDate?: string;
      q?: string;
      category?: string;
    }) => {
      const qs = new URLSearchParams({
        organizationId: params.organizationId,
        format: params.format,
        scope: params.scope,
        preset: params.preset || '30d',
      });
      if (params.startDate) qs.set('startDate', params.startDate);
      if (params.endDate) qs.set('endDate', params.endDate);
      if (params.q) qs.set('q', params.q);
      if (params.category) qs.set('category', params.category);
      const ext = params.format === 'markdown' ? 'md' : params.format;
      return downloadAuthorizedFile(
        `/api/v1/analytics/export?${qs.toString()}`,
        `specialist-os-${params.scope}-report.${ext}`
      );
    },
  },

  activity: {
    list: (params: {
      organizationId: string;
      preset?: AnalyticsDatePreset;
      startDate?: string;
      endDate?: string;
      category?: ActivityCategory | 'all';
      status?: ActivityStatus | 'all';
      actorUserId?: string;
      q?: string;
      page?: number;
      limit?: number;
    }) => {
      const qs = new URLSearchParams({
        organizationId: params.organizationId,
        preset: params.preset || '30d',
        category: params.category || 'all',
        status: params.status || 'all',
        page: String(params.page ?? 1),
        limit: String(params.limit ?? 25),
      });
      if (params.startDate) qs.set('startDate', params.startDate);
      if (params.endDate) qs.set('endDate', params.endDate);
      if (params.actorUserId) qs.set('actorUserId', params.actorUserId);
      if (params.q) qs.set('q', params.q);
      return apiRequest<ActivityFeedResponse>(
        `/api/v1/activity?${qs.toString()}`,
        { method: 'GET' }
      );
    },
  },

  billing: {
    overview: (organizationId: string) =>
      apiRequest<BillingOverviewResponse>(
        `/api/v1/billing/overview?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    createCheckoutSession: (payload: {
      organizationId: string;
      plan: Exclude<OrganizationPlan, 'starter'>;
      billingInterval: BillingInterval;
      successPath?: string;
      cancelPath?: string;
    }) =>
      apiRequest<BillingCheckoutSessionResponse>(
        '/api/v1/billing/checkout-session',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    createPortalSession: (payload: {
      organizationId: string;
      returnPath?: string;
    }) =>
      apiRequest<BillingPortalSessionResponse>(
        '/api/v1/billing/portal-session',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),

    sync: (payload: {
      organizationId: string;
      checkoutSessionId?: string;
    }) =>
      apiRequest<BillingSyncResponse>('/api/v1/billing/sync', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    changePlan: (payload: {
      organizationId: string;
      targetPlan: OrganizationPlan;
      billingInterval?: BillingInterval;
    }) =>
      apiRequest<BillingChangePlanResponse>('/api/v1/billing/change-plan', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    cancelSubscription: (payload: {
      organizationId: string;
      reason?: string;
    }) =>
      apiRequest<{ overview: BillingOverviewResponse }>('/api/v1/billing/cancel', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    reactivateSubscription: (payload: { organizationId: string }) =>
      apiRequest<{ overview: BillingOverviewResponse }>(
        '/api/v1/billing/reactivate',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
  },

  marketing: {
    imageProviders: (organizationId:string) =>
      apiRequest<{data:MarketingImageProviderConfiguration}>(`/api/v1/marketing/images/providers?organizationId=${encodeURIComponent(organizationId)}`,{method:'GET'}),
    createImageJob: (payload:{organizationId:string;provider:MarketingImageProviderId;model:string;operation:'generate'|'edit';prompt:string;aspectRatio:string;resolution:string;outputFormat:'png'|'jpeg'|'webp';variationCount:number;referenceImages:{fileName:string;mimeType:'image/png'|'image/jpeg'|'image/webp';base64Data:string}[]}) =>
      apiRequest<{data:MarketingImageJobRecord}>('/api/v1/marketing/images/jobs',{method:'POST',body:JSON.stringify(payload)}),
    getImageJob: (organizationId:string,jobId:string) =>
      apiRequest<{data:MarketingImageJobRecord}>(`/api/v1/marketing/images/jobs/${encodeURIComponent(jobId)}?organizationId=${encodeURIComponent(organizationId)}`,{method:'GET'}),
    getGeneratedImage: (organizationId:string,assetId:string) =>
      apiRequest<{data:MarketingGeneratedImageData}>(`/api/v1/marketing/images/assets/${encodeURIComponent(assetId)}?organizationId=${encodeURIComponent(organizationId)}`,{method:'GET'}),
    videoProviders: (organizationId:string) =>
      apiRequest<{data:MarketingVideoProviderConfiguration}>(`/api/v1/marketing/videos/providers?organizationId=${encodeURIComponent(organizationId)}`,{method:'GET'}),
    createVideoJob: (payload:{organizationId:string;provider:MarketingVideoProviderId;model:string;idempotencyKey:string;allowFallback:boolean;prompt:string;aspectRatio:string;durationSeconds:number;resolution:string;referenceImage?:{fileName:string;mimeType:'image/png'|'image/jpeg'|'image/webp';base64Data:string}}) =>
      apiRequest<{data:MarketingVideoJobRecord}>('/api/v1/marketing/videos/jobs',{method:'POST',body:JSON.stringify(payload)}),
    getVideoJob: (organizationId:string,jobId:string) =>
      apiRequest<{data:MarketingVideoJobRecord}>(`/api/v1/marketing/videos/jobs/${encodeURIComponent(jobId)}?organizationId=${encodeURIComponent(organizationId)}`,{method:'GET'}),
    downloadVideo: (organizationId:string,assetId:string) =>
      downloadAuthorizedFile(`/api/v1/marketing/videos/assets/${encodeURIComponent(assetId)}?organizationId=${encodeURIComponent(organizationId)}`,assetId+'.mp4'),
    resources: (params: { organizationId: string; kind?: MarketingResourceKind; status?: MarketingResourceStatus; q?: string; page?: number; pageSize?: number }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.kind) qs.set('kind', params.kind);
      if (params.status) qs.set('status', params.status);
      if (params.q) qs.set('q', params.q);
      qs.set('page', String(params.page || 1));
      qs.set('pageSize', String(params.pageSize || 100));
      return apiRequest<{ data: MarketingResourceRecord[]; pagination: { total: number; page: number; pageSize: number; totalPages: number } }>(`/api/v1/marketing/resources?${qs.toString()}`, { method: 'GET' });
    },
    createResource: (payload: { organizationId: string; kind: MarketingResourceKind; name: string; summary?: string; details?: string; status?: MarketingResourceStatus; tags?: string[]; referenceIds?: string[]; campaign?: import('../types').MarketingCampaignRecord }) =>
      apiRequest<{ data: MarketingResourceRecord }>('/api/v1/marketing/resources', { method: 'POST', body: JSON.stringify(payload) }),
    updateResource: (resourceId: string, payload: { organizationId: string; name?: string; summary?: string; details?: string; status?: MarketingResourceStatus; tags?: string[]; referenceIds?: string[]; campaign?: import('../types').MarketingCampaignRecord }) =>
      apiRequest<{ data: MarketingResourceRecord }>(`/api/v1/marketing/resources/${encodeURIComponent(resourceId)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    requestCampaignApproval: (organizationId:string,resourceId:string) => apiRequest<{data:{campaign:MarketingResourceRecord;approval:ApprovalRequestRecord}}>('/api/v1/marketing/campaigns/'+encodeURIComponent(resourceId)+'/request-approval',{method:'POST',body:JSON.stringify({organizationId})}),
    transitionCampaign: (organizationId:string,resourceId:string,toStatus:string,note?:string) =>
      apiRequest<{data:MarketingResourceRecord}>('/api/v1/marketing/campaigns/'+encodeURIComponent(resourceId)+'/transition',{method:'POST',body:JSON.stringify({organizationId,toStatus,note})}),
    duplicateCampaign: (organizationId:string,resourceId:string) =>
      apiRequest<{data:MarketingResourceRecord}>('/api/v1/marketing/campaigns/'+encodeURIComponent(resourceId)+'/duplicate',{method:'POST',body:JSON.stringify({organizationId})}),
    deleteResource: (organizationId: string, resourceId: string) =>
      apiRequest<void>(`/api/v1/marketing/resources/${encodeURIComponent(resourceId)}?organizationId=${encodeURIComponent(organizationId)}`, { method: 'DELETE' }),
    getSettings: (organizationId: string) =>
      apiRequest<{ data: MarketingSettingsRecord }>(`/api/v1/marketing/settings?organizationId=${encodeURIComponent(organizationId)}`, { method: 'GET' }),
    saveSettings: (payload: Omit<MarketingSettingsRecord, 'updatedAt'>) =>
      apiRequest<{ data: MarketingSettingsRecord }>('/api/v1/marketing/settings', { method: 'PUT', body: JSON.stringify(payload) }),
    getBrandProfile: (organizationId: string) =>
      apiRequest<{ data: MarketingBrandProfileRecord }>(`/api/v1/marketing/brand-profile?organizationId=${encodeURIComponent(organizationId)}`, { method: 'GET' }),
    saveBrandProfile: (payload: Omit<MarketingBrandProfileRecord, 'createdAt' | 'updatedAt'>) =>
      apiRequest<{ data: MarketingBrandProfileRecord }>('/api/v1/marketing/brand-profile', { method: 'PUT', body: JSON.stringify(payload) }),
  },

  sales: {
    architecture: (organizationId: string) =>
      apiRequest<SalesArchitectureResponse>(
        `/api/v1/sales/architecture?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    overview: (organizationId: string) =>
      apiRequest<SalesOverviewResponse>(
        `/api/v1/sales/overview?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),

    customers: (params: {
      organizationId: string;
      q?: string;
      status?: string;
    }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.q) qs.set('q', params.q);
      if (params.status) qs.set('status', params.status);
      return apiRequest<SalesCustomersListResponse>(
        `/api/v1/sales/customers?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    leads: (params: {
      organizationId: string;
      q?: string;
      status?: string;
    }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.q) qs.set('q', params.q);
      if (params.status) qs.set('status', params.status);
      return apiRequest<SalesLeadsListResponse>(
        `/api/v1/sales/leads?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    pipeline: (params: {
      organizationId: string;
      q?: string;
      status?: string;
    }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.q) qs.set('q', params.q);
      if (params.status) qs.set('status', params.status);
      return apiRequest<SalesPipelineResponse>(
        `/api/v1/sales/pipeline?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    messages: (params: {
      organizationId: string;
      q?: string;
      status?: string;
    }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.q) qs.set('q', params.q);
      if (params.status) qs.set('status', params.status);
      return apiRequest<SalesThreadsListResponse>(
        `/api/v1/sales/messages?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    followUps: (params: {
      organizationId: string;
      q?: string;
      status?: string;
    }) => {
      const qs = new URLSearchParams({ organizationId: params.organizationId });
      if (params.q) qs.set('q', params.q);
      if (params.status) qs.set('status', params.status);
      return apiRequest<SalesFollowUpsListResponse>(
        `/api/v1/sales/follow-ups?${qs.toString()}`,
        { method: 'GET' }
      );
    },

    reports: (organizationId: string) =>
      apiRequest<SalesReportsResponse>(
        `/api/v1/sales/reports?organizationId=${encodeURIComponent(organizationId)}`,
        { method: 'GET' }
      ),
  },
};
