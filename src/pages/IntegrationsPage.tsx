import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Link2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  PageHeader,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  syncIntegrationApprovalToFirestore,
  syncIntegrationToFirestore,
} from '../lib/firebase';
import {
  authorizeGoogleWorkspacePopup,
  getCachedGoogleWorkspaceToken,
} from '../lib/googleWorkspace';
import { isTrustedOAuthPopupOrigin, safeExternalHttpUrl } from '../lib/urls';
import type {
  IntegrationActionDescriptor,
  IntegrationActivityLogRecord,
  IntegrationApprovalRecord,
  IntegrationCategory,
  IntegrationMarketplaceItem,
  IntegrationProviderId,
  TagStatus,
} from '../types';

type PageTab = 'marketplace' | 'approvals' | 'logs';
type CategoryFilter = 'All' | IntegrationCategory;

const CATEGORIES: CategoryFilter[] = [
  'All',
  'Google Workspace',
  'Messaging',
  'Commerce',
  'Logistics',
];

function getStatusBadge(item: IntegrationMarketplaceItem): {
  status: TagStatus;
  label: string;
} {
  if (!item.provider.serverConfigured) {
    return { status: 'off', label: 'Needs setup' };
  }
  switch (item.connection.status) {
    case 'connected':
      return { status: 'ok', label: 'Connected' };
    case 'token_expired':
      return { status: 'wa', label: 'Reconnect needed' };
    case 'error':
      return { status: 'wa', label: 'Attention needed' };
    case 'not_configured':
      return { status: 'off', label: 'Needs setup' };
    default:
      return { status: 'off', label: 'Not connected' };
  }
}

function getLogStatusTag(status: IntegrationActivityLogRecord['status']): {
  tag: TagStatus;
  label: string;
} {
  if (status === 'success') return { tag: 'ok', label: 'Success' };
  if (status === 'warning') return { tag: 'wa', label: 'Notice' };
  return { tag: 'wa', label: 'Error' };
}

function getApprovalStatusTag(status: IntegrationApprovalRecord['status']): {
  tag: TagStatus;
  label: string;
} {
  if (status === 'executed' || status === 'approved') {
    return { tag: 'ok', label: status === 'executed' ? 'Executed' : 'Approved' };
  }
  if (status === 'pending') {
    return { tag: 'wa', label: 'Pending review' };
  }
  if (status === 'failed') {
    return { tag: 'wa', label: 'Failed' };
  }
  return { tag: 'off', label: 'Declined' };
}

