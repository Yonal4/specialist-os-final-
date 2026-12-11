import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../lib/errors.ts';
import {
  executeDhlAction,
  executeGmailAction,
  executeGoogleDriveAction,
  executeShopifyAction,
  executeSlackAction,
  refreshSlackToken,
  verifyGmailToken,
  verifyGoogleDriveToken,
  type FetchLike,
} from '../lib/integrations/providers.ts';
import { getIntegrationProvider } from '../lib/integrations/registry.ts';
import {
  IntegrationNotConfiguredError,
  IntegrationTokenExpiredError,
  UpstreamRateLimitError,
  type IntegrationActionDescriptor,
  type IntegrationApprovalRecord,
  type IntegrationConnectionView,
  type IntegrationProviderId,
} from '../lib/integrations/types.ts';
import { createApprovalRequestRecord } from './approvalFactory.ts';
import { approvalStore } from './approvalStore.ts';
import { integrationStore } from './integrationStore.ts';
import { organizationStore } from './organizationStore.ts';

function sanitizeInputPayload(
  action: IntegrationActionDescriptor,
  rawInput: Record<string, unknown> | undefined
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const field of action.fields) {
    const val = rawInput?.[field.name];
    const str = typeof val === 'string' ? val.trim() : '';
    if (field.required && !str) {
      throw new ValidationError(`${field.label} is required.`);
    }
    sanitized[field.name] = str.slice(0, 4000);
  }
  return sanitized;
}

function buildApprovalPreview(
  providerId: IntegrationProviderId,
  action: IntegrationActionDescriptor,
  input: Record<string, string>
): { summary: string; payloadPreview: string } {
  if (providerId === 'gmail' && action.id === 'send_email') {
    const bodyPreview =
      input.body.length > 260 ? `${input.body.slice(0, 260)}…` : input.body;
    return {
      summary: `Send email to ${input.to} — "${input.subject}"`,
      payloadPreview: `To: ${input.to}\nSubject: ${input.subject}\n\n${bodyPreview}`,
    };
  }
  if (providerId === 'slack' && action.id === 'post_message') {
    const msgPreview =
      input.text.length > 260 ? `${input.text.slice(0, 260)}…` : input.text;
    return {
      summary: `Post Slack message to channel ${input.channel}`,
      payloadPreview: `Channel: ${input.channel}\nMessage: ${msgPreview}`,
    };
  }
  return {
    summary: `Execute ${action.label}`,
    payloadPreview: JSON.stringify(input).slice(0, 800),
  };
}

export async function connectIntegrationService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  providerId: IntegrationProviderId;
  consentAccepted: boolean;
  googleAccessToken?: string;
  accountReference?: string;
  testTrackingNumber?: string;
  fetchImpl?: FetchLike;
}): Promise<IntegrationConnectionView> {
  const provider = getIntegrationProvider(params.providerId);
  if (!provider.serverConfigured) {
    throw new IntegrationNotConfiguredError(provider.name, provider.missingEnvVars);
  }
  if (!params.consentAccepted) {
    throw new ValidationError('You must review permissions and confirm explicit consent first.');
  }

  if (params.providerId === 'google-drive') {
    if (!params.googleAccessToken) {
      throw new ValidationError(
        'Google Workspace authorization is required to verify Google Drive access.'
      );
    }
    const profile = await verifyGoogleDriveToken(
      params.googleAccessToken,
      params.fetchImpl
    );
    return integrationStore.saveConnection({
      organizationId: params.organizationId,
      providerId: 'google-drive',
      userId: params.userId,
      accountLabel: profile.displayName || profile.email || 'Google Drive',
      accountEmail: profile.email || params.userEmail,
      externalAccountId: profile.email || params.userId,
      scopes: provider.permissions.map((p) => p.scope),
      consentAccepted: true,
      persistCredentials: false,
    });
  }

  if (params.providerId === 'gmail') {
    if (!params.googleAccessToken) {
      throw new ValidationError(
        'Google Workspace authorization is required to verify Gmail access.'
      );
    }
    const profile = await verifyGmailToken(params.googleAccessToken, params.fetchImpl);
    return integrationStore.saveConnection({
      organizationId: params.organizationId,
      providerId: 'gmail',
      userId: params.userId,
      accountLabel: profile.email || 'Gmail Account',
      accountEmail: profile.email || params.userEmail,
      externalAccountId: profile.email || params.userId,
      scopes: provider.permissions.map((p) => p.scope),
      consentAccepted: true,
      persistCredentials: false,
    });
  }

  if (params.providerId === 'dhl') {
    if (params.testTrackingNumber?.trim()) {
      await executeDhlAction({
        actionId: 'track_shipment',
        input: { trackingNumber: params.testTrackingNumber.trim() },
        fetchImpl: params.fetchImpl,
      });
    }
    const label = params.accountReference?.trim() || 'DHL Shipment Tracking API';
    return integrationStore.saveConnection({
      organizationId: params.organizationId,
      providerId: 'dhl',
      userId: params.userId,
      accountLabel: label,
      externalAccountId: 'dhl-tracking-v2',
      scopes: provider.permissions.map((p) => p.scope),
      consentAccepted: true,
      credentials: { accountReference: label },
      persistCredentials: true,
    });
  }

  throw new ValidationError(
    `Use the ${provider.name} OAuth authorization flow to connect this integration.`
  );
}

