import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { apiClient, ApiClientError } from '../lib/api';
import {
  syncAgentConfigAndVersionToFirestore,
  syncAgentExecutionToFirestore,
} from '../lib/firebase';
import type {
  SpecialistAgentDetailResponse,
  SpecialistAgentDirectoryEntry,
  SpecialistAgentDirectoryResponse,
  SpecialistAgentExecutionRecord,
  SpecialistAgentId,
  SpecialistAgentStatus,
  TagStatus,
} from '../types';
import {
  Button,
  EmptyState,
  GlassCard,
  PageHeader,
  SkeletonCard,
  StatusTag,
} from '../components/ui';

type TopView = 'directory' | 'executions';
type DetailTab = 'overview' | 'config' | 'execute' | 'history';
type StatusFilter = 'all' | 'active' | 'paused';

const SENSITIVE_TOOLS = new Set([
  'integration:gmail:send_email',
  'integration:slack:post_message',
]);

const TOOL_LABELS: Record<string, string> = {
  'workspace:read_context': 'Read active organization context',
  'attachments:inspect_input': 'Inspect user-supplied attachments & text',
  'knowledge:search': 'Knowledge Hub · Search company knowledge (Read-only)',
  'documents:search': 'Document Intelligence · Search analyzed documents (Read-only)',
  'integration:google-drive:list_files': 'Google Drive · List files (Read-only)',
  'integration:gmail:list_messages': 'Gmail · List messages (Read-only)',
  'integration:gmail:send_email': 'Gmail · Send outbound email',
  'integration:slack:list_channels': 'Slack · List channels (Read-only)',
  'integration:slack:post_message': 'Slack · Post channel message',
  'integration:shopify:get_shop': 'Shopify · Read store info (Read-only)',
  'integration:shopify:list_orders': 'Shopify · List orders (Read-only)',
  'integration:dhl:track_shipment': 'DHL · Track shipment (Read-only)',
  'specialist:invoke_agent': 'Orchestrator · Invoke governed specialist capability',
  'specialist:handoff_brief': 'Orchestrator · Legacy handoff brief compatibility',
  none: 'Pure structured reasoning (no external tools)',
};

function formatToolLabel(toolId: string): string {
  return TOOL_LABELS[toolId] || toolId;
}