function GoogleMarkSvg() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function IntegrationsPage() {
  const { user } = useAuth();
  const {
    activeBundle,
    activeOrganizationId,
    setCreateModalOpen,
    hasPermission,
    isOwner,
  } = useWorkspace();

  const [tab, setTab] = useState<PageTab>('marketplace');
  const [category, setCategory] = useState<CategoryFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const [items, setItems] = useState<IntegrationMarketplaceItem[]>([]);
  const [approvals, setApprovals] = useState<IntegrationApprovalRecord[]>([]);
  const [logs, setLogs] = useState<IntegrationActivityLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  const [selectedProviderId, setSelectedProviderId] =
    useState<IntegrationProviderId | null>(null);
  const [detailLogs, setDetailLogs] = useState<IntegrationActivityLogRecord[]>([]);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [shopifyDomain, setShopifyDomain] = useState('');
  const [dhlAccountRef, setDhlAccountRef] = useState('');
  const [dhlTestTracking, setDhlTestTracking] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [hasGoogleMemoryToken, setHasGoogleMemoryToken] = useState(() =>
    Boolean(getCachedGoogleWorkspaceToken())
  );

  // Action runner form states keyed by `${providerId}:${actionId}:${fieldName}`
  const [actionInputs, setActionInputs] = useState<Record<string, string>>({});
  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [actionOutput, setActionOutput] = useState<{
    actionLabel: string;
    summary: string;
    data?: unknown;
  } | null>(null);

  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [decidingApprovalId, setDecidingApprovalId] = useState<string | null>(null);

  const isOrgAdmin =
    hasPermission('integrations:manage') ||
    isOwner ||
    activeBundle?.organization.ownerId === user?.uid;

  const loadWorkspaceIntegrations = useCallback(async () => {
    if (!activeOrganizationId) {
      setItems([]);
      setApprovals([]);
      setLogs([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setPageError(null);
    try {
      const [listRes, approvalsRes, logsRes] = await Promise.all([
        apiClient.integrations.list(activeOrganizationId),
        apiClient.integrations.listApprovals(activeOrganizationId),
        apiClient.integrations.listLogs(activeOrganizationId),
      ]);
      setItems(listRes.integrations);
      setApprovals(approvalsRes.approvals);
      setLogs(logsRes.logs);
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Failed to load organization integrations.'
      );
    } finally {
      setLoading(false);
    }
  }, [activeOrganizationId]);

  useEffect(() => {
    void loadWorkspaceIntegrations();
  }, [loadWorkspaceIntegrations]);

  const loadSelectedDetail = useCallback(
    async (providerId: IntegrationProviderId) => {
      if (!activeOrganizationId) return;
      try {
        const res = await apiClient.integrations.getDetail(activeOrganizationId, providerId);
        setDetailLogs(res.logs);
        setItems((prev) =>
          prev.map((item) =>
            item.provider.id === providerId
              ? { provider: res.provider, connection: res.connection }
              : item
          )
        );
      } catch {
        // Non-fatal background detail refresh
      }
    },
    [activeOrganizationId]
  );

  useEffect(() => {
    if (!selectedProviderId) return;
    void loadSelectedDetail(selectedProviderId);
  }, [selectedProviderId, loadSelectedDetail]);

  // Listen for 3P OAuth popup postMessage completion
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const isTrustedOrigin = isTrustedOAuthPopupOrigin(
        event.origin,
        window.location.origin,
        import.meta.env.VITE_API_BASE_URL
      );
      if (!isTrustedOrigin) return;

      const data = event.data as {
        type?: string;
        ok?: boolean;
        providerId?: IntegrationProviderId;
        organizationId?: string;
        message?: string;
      } | null;

      if (!data || data.type !== 'SOS_INTEGRATION_OAUTH_RESULT') return;
      setConnecting(false);

      if (data.ok) {
        setDetailError(null);
        setPageNotice(data.message || 'Integration connected successfully.');
        void loadWorkspaceIntegrations().then(() => {
          if (data.providerId) {
            void loadSelectedDetail(data.providerId);
          }
        });
      } else {
        setDetailError(data.message || 'OAuth authorization did not complete.');
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadWorkspaceIntegrations, loadSelectedDetail]);

  const selectedItem = useMemo(
    () => items.find((i) => i.provider.id === selectedProviderId) || null,
    [items, selectedProviderId]
  );

  const pendingApprovalsCount = useMemo(
    () => approvals.filter((a) => a.status === 'pending').length,
    [approvals]
  );

  const connectedCount = useMemo(
    () => items.filter((i) => i.connection.status === 'connected').length,
    [items]
  );

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (category !== 'All' && item.provider.category !== category) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          item.provider.name.toLowerCase().includes(q) ||
          item.provider.summary.toLowerCase().includes(q) ||
          item.provider.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, category, searchQuery]);

  const openDetailModal = (providerId: IntegrationProviderId) => {
    setSelectedProviderId(providerId);
    setConsentAccepted(false);
    setConfirmDisconnect(false);
    setDetailError(null);
    setActionOutput(null);
    setShopifyDomain('');
    setDhlAccountRef('');
    setDhlTestTracking('');
  };

  const ensureGoogleTokenForAction = async (): Promise<string> => {
    const existing = getCachedGoogleWorkspaceToken();
    if (existing) {
      setHasGoogleMemoryToken(true);
      return existing;
    }
    const token = await authorizeGoogleWorkspacePopup();
    setHasGoogleMemoryToken(Boolean(token));
    return token;
  };

  const handleConnect = async (item: IntegrationMarketplaceItem) => {
    if (!activeOrganizationId) return;
    if (!consentAccepted) {
      setDetailError('Please check the consent box after reviewing the permissions above.');
      return;
    }

    setConnecting(true);
    setDetailError(null);

    try {
      const { provider } = item;

      if (provider.authType === 'firebase_workspace_oauth') {
        const accessToken = await authorizeGoogleWorkspacePopup();
        setHasGoogleMemoryToken(true);
        const res = await apiClient.integrations.connect({
          organizationId: activeOrganizationId,
          providerId: provider.id,
          consentAccepted: true,
          googleAccessToken: accessToken,
        });
        void syncIntegrationToFirestore(res.connection).catch(() => {});
        setPageNotice(`${provider.name} connected (${res.connection.accountLabel}).`);
        await loadWorkspaceIntegrations();
        await loadSelectedDetail(provider.id);
        setConnecting(false);
        return;
      }

      if (provider.authType === 'oauth2_popup') {
        const oauthRes = await apiClient.integrations.getOAuthUrl({
          organizationId: activeOrganizationId,
          providerId: provider.id,
          consentAccepted: true,
          shop: provider.id === 'shopify' ? shopifyDomain.trim() : undefined,
        });
        const safeOAuthUrl = safeExternalHttpUrl(oauthRes.url);
        if (!safeOAuthUrl) {
          setConnecting(false);
          setDetailError('Received an unsafe OAuth authorization URL from server.');
          return;
        }
        const popup = window.open(
          safeOAuthUrl,
          `sos_oauth_${provider.id}`,
          'width=600,height=720'
        );
        if (!popup) {
          setConnecting(false);
          setDetailError(
            'Your browser blocked the authorization popup. Allow popups for this site and try again.'
          );
        }
        return;
      }

      if (provider.authType === 'server_api_key') {
        const res = await apiClient.integrations.connect({
          organizationId: activeOrganizationId,
          providerId: provider.id,
          consentAccepted: true,
          accountReference: dhlAccountRef.trim() || undefined,
          testTrackingNumber: dhlTestTracking.trim() || undefined,
        });
        void syncIntegrationToFirestore(res.connection).catch(() => {});
        setPageNotice(`${provider.name} connected for ${activeBundle?.organization.name}.`);
        await loadWorkspaceIntegrations();
        await loadSelectedDetail(provider.id);
        setConnecting(false);
      }
    } catch (err) {
      setConnecting(false);
      setDetailError(
        err instanceof Error ? err.message : 'Unable to connect integration.'
      );
    }
  };

  const handleRefreshGoogleSession = async () => {
    setConnecting(true);
    setDetailError(null);
    try {
      const token = await authorizeGoogleWorkspacePopup();
      setHasGoogleMemoryToken(Boolean(token));
      setPageNotice('Google Workspace authorization refreshed for this session.');
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Google authorization could not be refreshed.'
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async (providerId: IntegrationProviderId) => {
    if (!activeOrganizationId) return;
    setDisconnecting(true);
    setDetailError(null);
    try {
      const res = await apiClient.integrations.disconnect(activeOrganizationId, providerId);
      void syncIntegrationToFirestore(res.connection).catch(() => {});
      setConfirmDisconnect(false);
      setActionOutput(null);
      setPageNotice('Integration disconnected and stored credentials removed.');
      await loadWorkspaceIntegrations();
      await loadSelectedDetail(providerId);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to disconnect integration.'
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const getFieldKey = (
    providerId: IntegrationProviderId,
    actionId: string,
    fieldName: string
  ) => `${providerId}:${actionId}:${fieldName}`;

  const handleRunAction = async (
    item: IntegrationMarketplaceItem,
    action: IntegrationActionDescriptor
  ) => {
    if (!activeOrganizationId) return;
    setRunningActionId(action.id);
    setDetailError(null);
    setActionOutput(null);

    try {
      const input: Record<string, string> = {};
      for (const field of action.fields) {
        input[field.name] =
          actionInputs[getFieldKey(item.provider.id, action.id, field.name)] || '';
      }

      let googleAccessToken: string | undefined;
      if (
        item.provider.authType === 'firebase_workspace_oauth' &&
        !action.requiresApproval
      ) {
        googleAccessToken = await ensureGoogleTokenForAction();
      }

      const res = await apiClient.integrations.executeAction({
        organizationId: activeOrganizationId,
        providerId: item.provider.id,
        actionId: action.id,
        input,
        googleAccessToken,
      });

      if (res.approvalRequired) {
        void syncIntegrationApprovalToFirestore(res.approval).catch(() => {});
        setActionOutput({
          actionLabel: action.label,
          summary: `Queued for human approval (${res.approval.summary}). No external message was sent yet.`,
        });
        await loadWorkspaceIntegrations();
        await loadSelectedDetail(item.provider.id);
      } else {
        setActionOutput({
          actionLabel: action.label,
          summary: res.summary,
          data: res.data,
        });
        await loadWorkspaceIntegrations();
        await loadSelectedDetail(item.provider.id);
      }
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.code === 'INTEGRATION_TOKEN_EXPIRED'
      ) {
        await loadWorkspaceIntegrations();
        await loadSelectedDetail(item.provider.id);
      }
      setDetailError(err instanceof Error ? err.message : 'Action execution failed.');
    } finally {
      setRunningActionId(null);
    }
  };

  const handleApprovalDecision = async (
    approval: IntegrationApprovalRecord,
    decision: 'approve' | 'decline'
  ) => {
    if (!activeOrganizationId) return;
    setDecidingApprovalId(approval.id);
    setPageError(null);
    setPageNotice(null);

    try {
      let googleAccessToken: string | undefined;
      if (
        decision === 'approve' &&
        (approval.providerId === 'gmail' || approval.providerId === 'google-drive')
      ) {
        googleAccessToken = await ensureGoogleTokenForAction();
      }

      const res = await apiClient.integrations.decideApproval({
        organizationId: activeOrganizationId,
        approvalId: approval.id,
        decision,
        decisionNote: decisionNotes[approval.id]?.trim() || undefined,
        googleAccessToken,
      });

      void syncIntegrationApprovalToFirestore(res.approval).catch(() => {});
      setPageNotice(
        decision === 'approve'
          ? `Approved and executed: ${res.executionResult?.summary || approval.actionLabel}`
          : `Declined request: ${approval.summary}`
      );
      await loadWorkspaceIntegrations();
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Unable to process approval decision.'
      );
      await loadWorkspaceIntegrations();
    } finally {
      setDecidingApprovalId(null);
    }
  };

  if (!activeOrganizationId) {
    return (
      <div>
        <PageHeader
          title="Integrations"
          subtitle="Connect external services to your organization workspace."
        />
        <EmptyState
          icon={<Link2 size={20} />}
          title="Create a company workspace first"
          description="Integrations, OAuth tokens, and approval workflows are isolated per organization workspace."
          actionLabel="Create company workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Integrations"
        subtitle={`Manage external connections, API permissions, and human approvals for ${activeBundle?.organization.name || 'your workspace'}.`}
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <StatusTag
              status={connectedCount > 0 ? 'ok' : 'off'}
              label={`${connectedCount} connected`}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadWorkspaceIntegrations()}
              disabled={loading}
            >
              <RefreshCw size={14} />
              Refresh
            </Button>
          </div>
        }
      />

      {pageError && (
        <div
          className="sos-ai-error-banner"
          style={{ margin: '0 0 16px' }}
          role="alert"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={() => setPageError(null)}
            style={{
              border: 0,
              background: 'transparent',
              color: 'inherit',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {pageNotice && (
        <div className="sos-int-notice-banner" role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={16} />
            <span>{pageNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageNotice(null)}
            style={{
              border: 0,
              background: 'transparent',
              color: 'inherit',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Primary View Switcher */}
      <div className="sos-int-toolbar">
        <div className="sos-int-tabs">
          <button
            type="button"
            className={`btn sm ${tab === 'marketplace' ? '' : 'o'}`}
            onClick={() => setTab('marketplace')}
          >
            Marketplace ({items.length})
          </button>
          <button
            type="button"
            className={`btn sm ${tab === 'approvals' ? '' : 'o'}`}
            onClick={() => setTab('approvals')}
          >
            Pending approvals ({pendingApprovalsCount})
          </button>
          <button
            type="button"
            className={`btn sm ${tab === 'logs' ? '' : 'o'}`}
            onClick={() => setTab('logs')}
          >
            Activity logs ({logs.length})
          </button>
        </div>

        {tab === 'marketplace' && (
          <div className="sos-int-filters">
            <div style={{ minWidth: 210, flex: '1 1 210px' }}>
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search integrations…"
                leftIcon={<Search size={14} />}
                aria-label="Search integrations"
              />
            </div>
            <div className="sos-int-cat-list">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`sos-mini-action ${category === cat ? 'active' : ''}`}
                  onClick={() => setCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div className="cards">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      ) : tab === 'marketplace' ? (
        filteredItems.length === 0 ? (
          <EmptyState
            icon={<Link2 size={20} />}
            title="No matching integrations"
            description="Try clearing your search or selecting All categories."
          />
        ) : (
          <div className="sos-int-grid">
            {filteredItems.map((item) => {
              const badge = getStatusBadge(item);
              return (
                <GlassCard
                  key={item.provider.id}
                  className="interactive"
                  style={{ cursor: 'pointer' }}
                  onClick={() => openDetailModal(item.provider.id)}
                >
                  <div className="sos-int-card-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div className="app sos-int-tile">
                        {item.provider.shortInitial}
                      </div>
                      <div>
                        <h2 className="sos-h2">{item.provider.name}</h2>
                        <small style={{ color: 'var(--t2)', fontSize: 12 }}>
                          {item.provider.category} · {item.provider.authLabel}
                        </small>
                      </div>
                    </div>
                    <StatusTag status={badge.status} label={badge.label} />
                  </div>

                  <p className="sub" style={{ margin: '12px 0 14px' }}>
                    {item.provider.summary}
                  </p>

                  <div className="sos-int-card-meta">
                    {!item.provider.serverConfigured ? (
                      <span className="sos-int-warn-text">
                        Missing env: {item.provider.missingEnvVars.join(', ')}
                      </span>
                    ) : item.connection.status === 'connected' ? (
                      <span style={{ color: 'var(--t)', fontWeight: 600 }}>
                        {item.connection.accountLabel || item.connection.accountEmail || 'Authorized'}
                      </span>
                    ) : item.connection.status === 'token_expired' ? (
                      <span style={{ color: '#b45309', fontWeight: 600 }}>
                        Token expired — reconnect required
                      </span>
                    ) : (
                      <span>
                        {item.provider.permissions.length} permission scope
                        {item.provider.permissions.length === 1 ? '' : 's'}
                      </span>
                    )}

                    <Button
                      size="sm"
                      variant={item.connection.status === 'connected' ? 'outline' : 'primary'}
                      onClick={(e) => {
                        e.stopPropagation();
                        openDetailModal(item.provider.id);
                      }}
                    >
                      {item.connection.status === 'connected'
                        ? 'Manage'
                        : !item.provider.serverConfigured
                          ? 'View setup'
                          : 'Connect'}
                    </Button>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        )
      ) : tab === 'approvals' ? (
        approvals.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck size={20} />}
            title="No sensitive actions waiting for approval"
            description="When a team member requests an external write action such as sending an email via Gmail or posting a Slack message, it will pause here for human sign-off."
          />
        ) : (
          <div className="stack">
            {approvals.map((approval) => {
              const badge = getApprovalStatusTag(approval.status);
              const isPending = approval.status === 'pending';
              return (
                <GlassCard key={approval.id}>
                  <div className="ch">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <h2 className="sos-h2">{approval.actionLabel}</h2>
                        <StatusTag status={badge.tag} label={badge.label} />
                      </div>
                      <small style={{ color: 'var(--t2)' }}>
                        Requested by {approval.requestedByEmail || approval.requestedBy} ·{' '}
                        {new Date(approval.createdAt).toLocaleString()}
                      </small>
                    </div>
                    <span className="sos-inline-code">{approval.providerId}</span>
                  </div>

                  <p style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>
                    {approval.summary}
                  </p>

                  {approval.payloadPreview && (
                    <pre className="sos-pre-box">{approval.payloadPreview}</pre>
                  )}

                  {approval.resultSummary && (
                    <p className="sub" style={{ margin: '10px 0 0' }}>
                      Result: {approval.resultSummary}
                    </p>
                  )}

                  {isPending && (
                    <div style={{ marginTop: 14, display: 'grid', gap: 10 }}>
                      {isOrgAdmin ? (
                        <>
                          <Input
                            placeholder="Optional decision note for audit log…"
                            value={decisionNotes[approval.id] || ''}
                            onChange={(e) =>
                              setDecisionNotes((prev) => ({
                                ...prev,
                                [approval.id]: e.target.value,
                              }))
                            }
                          />
                          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                            <Button
                              size="sm"
                              loading={decidingApprovalId === approval.id}
                              onClick={() => void handleApprovalDecision(approval, 'approve')}
                            >
                              Approve &amp; execute
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={decidingApprovalId === approval.id}
                              onClick={() => void handleApprovalDecision(approval, 'decline')}
                            >
                              Decline
                            </Button>
                          </div>
                        </>
                      ) : (
                        <small style={{ color: 'var(--t2)' }}>
                          An organization administrator must approve or decline this external action.
                        </small>
                      )}
                    </div>
                  )}
                </GlassCard>
              );
            })}
          </div>
        )
      ) : logs.length === 0 ? (
        <EmptyState
          icon={<Activity size={20} />}
          title="No integration activity recorded yet"
          description="Connections, disconnections, token refreshes, approvals, webhooks, and API executions for this organization will appear here."
        />
      ) : (
        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">Organization integration audit log</h2>
            <small style={{ color: 'var(--t2)' }}>{logs.length} event(s)</small>
          </div>
          <div>
            {logs.map((entry) => {
              const badge = getLogStatusTag(entry.status);
              return (
                <div key={entry.id} className="row">
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className="sos-inline-code">{entry.providerId}</span>
                      <span style={{ fontWeight: 600 }}>{entry.eventType}</span>
                      <StatusTag status={badge.tag} label={badge.label} />
                    </div>
                    <small style={{ display: 'block', marginTop: 4 }}>{entry.message}</small>
                  </div>
                  <small style={{ flexShrink: 0 }}>
                    {new Date(entry.createdAt).toLocaleString()}
                  </small>
                </div>
              );
            })}
          </div>
        </GlassCard>
      )}

      {/* Integration Details, Consent, Connect, Actions & Logs Modal */}
      <Modal
        isOpen={Boolean(selectedItem)}
        onClose={() => setSelectedProviderId(null)}
        title={selectedItem?.provider.name || 'Integration'}
        subtitle={selectedItem?.provider.description}
        maxWidth={680}
      >
        {selectedItem && (
          <div className="sos-modal-scroll">
            <div className="sos-int-detail-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <StatusTag
                  status={getStatusBadge(selectedItem).status}
                  label={getStatusBadge(selectedItem).label}
                />
                <small style={{ color: 'var(--t2)' }}>
                  {selectedItem.provider.category} · {selectedItem.provider.authLabel}
                </small>
              </div>
              {(() => {
                const docsHref = safeExternalHttpUrl(selectedItem.provider.docsUrl);
                return docsHref ? (
                  <a
                    href={docsHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      fontSize: 12,
                      color: 'var(--p)',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      textDecoration: 'none',
                    }}
                  >
                    API Docs <ExternalLink size={12} />
                  </a>
                ) : null;
              })()}
            </div>

            {detailError && (() => {
              const consoleUrlMatch = detailError.match(
                /https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s)]+/
              );
              const safeConsoleUrl = consoleUrlMatch
                ? safeExternalHttpUrl(consoleUrlMatch[0])
                : null;
              return (
                <div
                  className="sos-ai-error-banner"
                  style={{
                    margin: '12px 0',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: 8,
                  }}
                  role="alert"
                >
                  <span>{detailError}</span>
                  {safeConsoleUrl && (
                    <a
                      href={safeConsoleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        color: 'inherit',
                        fontWeight: 700,
                        textDecoration: 'underline',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      Enable API in Google Cloud Console <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              );
            })()}

            {selectedItem.connection.lastError && !detailError && (
              <div className="sos-int-warn-banner">
                <AlertTriangle size={15} />
                <span>{selectedItem.connection.lastError}</span>
              </div>
            )}

            {/* Permissions & Scopes */}
            <div className="sos-int-section">
              <h3 className="sos-h2" style={{ marginBottom: 8 }}>
                API permissions requested
              </h3>
              <div>
                {selectedItem.provider.permissions.map((perm) => (
                  <div key={perm.scope} className="row">
                    <div>
                      <div style={{ fontWeight: 600 }}>{perm.label}</div>
                      <small style={{ display: 'block' }}>{perm.description}</small>
                      <small className="sos-inline-code" style={{ marginTop: 4, display: 'inline-block' }}>
                        {perm.scope}
                      </small>
                    </div>
                    <StatusTag
                      status={perm.accessLevel === 'write' ? 'wa' : 'ok'}
                      label={perm.accessLevel === 'write' ? 'Approval gated' : 'Read only'}
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Webhook note */}
            <div className="sos-int-section">
              <small style={{ color: 'var(--t2)', display: 'block' }}>
                {selectedItem.provider.webhookNotes}
                {selectedItem.provider.supportsWebhooks
                  ? ` Webhook endpoint: /api/v1/integrations/webhooks/${selectedItem.provider.id}`
                  : ''}
              </small>
            </div>

            {/* Server Config / Connect / Disconnect */}
            {!selectedItem.provider.serverConfigured ? (
              <div className="sos-int-config-box">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                  <ShieldAlert size={16} />
                  <span>Server configuration required</span>
                </div>
                <p className="sub" style={{ margin: '6px 0 8px' }}>
                  Specialist OS never fakes connected integrations. Configure the required server environment variables before connecting {selectedItem.provider.name}:
                </p>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {selectedItem.provider.missingEnvVars.map((envVar) => (
                    <span key={envVar} className="sos-inline-code">
                      {envVar}
                    </span>
                  ))}
                </div>
              </div>
            ) : selectedItem.connection.status !== 'connected' ? (
              <div className="sos-int-section">
                <h3 className="sos-h2" style={{ marginBottom: 10 }}>
                  {selectedItem.connection.status === 'token_expired'
                    ? `Reconnect ${selectedItem.provider.name}`
                    : `Connect ${selectedItem.provider.name}`}
                </h3>

                {!isOrgAdmin ? (
                  <p className="sub" style={{ margin: 0 }}>
                    Only organization administrators can authorize new integrations.
                  </p>
                ) : (
                  <div className="stack" style={{ gap: 12 }}>
                    {selectedItem.provider.id === 'shopify' && (
                      <Input
                        label="Shopify store domain"
                        placeholder="your-store.myshopify.com"
                        value={shopifyDomain}
                        onChange={(e) => setShopifyDomain(e.target.value)}
                        hint="Official Shopify Admin OAuth opens in a secure provider window."
                      />
                    )}

                    {selectedItem.provider.id === 'dhl' && (
                      <>
                        <Input
                          label="Connection label (optional)"
                          placeholder="e.g. EU Fulfillment Desk"
                          value={dhlAccountRef}
                          onChange={(e) => setDhlAccountRef(e.target.value)}
                        />
                        <Input
                          label="Verify with tracking number (optional)"
                          placeholder="Optional DHL tracking number to probe immediately"
                          value={dhlTestTracking}
                          onChange={(e) => setDhlTestTracking(e.target.value)}
                        />
                      </>
                    )}

                    <label className="sos-consent-row">
                      <input
                        type="checkbox"
                        checked={consentAccepted}
                        onChange={(e) => setConsentAccepted(e.target.checked)}
                      />
                      <span>
                        I have reviewed the API permissions above and consent to{' '}
                        <strong>{activeBundle?.organization.name}</strong> connecting{' '}
                        {selectedItem.provider.name}. Tokens remain strictly server-side or
                        in short-lived session memory and sensitive writes require human approval.
                      </span>
                    </label>

                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      {selectedItem.provider.authType === 'firebase_workspace_oauth' ? (
                        <button
                          type="button"
                          className="sos-google-btn"
                          disabled={connecting || !consentAccepted}
                          onClick={() => void handleConnect(selectedItem)}
                        >
                          <GoogleMarkSvg />
                          <span>
                            {connecting
                              ? 'Authorizing…'
                              : `Sign in with Google for ${selectedItem.provider.name}`}
                          </span>
                        </button>
                      ) : (
                        <Button
                          loading={connecting}
                          disabled={!consentAccepted}
                          onClick={() => void handleConnect(selectedItem)}
                        >
                          {selectedItem.provider.authType === 'oauth2_popup'
                            ? `Authorize ${selectedItem.provider.name}`
                            : `Enable ${selectedItem.provider.name}`}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="sos-int-connected-box">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                      {selectedItem.connection.accountLabel || selectedItem.provider.name}
                    </div>
                    <small style={{ color: 'var(--t2)', display: 'block' }}>
                      {selectedItem.connection.accountEmail
                        ? `${selectedItem.connection.accountEmail} · `
                        : ''}
                      Connected{' '}
                      {selectedItem.connection.lastSyncedAt
                        ? new Date(selectedItem.connection.lastSyncedAt).toLocaleString()
                        : ''}
                    </small>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {selectedItem.provider.authType === 'firebase_workspace_oauth' &&
                      !hasGoogleMemoryToken && (
                        <button
                          type="button"
                          className="sos-google-btn"
                          disabled={connecting}
                          onClick={() => void handleRefreshGoogleSession()}
                        >
                          <GoogleMarkSvg />
                          <span>
                            {connecting ? 'Authorizing…' : 'Authorize Google session'}
                          </span>
                        </button>
                      )}

                    {isOrgAdmin &&
                      (!confirmDisconnect ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setConfirmDisconnect(true)}
                        >
                          <Unplug size={13} />
                          Disconnect
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            loading={disconnecting}
                            onClick={() => void handleDisconnect(selectedItem.provider.id)}
                          >
                            Confirm disconnect
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmDisconnect(false)}
                          >
                            Cancel
                          </Button>
                        </>
                      ))}
                  </div>
                </div>

                {/* Live Actions Runner */}
                <div className="sos-int-section">
                  <h3 className="sos-h2" style={{ marginBottom: 10 }}>
                    Actions &amp; live verification
                  </h3>

                  <div className="stack" style={{ gap: 12 }}>
                    {selectedItem.provider.actions.map((action) => (
                      <div key={action.id} className="sos-int-action-card">
                        <div className="ch" style={{ marginBottom: 6 }}>
                          <span style={{ fontWeight: 700, fontSize: 13 }}>
                            {action.label}
                          </span>
                          <StatusTag
                            status={action.requiresApproval ? 'wa' : 'ok'}
                            label={
                              action.requiresApproval
                                ? 'Requires human approval'
                                : 'Direct read'
                            }
                          />
                        </div>
                        <p className="sub" style={{ margin: '0 0 10px', fontSize: 12 }}>
                          {action.description}
                        </p>

                        {action.fields.length > 0 && (
                          <div className="stack" style={{ gap: 8, marginBottom: 10 }}>
                            {action.fields.map((field) => {
                              const k = getFieldKey(
                                selectedItem.provider.id,
                                action.id,
                                field.name
                              );
                              if (field.type === 'textarea') {
                                return (
                                  <div key={field.name} className="sos-field">
                                    <label className="sos-label">{field.label}</label>
                                    <div className="sos-input-wrap">
                                      <textarea
                                        rows={3}
                                        placeholder={field.placeholder}
                                        value={actionInputs[k] || ''}
                                        onChange={(e) =>
                                          setActionInputs((prev) => ({
                                            ...prev,
                                            [k]: e.target.value,
                                          }))
                                        }
                                      />
                                    </div>
                                  </div>
                                );
                              }
                              return (
                                <Input
                                  key={field.name}
                                  label={field.label}
                                  type={field.type}
                                  placeholder={field.placeholder}
                                  value={actionInputs[k] || ''}
                                  onChange={(e) =>
                                    setActionInputs((prev) => ({
                                      ...prev,
                                      [k]: e.target.value,
                                    }))
                                  }
                                />
                              );
                            })}
                          </div>
                        )}

                        <Button
                          size="sm"
                          variant={action.requiresApproval ? 'outline' : 'primary'}
                          loading={runningActionId === action.id}
                          onClick={() => void handleRunAction(selectedItem, action)}
                        >
                          {action.requiresApproval ? 'Request human approval' : 'Run action'}
                        </Button>
                      </div>
                    ))}
                  </div>

                  {actionOutput && (
                    <div style={{ marginTop: 12 }}>
                      <div className="sos-int-notice-banner" style={{ marginBottom: 8 }}>
                        <span>
                          <strong>{actionOutput.actionLabel}:</strong> {actionOutput.summary}
                        </span>
                        {actionOutput.summary.includes('human approval') && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setSelectedProviderId(null);
                              setTab('approvals');
                            }}
                          >
                            Review approvals
                          </Button>
                        )}
                      </div>
                      {actionOutput.data !== undefined && (
                        <pre className="sos-pre-box">
                          {JSON.stringify(actionOutput.data, null, 2)}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Recent Provider Logs */}
            {detailLogs.length > 0 && (
              <div className="sos-int-section">
                <h3 className="sos-h2" style={{ marginBottom: 8 }}>
                  Recent activity for {selectedItem.provider.name}
                </h3>
                <div>
                  {detailLogs.slice(0, 6).map((entry) => (
                    <div key={entry.id} className="row">
                      <div>
                        <span style={{ fontWeight: 600 }}>{entry.eventType}</span>
                        <small style={{ display: 'block' }}>{entry.message}</small>
                      </div>
                      <small>{new Date(entry.createdAt).toLocaleString()}</small>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