async function runProviderActionWithRefresh(params: {
  organizationId: string;
  userId: string;
  providerId: IntegrationProviderId;
  actionId: string;
  input: Record<string, string>;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
}): Promise<{ summary: string; data: unknown }> {
  const provider = getIntegrationProvider(params.providerId);
  if (!provider.serverConfigured) {
    throw new IntegrationNotConfiguredError(provider.name, provider.missingEnvVars);
  }

  const conn = integrationStore.getConnectionRecord(params.organizationId, params.providerId);
  if (!conn || conn.status === 'disconnected') {
    throw new ForbiddenError(`${provider.name} is not connected for this organization.`);
  }
  if (conn.status === 'token_expired') {
    throw new IntegrationTokenExpiredError(
      `${provider.name} authorization has expired. Please reconnect before running actions.`
    );
  }

  try {
    if (params.providerId === 'google-drive') {
      if (!params.googleAccessToken) {
        throw new IntegrationTokenExpiredError(
          'Google Drive session access has expired in this browser tab. Click Reconnect to authorize.'
        );
      }
      return await executeGoogleDriveAction({
        actionId: params.actionId,
        input: params.input,
        accessToken: params.googleAccessToken,
        fetchImpl: params.fetchImpl,
      });
    }

    if (params.providerId === 'gmail') {
      if (!params.googleAccessToken) {
        throw new IntegrationTokenExpiredError(
          'Gmail session access has expired in this browser tab. Click Reconnect to authorize.'
        );
      }
      return await executeGmailAction({
        actionId: params.actionId,
        input: params.input,
        accessToken: params.googleAccessToken,
        fetchImpl: params.fetchImpl,
      });
    }

    if (params.providerId === 'slack') {
      let creds = integrationStore.getDecryptedCredentials(params.organizationId, 'slack');
      if (!creds?.accessToken) {
        throw new IntegrationTokenExpiredError('Slack credentials are missing. Please reconnect.');
      }

      const expiresSoon =
        creds.expiresAt &&
        new Date(creds.expiresAt).getTime() - Date.now() < 60_000;
      if (expiresSoon && creds.refreshToken) {
        creds = await refreshSlackToken(creds.refreshToken, params.fetchImpl);
        integrationStore.updateCredentials(
          params.organizationId,
          'slack',
          creds,
          params.userId
        );
      }

      try {
        return await executeSlackAction({
          actionId: params.actionId,
          input: params.input,
          accessToken: creds.accessToken!,
          fetchImpl: params.fetchImpl,
        });
      } catch (err) {
        if (err instanceof IntegrationTokenExpiredError && creds.refreshToken) {
          const refreshed = await refreshSlackToken(creds.refreshToken, params.fetchImpl);
          integrationStore.updateCredentials(
            params.organizationId,
            'slack',
            refreshed,
            params.userId
          );
          return await executeSlackAction({
            actionId: params.actionId,
            input: params.input,
            accessToken: refreshed.accessToken!,
            fetchImpl: params.fetchImpl,
          });
        }
        throw err;
      }
    }

    if (params.providerId === 'shopify') {
      const creds = integrationStore.getDecryptedCredentials(params.organizationId, 'shopify');
      if (!creds?.accessToken || !creds.shopDomain) {
        throw new IntegrationTokenExpiredError(
          'Shopify credentials are missing. Please reconnect.'
        );
      }
      return await executeShopifyAction({
        actionId: params.actionId,
        credentials: creds,
        fetchImpl: params.fetchImpl,
      });
    }

    if (params.providerId === 'dhl') {
      return await executeDhlAction({
        actionId: params.actionId,
        input: params.input,
        fetchImpl: params.fetchImpl,
      });
    }

    throw new ValidationError('Unsupported integration provider.');
  } catch (err) {
    if (err instanceof IntegrationTokenExpiredError) {
      // Only mark persisted server connection as token_expired for server-stored tokens
      if (provider.authType !== 'firebase_workspace_oauth') {
        integrationStore.markConnectionStatus({
          organizationId: params.organizationId,
          providerId: params.providerId,
          status: 'token_expired',
          lastError: err.message,
          actorUserId: params.userId,
          eventType: 'token_expired',
          logMessage: err.message,
        });
      } else {
        integrationStore.appendLog({
          organizationId: params.organizationId,
          providerId: params.providerId,
          actorUserId: params.userId,
          eventType: 'token_expired',
          status: 'warning',
          message: err.message,
        });
      }
      throw err;
    }

    if (err instanceof UpstreamRateLimitError) {
      integrationStore.appendLog({
        organizationId: params.organizationId,
        providerId: params.providerId,
        actorUserId: params.userId,
        eventType: 'rate_limited',
        status: 'warning',
        message: err.message,
      });
      throw err;
    }

    const msg = err instanceof Error ? err.message : 'Integration action failed.';
    integrationStore.appendLog({
      organizationId: params.organizationId,
      providerId: params.providerId,
      actorUserId: params.userId,
      eventType: 'error',
      status: 'error',
      message: msg,
    });
    throw err;
  }
}