function executionStatusBadge(
  status: SpecialistAgentExecutionRecord['status']
): { tag: TagStatus; label: string } {
  if (status === 'completed') return { tag: 'ok', label: 'Completed' };
  if (status === 'awaiting_approval') {
    return { tag: 'wa', label: 'Awaiting approval' };
  }
  return { tag: 'off', label: 'Failed' };
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'No runs yet';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AgentsPage() {
  const { activeBundle, activeOrganizationId, setCreateModalOpen } = useWorkspace();
  const scopeOrgId = activeOrganizationId || 'personal';

  const [topView, setTopView] = useState<TopView>('directory');
  const [directoryData, setDirectoryData] =
    useState<SpecialistAgentDirectoryResponse | null>(null);
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [directoryError, setDirectoryError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [allExecutions, setAllExecutions] = useState<SpecialistAgentExecutionRecord[]>([]);
  const [loadingAllExecutions, setLoadingAllExecutions] = useState(false);
  const [expandedExecId, setExpandedExecId] = useState<string | null>(null);

  const [selectedAgentId, setSelectedAgentId] = useState<SpecialistAgentId | null>(
    null
  );
  const [detailData, setDetailData] = useState<SpecialistAgentDetailResponse | null>(
    null
  );
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNotice, setDetailNotice] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');

  // Config draft state
  const [draftStatus, setDraftStatus] = useState<SpecialistAgentStatus>('active');
  const [draftThreshold, setDraftThreshold] = useState<number>(70);
  const [draftRequireApproval, setDraftRequireApproval] = useState<boolean>(false);
  const [draftTools, setDraftTools] = useState<string[]>([]);
  const [savingConfig, setSavingConfig] = useState(false);

  // Version draft state
  const [draftInstruction, setDraftInstruction] = useState('');
  const [draftChangeNote, setDraftChangeNote] = useState('');
  const [publishingVersion, setPublishingVersion] = useState(false);
  const [activatingVersionId, setActivatingVersionId] = useState<string | null>(null);

  // Governed run state
  const [runPrompt, setRunPrompt] = useState('');
  const [runParams, setRunParams] = useState<Record<string, string>>({});
  const [runRequestedTools, setRunRequestedTools] = useState<string[]>([]);
  const [runningAgent, setRunningAgent] = useState(false);
  const [latestRunResult, setLatestRunResult] =
    useState<SpecialistAgentExecutionRecord | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoadingDirectory(true);
    setDirectoryError(null);
    try {
      const res = await apiClient.agents.list(scopeOrgId);
      setDirectoryData(res);
    } catch (err) {
      setDirectoryError(
        err instanceof Error ? err.message : 'Unable to load Specialist Agents.'
      );
    } finally {
      setLoadingDirectory(false);
    }
  }, [scopeOrgId]);

  const loadAllExecutions = useCallback(async () => {
    setLoadingAllExecutions(true);
    try {
      const res = await apiClient.agents.listExecutions({
        organizationId: scopeOrgId,
        limit: 60,
      });
      setAllExecutions(res.executions);
    } catch {
      setAllExecutions([]);
    } finally {
      setLoadingAllExecutions(false);
    }
  }, [scopeOrgId]);

  const hydrateConfigDrafts = useCallback((detail: SpecialistAgentDetailResponse) => {
    setDraftStatus(detail.agent.config.status);
    setDraftThreshold(detail.agent.config.confidenceThreshold);
    setDraftRequireApproval(detail.agent.config.requireHumanApproval);
    setDraftTools([...detail.agent.config.allowedTools]);
    setDraftInstruction(detail.agent.activeVersion.systemInstruction);
    setDraftChangeNote('');
    setRunRequestedTools(
      detail.agent.config.allowedTools.filter(
        (t) => t === 'workspace:read_context' || t === 'none'
      )
    );
    const paramInit: Record<string, string> = {};
    for (const p of detail.agent.definition.inputContract.parameters) {
      paramInit[p.key] = '';
    }
    setRunParams(paramInit);
  }, []);

  const loadDetail = useCallback(
    async (agentId: SpecialistAgentId) => {
      setLoadingDetail(true);
      setDetailError(null);
      try {
        const res = await apiClient.agents.getDetail(agentId, scopeOrgId);
        setDetailData(res);
        hydrateConfigDrafts(res);
      } catch (err) {
        setDetailError(
          err instanceof Error ? err.message : 'Unable to load agent details.'
        );
      } finally {
        setLoadingDetail(false);
      }
    },
    [hydrateConfigDrafts, scopeOrgId]
  );

  useEffect(() => {
    setSelectedAgentId(null);
    setDetailData(null);
    setLatestRunResult(null);
    void loadDirectory();
  }, [loadDirectory]);

  useEffect(() => {
    if (topView === 'executions' && !selectedAgentId) {
      void loadAllExecutions();
    }
  }, [topView, selectedAgentId, loadAllExecutions]);

  const openAgentDetail = (agentId: SpecialistAgentId, initialTab: DetailTab = 'overview') => {
    setSelectedAgentId(agentId);
    setDetailTab(initialTab);
    setDetailNotice(null);
    setDetailError(null);
    setLatestRunResult(null);
    setRunPrompt('');
    void loadDetail(agentId);
  };

  const handleBackToDirectory = () => {
    setSelectedAgentId(null);
    setDetailData(null);
    setDetailNotice(null);
    setDetailError(null);
    void loadDirectory();
  };

  const filteredAgents = useMemo(() => {
    const entries = directoryData?.agents || [];
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (statusFilter !== 'all' && entry.config.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.definition.name.toLowerCase().includes(q) ||
        entry.definition.domain.toLowerCase().includes(q) ||
        entry.definition.shortRole.toLowerCase().includes(q) ||
        entry.definition.description.toLowerCase().includes(q)
      );
    });
  }, [directoryData, searchQuery, statusFilter]);

  const handleSaveConfig = async () => {
    if (!detailData || !activeOrganizationId) return;
    setSavingConfig(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const res = await apiClient.agents.updateConfig(detailData.agent.definition.id, {
        organizationId: activeOrganizationId,
        status: draftStatus,
        confidenceThreshold: draftThreshold,
        requireHumanApproval: draftRequireApproval,
        allowedTools: draftTools,
      });

      void syncAgentConfigAndVersionToFirestore({
        config: res.config,
      }).catch(() => undefined);

      setDetailNotice('Agent configuration saved for this workspace.');
      await Promise.all([
        loadDetail(detailData.agent.definition.id),
        loadDirectory(),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to update agent configuration.'
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const handlePublishVersion = async () => {
    if (!detailData || !activeOrganizationId) return;
    const trimmed = draftInstruction.trim();
    if (trimmed.length < 10) {
      setDetailError('System instruction must be at least 10 characters.');
      return;
    }

    setPublishingVersion(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const res = await apiClient.agents.createVersion(detailData.agent.definition.id, {
        organizationId: activeOrganizationId,
        systemInstruction: trimmed,
        changeNote: draftChangeNote.trim() || undefined,
        activate: true,
      });

      void syncAgentConfigAndVersionToFirestore({
        config: res.config,
        version: res.version,
      }).catch(() => undefined);

      setDetailNotice(
        `Published and activated instruction version v${res.version.versionNumber}.`
      );
      await Promise.all([
        loadDetail(detailData.agent.definition.id),
        loadDirectory(),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to publish instruction version.'
      );
    } finally {
      setPublishingVersion(false);
    }
  };

  const handleActivateVersion = async (versionId: string) => {
    if (!detailData || !activeOrganizationId) return;
    setActivatingVersionId(versionId);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const res = await apiClient.agents.activateVersion(
        detailData.agent.definition.id,
        versionId,
        activeOrganizationId
      );

      void syncAgentConfigAndVersionToFirestore({
        config: res.config,
        version: res.activeVersion,
      }).catch(() => undefined);

      setDetailNotice(
        `Rolled back active instruction to v${res.activeVersion.versionNumber}.`
      );
      await Promise.all([
        loadDetail(detailData.agent.definition.id),
        loadDirectory(),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to activate version.'
      );
    } finally {
      setActivatingVersionId(null);
    }
  };

  const handleRunAgent = async () => {
    if (!detailData) return;
    if (!runPrompt.trim()) {
      setDetailError('Enter a task prompt to run this specialist agent.');
      return;
    }

    setRunningAgent(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const cleanParams: Record<string, string> = {};
      for (const [k, v] of Object.entries(runParams)) {
        if (v.trim()) cleanParams[k] = v.trim();
      }

      const res = await apiClient.agents.execute(detailData.agent.definition.id, {
        organizationId: scopeOrgId,
        prompt: runPrompt.trim(),
        parameters: cleanParams,
        requestedTools: runRequestedTools,
      });

      setLatestRunResult(res.execution);
      void syncAgentExecutionToFirestore(res.execution).catch(() => undefined);
      await Promise.all([
        loadDetail(detailData.agent.definition.id),
        loadDirectory(),
      ]);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setDetailError(err.message);
      } else {
        setDetailError(
          err instanceof Error ? err.message : 'Specialist agent run failed.'
        );
      }
      await loadDetail(detailData.agent.definition.id);
    } finally {
      setRunningAgent(false);
    }
  };

  const toggleDraftTool = (toolId: string) => {
    if (toolId === 'none') return;
    setDraftTools((prev) =>
      prev.includes(toolId) ? prev.filter((t) => t !== toolId) : [...prev, toolId]
    );
  };

  const toggleRunTool = (toolId: string) => {
    setRunRequestedTools((prev) =>
      prev.includes(toolId) ? prev.filter((t) => t !== toolId) : [...prev, toolId]
    );
  };

  const renderExecutionRow = (exec: SpecialistAgentExecutionRecord) => {
    const badge = executionStatusBadge(exec.status);
    const isExpanded = expandedExecId === exec.id;
    return (
      <div key={exec.id} className="sos-agent-exec-item">
        <div
          className="sos-agent-exec-head"
          role="button"
          tabIndex={0}
          onClick={() => setExpandedExecId(isExpanded ? null : exec.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setExpandedExecId(isExpanded ? null : exec.id);
            }
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="sos-agent-exec-title-line">
              <span className="sos-agent-exec-name">{exec.agentName}</span>
              <StatusTag status={badge.tag} label={badge.label} />
            </div>
            <p className="sos-agent-exec-input">{exec.inputSummary}</p>
            <div className="sos-agent-meta-line">
              <span>
                {exec.triggerSource === 'orchestrator' ? 'Orchestrator' : 'Direct run'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="sos-tabular">v{exec.versionNumber}</span>
              <span aria-hidden="true">·</span>
              <span className="sos-tabular">{exec.confidenceScore}% confidence</span>
              <span aria-hidden="true">·</span>
              <span className="sos-tabular">
                {exec.totalTokens.toLocaleString()} tokens
              </span>
              <span aria-hidden="true">·</span>
              <span className="sos-tabular">{exec.latencyMs} ms</span>
              <span aria-hidden="true">·</span>
              <span>{formatTimestamp(exec.createdAt)}</span>
            </div>
          </div>
          <span className="sos-agent-expand-cue">
            {isExpanded ? 'Hide details' : 'Inspect'}
          </span>
        </div>

        {isExpanded && (
          <div className="sos-agent-exec-details">
            {exec.requiresHumanApproval && exec.approvalReason && (
              <div className="sos-int-warn-banner" style={{ margin: '0 0 10px' }}>
                <ShieldAlert size={15} />
                <span>Human approval gate: {exec.approvalReason}</span>
              </div>
            )}

            {exec.errorMessage && (
              <div className="sos-ai-inline-error" style={{ margin: '0 0 10px' }}>
                <AlertTriangle size={15} />
                <span>{exec.errorMessage}</span>
              </div>
            )}

            {exec.outputSummary && (
              <p className="sos-agent-exec-summary">{exec.outputSummary}</p>
            )}

            <div className="sos-agent-meta-line" style={{ marginBottom: 8 }}>
              <span>
                Tools:{' '}
                {exec.toolsUsed.length > 0
                  ? exec.toolsUsed.map(formatToolLabel).join(', ')
                  : 'None'}
              </span>
              {exec.orchestrationTaskId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="sos-tabular">Task: {exec.orchestrationTaskId}</span>
                </>
              )}
            </div>

            {exec.structuredOutput && (
              <pre className="sos-pre-box">
                {JSON.stringify(exec.structuredOutput, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>
    );
  };

  if (selectedAgentId) {
    const entry = detailData?.agent;
    const canManage = Boolean(detailData?.canManageConfig);

    return (
      <div>
        <div className="sos-agent-detail-topbar">
          <Button variant="outline" size="sm" onClick={handleBackToDirectory}>
            <ArrowLeft size={14} />
            All AI Agents
          </Button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadDetail(selectedAgentId)}
              disabled={loadingDetail}
            >
              <RefreshCw size={14} />
              Refresh
            </Button>
          </div>
        </div>

        {loadingDetail && !detailData ? (
          <div className="stack">
            <SkeletonCard lines={4} />
            <SkeletonCard lines={5} />
          </div>
        ) : !entry ? (
          <EmptyState
            icon={<Bot size={20} />}
            title="Unable to load specialist agent"
            description={detailError || 'Try refreshing or returning to the directory.'}
            actionLabel="Back to directory"
            onAction={handleBackToDirectory}
          />
        ) : (
          <div className="stack">
            <GlassCard>
              <div className="sos-agent-detail-header">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="sos-agent-title-row">
                    <h1 className="sos-h1-page" style={{ fontSize: 26 }}>
                      {entry.definition.name}
                    </h1>
                    <StatusTag
                      status={entry.config.status === 'active' ? 'ok' : 'off'}
                      label={entry.config.status === 'active' ? 'Active' : 'Paused'}
                    />
                  </div>
                  <p className="sub" style={{ margin: '6px 0 10px' }}>
                    {entry.definition.description}
                  </p>
                  <div className="sos-agent-meta-line">
                    <span>{entry.definition.domain}</span>
                    <span aria-hidden="true">·</span>
                    <span className="sos-tabular">
                      Instruction v{entry.config.activeVersionNumber}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="sos-tabular">
                      Confidence threshold {entry.config.confidenceThreshold}%
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {entry.config.requireHumanApproval
                        ? 'Always requires human sign-off'
                        : 'Policy-gated human approval'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="sos-agent-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'overview'}
                  className={`sos-agent-tab ${detailTab === 'overview' ? 'on' : ''}`}
                  onClick={() => setDetailTab('overview')}
                >
                  Overview &amp; Capabilities
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'config'}
                  className={`sos-agent-tab ${detailTab === 'config' ? 'on' : ''}`}
                  onClick={() => setDetailTab('config')}
                >
                  Configuration &amp; Versions ({detailData.versions.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'execute'}
                  className={`sos-agent-tab ${detailTab === 'execute' ? 'on' : ''}`}
                  onClick={() => setDetailTab('execute')}
                >
                  Run &amp; Test
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'history'}
                  className={`sos-agent-tab ${detailTab === 'history' ? 'on' : ''}`}
                  onClick={() => setDetailTab('history')}
                >
                  Execution History ({detailData.executions.length})
                </button>
              </div>
            </GlassCard>

            {detailNotice && (
              <div className="sos-int-notice-banner" style={{ marginBottom: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <CheckCircle2 size={15} />
                  {detailNotice}
                </span>
              </div>
            )}

            {detailError && (
              <div className="sos-ai-error-banner" style={{ margin: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={15} />
                  {detailError}
                </span>
              </div>
            )}

            {detailTab === 'overview' && (
              <>
                <GlassCard>
                  <div className="ch">
                    <h2 className="sos-h2">Usage &amp; Reliability</h2>
                    <span className="sos-agent-meta-inline">
                      Last run: {formatTimestamp(entry.metrics.lastExecutedAt)}
                    </span>
                  </div>
                  <div className="sos-agent-stat-grid">
                    <div className="sos-agent-stat-cell">
                      <small>Total runs</small>
                      <strong className="sos-tabular">{entry.metrics.totalRuns}</strong>
                    </div>
                    <div className="sos-agent-stat-cell">
                      <small>Completed</small>
                      <strong className="sos-tabular">
                        {entry.metrics.completedRuns}
                      </strong>
                    </div>
                    <div className="sos-agent-stat-cell">
                      <small>Approval gated</small>
                      <strong className="sos-tabular">
                        {entry.metrics.approvalRequiredRuns}
                      </strong>
                    </div>
                    <div className="sos-agent-stat-cell">
                      <small>Failed</small>
                      <strong className="sos-tabular">{entry.metrics.failedRuns}</strong>
                    </div>
                    <div className="sos-agent-stat-cell">
                      <small>Total tokens</small>
                      <strong className="sos-tabular">
                        {entry.metrics.totalTokens.toLocaleString()}
                      </strong>
                    </div>
                    <div className="sos-agent-stat-cell">
                      <small>Avg latency</small>
                      <strong className="sos-tabular">
                        {entry.metrics.averageLatencyMs} ms
                      </strong>
                    </div>
                  </div>
                </GlassCard>

                <GlassCard>
                  <div className="ch">
                    <h2 className="sos-h2">Specialized Capabilities</h2>
                  </div>
                  {entry.definition.capabilities.map((cap) => (
                    <div key={cap.id} className="row" style={{ alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{cap.title}</div>
                        <small style={{ display: 'block', marginTop: 2 }}>
                          {cap.description}
                        </small>
                      </div>
                    </div>
                  ))}
                </GlassCard>

                <GlassCard>
                  <div className="ch">
                    <h2 className="sos-h2">Permitted Tools &amp; Governance Boundary</h2>
                    <span className="sos-agent-meta-inline sos-tabular">
                      {entry.config.allowedTools.length} of{' '}
                      {entry.definition.maxAllowedTools.length} enabled
                    </span>
                  </div>
                  {entry.definition.maxAllowedTools.map((toolId) => {
                    const enabled = entry.config.allowedTools.includes(toolId);
                    const isSensitive = SENSITIVE_TOOLS.has(toolId);
                    return (
                      <div key={toolId} className="row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600 }}>{formatToolLabel(toolId)}</div>
                          <small>
                            {toolId}
                            {isSensitive ? ' · Requires human approval before write' : ''}
                          </small>
                        </div>
                        <StatusTag
                          status={enabled ? 'ok' : 'off'}
                          label={enabled ? 'Enabled' : 'Disabled'}
                        />
                      </div>
                    );
                  })}
                </GlassCard>

                <GlassCard>
                  <div className="ch">
                    <h2 className="sos-h2">Validated Input &amp; Output Contract</h2>
                  </div>
                  <p className="sub" style={{ margin: '0 0 12px' }}>
                    {entry.definition.inputContract.summary}
                  </p>
                  {entry.definition.inputContract.parameters.map((param) => (
                    <div key={param.key} className="row">
                      <div>
                        <span style={{ fontWeight: 600 }}>{param.label}</span>{' '}
                        <small>({param.key})</small>
                      </div>
                      <small>{param.description}</small>
                    </div>
                  ))}
                  <div className="sos-int-section" style={{ paddingBottom: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                      Structured output fields
                    </div>
                    {entry.definition.outputContract.fields.map((field) => (
                      <div key={field.key} className="row">
                        <div>
                          <span style={{ fontWeight: 600 }}>{field.key}</span>{' '}
                          <small>· {field.type}</small>
                        </div>
                        <small>{field.description}</small>
                      </div>
                    ))}
                  </div>
                </GlassCard>
              </>
            )}

            {detailTab === 'config' && (
              <>
                {!canManage && (
                  <div className="sos-int-warn-banner" style={{ margin: 0 }}>
                    <ShieldAlert size={16} />
                    <span style={{ flex: 1 }}>
                      {!activeOrganizationId
                        ? 'Switch to or create a Company Workspace to customize agent status, tool permissions, and instruction versions.'
                        : `Your role (${detailData.userRole}) does not currently grant agent configuration access. Only members with agent configuration permission (such as Owner, Admin, or Manager) can edit Specialist Agent settings.`}
                    </span>
                    {!activeOrganizationId && (
                      <Button size="sm" onClick={() => setCreateModalOpen(true)}>
                        Create company
                      </Button>
                    )}
                  </div>
                )}

                <GlassCard>
                  <div className="ch">
                    <h2 className="sos-h2">Agent Governance Configuration</h2>
                    <SlidersHorizontal size={16} style={{ color: 'var(--t2)' }} />
                  </div>

                  <div className="sos-agent-form-grid">
                    <div className="sos-field">
                      <label className="sos-label" htmlFor="agent-status-select">
                        Operational status
                      </label>
                      <div className="sos-input-wrap">
                        <select
                          id="agent-status-select"
                          value={draftStatus}
                          disabled={!canManage || savingConfig}
                          onChange={(e) =>
                            setDraftStatus(e.target.value as SpecialistAgentStatus)
                          }
                        >
                          <option value="active">Active (callable by Orchestrator)</option>
                          <option value="paused">Paused (blocks execution)</option>
                        </select>
                      </div>
                    </div>

                    <div className="sos-field">
                      <label className="sos-label" htmlFor="agent-confidence-range">
                        Confidence threshold ({draftThreshold}%)
                      </label>
                      <div className="sos-input-wrap" style={{ gap: 12 }}>
                        <input
                          id="agent-confidence-range"
                          type="range"
                          min={0}
                          max={100}
                          value={draftThreshold}
                          disabled={!canManage || savingConfig}
                          onChange={(e) => setDraftThreshold(Number(e.target.value))}
                        />
                        <span
                          className="sos-tabular"
                          style={{ fontWeight: 700, fontSize: 13, minWidth: 38 }}
                        >
                          {draftThreshold}%
                        </span>
                      </div>
                      <span className="sos-field-hint">
                        Runs scoring below this threshold require human review.
                      </span>
                    </div>
                  </div>

                  <div style={{ marginTop: 14 }}>
                    <label className="sos-consent-row">
                      <input
                        type="checkbox"
                        checked={draftRequireApproval}
                        disabled={!canManage || savingConfig}
                        onChange={(e) => setDraftRequireApproval(e.target.checked)}
                      />
                      <span>
                        <strong>Always require human approval</strong> — Flag every
                        output from this agent as awaiting human sign-off regardless of
                        confidence score.
                      </span>
                    </label>
                  </div>

                  <div className="sos-int-section" style={{ paddingBottom: 0 }}>
                    <div className="sos-label" style={{ marginBottom: 8 }}>
                      Permitted controlled tools (bounded by registry security policy)
                    </div>
                    <div className="sos-agent-tool-list">
                      {entry.definition.maxAllowedTools.map((toolId) => {
                        const checked = draftTools.includes(toolId);
                        const locked = toolId === 'none';
                        return (
                          <label key={toolId} className="sos-consent-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!canManage || savingConfig || locked}
                              onChange={() => toggleDraftTool(toolId)}
                            />
                            <span>
                              <strong>{formatToolLabel(toolId)}</strong>{' '}
                              <small style={{ color: 'var(--t2)' }}>({toolId})</small>
                              {SENSITIVE_TOOLS.has(toolId) && (
                                <small
                                  style={{
                                    display: 'block',
                                    color: '#b45309',
                                    fontWeight: 600,
                                  }}
                                >
                                  Sensitive write tool — always triggers human approval
                                  before execution.
                                </small>
                              )}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    style={{
                      marginTop: 16,
                      display: 'flex',
                      justifyContent: 'flex-end',
                    }}
                  >
                    <Button
                      onClick={() => void handleSaveConfig()}
                      disabled={!canManage || savingConfig}
                      loading={savingConfig}
                    >
                      Save configuration
                    </Button>
                  </div>
                </GlassCard>

                <GlassCard>
                  <div className="ch">
                    <h2 className="sos-h2">System Instructions &amp; Versioning</h2>
                    <span className="sos-agent-meta-inline sos-tabular">
                      Live: v{entry.config.activeVersionNumber}
                    </span>
                  </div>

                  <div className="stack">
                    <div className="sos-field">
                      <label className="sos-label" htmlFor="agent-instruction-editor">
                        System instruction text
                      </label>
                      <div className="sos-input-wrap">
                        <textarea
                          id="agent-instruction-editor"
                          rows={5}
                          value={draftInstruction}
                          disabled={!canManage || publishingVersion}
                          onChange={(e) => setDraftInstruction(e.target.value)}
                          placeholder="Define the specialist agent's domain boundaries and governance rules…"
                        />
                      </div>
                      <span className="sos-field-hint sos-tabular">
                        {draftInstruction.trim().length} / 8,000 characters · Publishing
                        creates an immutable snapshot and activates it immediately.
                      </span>
                    </div>

                    <div className="sos-field">
                      <label className="sos-label" htmlFor="agent-version-note">
                        Change note
                      </label>
                      <div className="sos-input-wrap">
                        <input
                          id="agent-version-note"
                          type="text"
                          value={draftChangeNote}
                          disabled={!canManage || publishingVersion}
                          onChange={(e) => setDraftChangeNote(e.target.value)}
                          placeholder="Example: Added stricter SLA date verification rule"
                          maxLength={300}
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <Button
                        onClick={() => void handlePublishVersion()}
                        disabled={!canManage || publishingVersion}
                        loading={publishingVersion}
                      >
                        Publish new version
                      </Button>
                    </div>
                  </div>

                  <div className="sos-int-section" style={{ paddingBottom: 0 }}>
                    <div className="sos-label" style={{ marginBottom: 8 }}>
                      Version history
                    </div>
                    {detailData.versions.map((ver) => {
                      const isActive = ver.id === entry.config.activeVersionId;
                      return (
                        <div key={ver.id} className="row" style={{ alignItems: 'flex-start' }}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                              }}
                            >
                              <strong className="sos-tabular">v{ver.versionNumber}</strong>
                              {isActive && <StatusTag status="ok" label="Active" />}
                              <small>{formatTimestamp(ver.createdAt)}</small>
                            </div>
                            <p
                              style={{
                                margin: '4px 0',
                                fontSize: 13,
                                color: 'var(--t)',
                              }}
                            >
                              {ver.changeNote || 'Instruction snapshot'}
                            </p>
                            <small style={{ display: 'block', lineHeight: 1.45 }}>
                              {ver.systemInstruction}
                            </small>
                          </div>
                          {!isActive && canManage && (
                            <Button
                              variant="outline"
                              size="sm"
                              loading={activatingVersionId === ver.id}
                              disabled={Boolean(activatingVersionId)}
                              onClick={() => void handleActivateVersion(ver.id)}
                            >
                              Activate
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </GlassCard>
              </>
            )}

            {detailTab === 'execute' && (
              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Governed Agent Test Run</h2>
                  <span className="sos-agent-meta-inline sos-tabular">
                    Runs v{entry.config.activeVersionNumber} ·{' '}
                    {activeBundle ? activeBundle.organization.name : 'Personal scope'}
                  </span>
                </div>

                {entry.config.status === 'paused' && (
                  <div className="sos-int-warn-banner">
                    <AlertTriangle size={15} />
                    <span>
                      This specialist agent is currently paused. Running it will be
                      blocked by governance and recorded as failed until reactivated.
                    </span>
                  </div>
                )}

                <div className="stack">
                  <div className="sos-field">
                    <label className="sos-label" htmlFor="agent-run-prompt">
                      Task prompt
                    </label>
                    <div className="sos-input-wrap">
                      <textarea
                        id="agent-run-prompt"
                        rows={4}
                        value={runPrompt}
                        disabled={runningAgent}
                        onChange={(e) => setRunPrompt(e.target.value)}
                        placeholder={`Describe the ${entry.definition.domain.toLowerCase()} task for ${entry.definition.name}…`}
                      />
                    </div>
                  </div>

                  {entry.definition.inputContract.parameters.map((param) => (
                    <div key={param.key} className="sos-field">
                      <label className="sos-label" htmlFor={`param-${param.key}`}>
                        {param.label} (optional)
                      </label>
                      <div className="sos-input-wrap">
                        <input
                          id={`param-${param.key}`}
                          type="text"
                          value={runParams[param.key] || ''}
                          disabled={runningAgent}
                          onChange={(e) =>
                            setRunParams((prev) => ({
                              ...prev,
                              [param.key]: e.target.value,
                            }))
                          }
                          placeholder={param.description}
                        />
                      </div>
                    </div>
                  ))}

                  <div className="sos-field">
                    <span className="sos-label">
                      Tools requested for this run (permitted tools only)
                    </span>
                    <div className="sos-agent-tool-list">
                      {entry.config.allowedTools
                        .filter((t) => t !== 'none')
                        .map((toolId) => (
                          <label key={toolId} className="sos-consent-row">
                            <input
                              type="checkbox"
                              checked={runRequestedTools.includes(toolId)}
                              disabled={runningAgent}
                              onChange={() => toggleRunTool(toolId)}
                            />
                            <span>
                              <strong>{formatToolLabel(toolId)}</strong>{' '}
                              <small style={{ color: 'var(--t2)' }}>({toolId})</small>
                            </span>
                          </label>
                        ))}
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button
                      onClick={() => void handleRunAgent()}
                      loading={runningAgent}
                      disabled={runningAgent || !runPrompt.trim()}
                    >
                      <Play size={14} />
                      Run specialist agent
                    </Button>
                  </div>
                </div>

                {latestRunResult && (
                  <div className="sos-int-section" style={{ paddingBottom: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        marginBottom: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ fontSize: 14 }}>Latest execution output</strong>
                      <StatusTag
                        status={executionStatusBadge(latestRunResult.status).tag}
                        label={executionStatusBadge(latestRunResult.status).label}
                      />
                    </div>

                    {latestRunResult.requiresHumanApproval && (
                      <div className="sos-int-warn-banner">
                        <ShieldAlert size={15} />
                        <span>
                          Human approval required:{' '}
                          {latestRunResult.approvalReason ||
                            'Policy gate triggered.'}
                        </span>
                      </div>
                    )}

                    <p style={{ fontSize: 13.5, lineHeight: 1.55, margin: '0 0 10px' }}>
                      {latestRunResult.outputSummary}
                    </p>

                    <div className="sos-agent-meta-line" style={{ marginBottom: 10 }}>
                      <span className="sos-tabular">
                        {latestRunResult.confidenceScore}% confidence
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="sos-tabular">
                        {latestRunResult.totalTokens.toLocaleString()} tokens
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="sos-tabular">{latestRunResult.latencyMs} ms</span>
                    </div>

                    {latestRunResult.structuredOutput && (
                      <pre className="sos-pre-box">
                        {JSON.stringify(latestRunResult.structuredOutput, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </GlassCard>
            )}

            {detailTab === 'history' && (
              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Agent Execution History</h2>
                  <span className="sos-agent-meta-inline sos-tabular">
                    {detailData.executions.length} runs
                  </span>
                </div>
                {detailData.executions.length === 0 ? (
                  <EmptyState
                    icon={<Clock size={20} />}
                    title="No executions recorded yet"
                    description="Runs invoked by the AI Orchestrator or direct tests will appear here with token and validation logs."
                    actionLabel="Run a test"
                    onAction={() => setDetailTab('execute')}
                  />
                ) : (
                  <div className="sos-agent-exec-list">
                    {detailData.executions.map(renderExecutionRow)}
                  </div>
                )}
              </GlassCard>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="AI Agents"
        subtitle="Governed specialist capabilities orchestrated across your organization tools and safety gates."
        actions={
          <div className="sos-agent-segmented" role="tablist" aria-label="Agent views">
            <button
              type="button"
              role="tab"
              aria-selected={topView === 'directory'}
              className={`sos-agent-seg-btn ${topView === 'directory' ? 'on' : ''}`}
              onClick={() => setTopView('directory')}
            >
              Directory ({directoryData?.agents.length ?? 5})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={topView === 'executions'}
              className={`sos-agent-seg-btn ${topView === 'executions' ? 'on' : ''}`}
              onClick={() => setTopView('executions')}
            >
              Execution History
            </button>
          </div>
        }
      />

      {!activeOrganizationId && (
        <div className="sos-int-warn-banner" style={{ marginBottom: 16 }}>
          <ShieldAlert size={16} />
          <span style={{ flex: 1 }}>
            Viewing personal sandbox scope. Create or select a Company Workspace to
            persist organization-level tool permissions, thresholds, and instruction
            versions.
          </span>
          <Button size="sm" onClick={() => setCreateModalOpen(true)}>
            Create company
          </Button>
        </div>
      )}

      {directoryError && (
        <div className="sos-ai-error-banner" style={{ margin: '0 0 16px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} />
            {directoryError}
          </span>
          <Button variant="outline" size="sm" onClick={() => void loadDirectory()}>
            Retry
          </Button>
        </div>
      )}

      {topView === 'directory' ? (
        <>
          <div className="sos-int-toolbar">
            <div className="sos-int-filters">
              <div className="sos-input-wrap" style={{ minWidth: 260, flex: '1 1 280px' }}>
                <Search size={15} style={{ color: 'var(--t2)' }} />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search specialist agents by name, domain, or role…"
                  aria-label="Search specialist agents"
                />
              </div>

              <div className="sos-agent-segmented" role="group" aria-label="Status filter">
                <button
                  type="button"
                  className={`sos-agent-seg-btn ${statusFilter === 'all' ? 'on' : ''}`}
                  onClick={() => setStatusFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`sos-agent-seg-btn ${statusFilter === 'active' ? 'on' : ''}`}
                  onClick={() => setStatusFilter('active')}
                >
                  Active
                </button>
                <button
                  type="button"
                  className={`sos-agent-seg-btn ${statusFilter === 'paused' ? 'on' : ''}`}
                  onClick={() => setStatusFilter('paused')}
                >
                  Paused
                </button>
              </div>
            </div>
          </div>

          {loadingDirectory ? (
            <div className="sos-int-grid">
              <SkeletonCard lines={4} />
              <SkeletonCard lines={4} />
              <SkeletonCard lines={4} />
              <SkeletonCard lines={4} />
            </div>
          ) : directoryError && !directoryData ? (
            <EmptyState
              icon={<AlertTriangle size={20} />}
              title="Unable to load specialist agents"
              description={directoryError}
              actionLabel="Retry"
              onAction={() => void loadDirectory()}
            />
          ) : filteredAgents.length === 0 ? (
            <EmptyState
              icon={<Bot size={20} />}
              title="No matching specialist agents"
              description="Clear your search query or status filter to inspect all governed capabilities."
              actionLabel="Reset filters"
              onAction={() => {
                setSearchQuery('');
                setStatusFilter('all');
              }}
            />
          ) : (
            <div className="sos-agent-grid">
              {filteredAgents.map((entry: SpecialistAgentDirectoryEntry) => (
                <GlassCard key={entry.definition.id}>
                  <div className="sos-int-card-head">
                    <div style={{ minWidth: 0 }}>
                      <h2 className="sos-h2">{entry.definition.name}</h2>
                      <div className="sos-agent-domain-line">
                        {entry.definition.domain}
                        <span aria-hidden="true"> · </span>
                        <span>{entry.definition.shortRole}</span>
                      </div>
                    </div>
                    <StatusTag
                      status={entry.config.status === 'active' ? 'ok' : 'off'}
                      label={entry.config.status === 'active' ? 'Active' : 'Paused'}
                    />
                  </div>

                  <p className="sub" style={{ margin: '10px 0 14px', lineHeight: 1.5 }}>
                    {entry.definition.description}
                  </p>

                  <div className="sos-agent-meta-line" style={{ marginBottom: 14 }}>
                    <span className="sos-tabular">
                      v{entry.config.activeVersionNumber}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="sos-tabular">
                      {entry.config.allowedTools.length} tools
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="sos-tabular">
                      {entry.metrics.totalRuns} runs
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="sos-tabular">
                      {entry.metrics.totalTokens.toLocaleString()} tokens
                    </span>
                  </div>

                  <div className="sos-int-card-meta">
                    <span>
                      {entry.config.requireHumanApproval
                        ? 'Mandatory approval gate'
                        : `${entry.config.confidenceThreshold}% threshold`}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openAgentDetail(entry.definition.id, 'overview')}
                    >
                      Configure &amp; inspect
                    </Button>
                  </div>
                </GlassCard>
              ))}
            </div>
          )}
        </>
      ) : (
        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">All Specialist Agent Executions</h2>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadAllExecutions()}
              disabled={loadingAllExecutions}
            >
              <RefreshCw size={14} />
              Refresh
            </Button>
          </div>
          {loadingAllExecutions ? (
            <SkeletonCard lines={5} />
          ) : allExecutions.length === 0 ? (
            <EmptyState
              icon={<Clock size={20} />}
              title="No specialist agent runs recorded yet"
              description="Execution logs from both AI Orchestrator routing and direct agent runs will appear here."
              actionLabel="Browse directory"
              onAction={() => setTopView('directory')}
            />
          ) : (
            <div className="sos-agent-exec-list">
              {allExecutions.map(renderExecutionRow)}
            </div>
          )}
        </GlassCard>
      )}
    </div>
  );
}