export async function executeIntegrationActionService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  providerId: IntegrationProviderId;
  actionId: string;
  input?: Record<string, unknown>;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
}): Promise<
  | { approvalRequired: true; approval: IntegrationApprovalRecord }
  | { approvalRequired: false; summary: string; data: unknown }
> {
  const provider = getIntegrationProvider(params.providerId);
  const action = provider.actions.find((a) => a.id === params.actionId);
  if (!action) {
    throw new ValidationError(`Unsupported action "${params.actionId}" for ${provider.name}.`);
  }

  if (!provider.serverConfigured) {
    throw new IntegrationNotConfiguredError(provider.name, provider.missingEnvVars);
  }

  const conn = integrationStore.getConnectionRecord(params.organizationId, params.providerId);
  if (!conn || conn.status !== 'connected') {
    throw new ForbiddenError(
      `${provider.name} must be connected before running actions.`
    );
  }

  const sanitizedInput = sanitizeInputPayload(action, params.input);

  if (action.requiresApproval) {
    const { summary, payloadPreview } = buildApprovalPreview(
      params.providerId,
      action,
      sanitizedInput
    );
    const approval = integrationStore.createApprovalRequest({
      organizationId: params.organizationId,
      providerId: params.providerId,
      actionId: action.id,
      actionLabel: action.label,
      requestedBy: params.userId,
      requestedByEmail: params.userEmail,
      summary,
      payloadPreview,
      inputPayload: sanitizedInput,
    });

    const ctx = organizationStore.requireMemberContext(
      params.organizationId,
      params.userId
    );
    createApprovalRequestRecord({
      organizationId: params.organizationId,
      requestedBy: params.userId,
      requestedByEmail: params.userEmail,
      actorRole: ctx.role,
      sourceType: 'integration',
      sourceIntegrationApprovalId: approval.id,
      title: `${provider.name}: ${action.label}`,
      actionSummary: summary,
      riskLevel: 'high',
      requiredReviewerRole: 'admin',
      aiConfidenceScore: 90,
      uncertaintyLevel: 'low',
      aiExplanation: `External integration action "${action.label}" on ${provider.name} modifies external state and is gated by organization Admin approval before execution.`,
      originalPreview: `Connected ${provider.name} workspace integration · Action ID: ${action.id}`,
      proposedPreview: payloadPreview,
      supportingReferences: [
        {
          id: `ref_int_${approval.id}`,
          type: 'integration_action',
          title: `${provider.name} · ${action.label}`,
          detail: summary,
          sourceId: approval.id,
        },
      ],
      canExecuteOnApprove: true,
    });

    return { approvalRequired: true, approval };
  }

  const result = await runProviderActionWithRefresh({
    organizationId: params.organizationId,
    userId: params.userId,
    providerId: params.providerId,
    actionId: action.id,
    input: sanitizedInput,
    googleAccessToken: params.googleAccessToken,
    fetchImpl: params.fetchImpl,
  });

  integrationStore.appendLog({
    organizationId: params.organizationId,
    providerId: params.providerId,
    actorUserId: params.userId,
    eventType: 'action_executed',
    status: 'success',
    message: `${action.label}: ${result.summary}`,
  });

  return {
    approvalRequired: false,
    summary: result.summary,
    data: result.data,
  };
}

export async function decideIntegrationApprovalService(params: {
  organizationId: string;
  approvalId: string;
  reviewerUserId: string;
  decision: 'approve' | 'decline';
  decisionNote?: string;
  googleAccessToken?: string;
  fetchImpl?: FetchLike;
  skipApprovalMirror?: boolean;
}): Promise<{
  approval: IntegrationApprovalRecord;
  executionResult?: { summary: string; data: unknown };
}> {
  const existing = integrationStore.getApproval(params.organizationId, params.approvalId);
  if (existing.status !== 'pending') {
    throw new ConflictError(`Approval request has already been ${existing.status}.`);
  }

  const mirror = !params.skipApprovalMirror
    ? approvalStore.findByIntegrationApprovalId(params.organizationId, params.approvalId)
    : null;

  const syncMirror = (
    status: 'rejected' | 'executed' | 'execution_failed',
    summaryText: string
  ) => {
    if (!mirror) return;
    const isTerminal =
      mirror.status === 'rejected' ||
      mirror.status === 'executed' ||
      mirror.status === 'cancelled';
    if (isTerminal) return;
    let role: import('../lib/tenant.ts').OrganizationRole = 'admin';
    try {
      role = organizationStore.requireMemberContext(
        params.organizationId,
        params.reviewerUserId
      ).role;
    } catch {
      role = 'admin';
    }
    approvalStore.updateRequest(params.organizationId, mirror.id, {
      status,
      reviewedBy: params.reviewerUserId,
      decisionNote: (params.decisionNote || '').trim().slice(0, 1000),
      executionSummary: summaryText.slice(0, 1000),
    });
    approvalStore.appendAuditRecord({
      organizationId: params.organizationId,
      approvalId: mirror.id,
      actorId: params.reviewerUserId,
      actorEmail: '',
      actorRole: role,
      eventType:
        status === 'rejected'
          ? 'rejected'
          : status === 'executed'
            ? 'executed'
            : 'execution_failed',
      fromStatus: mirror.status,
      toStatus: status,
      note: summaryText.slice(0, 1000),
    });
  };

  if (params.decision === 'decline') {
    const declined = integrationStore.updateApprovalDecision({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      reviewedBy: params.reviewerUserId,
      status: 'declined',
      decisionNote: params.decisionNote,
    });
    syncMirror(
      'rejected',
      params.decisionNote || 'Declined via Integrations approval endpoint.'
    );
    return { approval: declined };
  }

  try {
    const executionResult = await runProviderActionWithRefresh({
      organizationId: params.organizationId,
      userId: params.reviewerUserId,
      providerId: existing.providerId,
      actionId: existing.actionId,
      input: existing.inputPayload,
      googleAccessToken: params.googleAccessToken,
      fetchImpl: params.fetchImpl,
    });

    const executed = integrationStore.updateApprovalDecision({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      reviewedBy: params.reviewerUserId,
      status: 'executed',
      decisionNote: params.decisionNote,
      resultSummary: executionResult.summary,
    });
    syncMirror('executed', executionResult.summary);
    return { approval: executed, executionResult };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Execution failed after approval.';
    integrationStore.updateApprovalDecision({
      organizationId: params.organizationId,
      approvalId: params.approvalId,
      reviewedBy: params.reviewerUserId,
      status: 'failed',
      decisionNote: params.decisionNote,
      resultSummary: message,
    });
    syncMirror('execution_failed', message);
    throw err;
  }
}
