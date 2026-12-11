import { useEffect, useState } from 'react';
import { QUICK_ACTIONS } from '../config/navigation';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { apiClient } from '../lib/api';
import type {
  AiUsageSummary,
  IntegrationMarketplaceItem,
  PendingAiDraft,
  RouteId,
  SpecialistAgentDirectoryEntry,
} from '../types';
import {
  Button,
  GlassCard,
  ProgressBar,
  PromptBar,
  SkeletonCard,
  StatusPill,
  StatusTag,
} from '../components/ui';

interface DashboardPageProps {
  onNavigate: (route: RouteId) => void;
  onStartAiChat?: (draft: PendingAiDraft) => void;
}

export function DashboardPage({ onNavigate, onStartAiChat }: DashboardPageProps) {
  const { user } = useAuth();
  const { activeBundle, activeOrganizationId, setCreateModalOpen } = useWorkspace();
  const [prompt, setPrompt] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [usage, setUsage] = useState<AiUsageSummary | null>(null);
  const [connectedIntegrations, setConnectedIntegrations] = useState<
    IntegrationMarketplaceItem[]
  >([]);
  const [agents, setAgents] = useState<SpecialistAgentDirectoryEntry[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(true);
  const firstName = user?.displayName?.trim().split(/\s+/)[0] || '';

  useEffect(() => {
    let active = true;
    const scopeId = activeOrganizationId || 'personal';
    apiClient.ai
      .getUsage(scopeId)
      .then((res) => {
        if (active) setUsage(res.usage);
      })
      .catch(() => {
        if (active) setUsage(null);
      });

    setLoadingAgents(true);
    apiClient.agents
      .list(scopeId)
      .then((res) => {
        if (active) setAgents(res.agents);
      })
      .catch(() => {
        if (active) setAgents([]);
      })
      .finally(() => {
        if (active) setLoadingAgents(false);
      });

    if (activeOrganizationId) {
      apiClient.integrations
        .list(activeOrganizationId)
        .then((res) => {
          if (active) {
            setConnectedIntegrations(
              res.integrations.filter((i) => i.connection.status === 'connected')
            );
          }
        })
        .catch(() => {
          if (active) setConnectedIntegrations([]);
        });
    } else {
      setConnectedIntegrations([]);
    }

    return () => {
      active = false;
    };
  }, [activeOrganizationId]);

  const handleSubmit = () => {
    if (onStartAiChat && (prompt.trim() || attachedFiles.length > 0)) {
      const nextDraft: PendingAiDraft = {
        prompt: prompt.trim(),
        files: attachedFiles,
      };
      setPrompt('');
      setAttachedFiles([]);
      onStartAiChat(nextDraft);
      return;
    }
    onNavigate('ai-workspace');
  };

  const requestsCount = usage?.requestsThisMonth ?? 0;
  const usagePercent = Math.min(100, Math.round((requestsCount / 100) * 100));

  return (
    <div className="sos-grid">
      <div className="stack">
        <div>
          <StatusPill
            label={
              activeBundle
                ? `Active workspace: ${activeBundle.organization.name}`
                : 'Ready to assist'
            }
          />
          <h1 className="sos-h1-hero">
            {firstName ? (
              <>
                Welcome back, <em>{firstName}</em>
              </>
            ) : (
              <>
                Welcome to <em>Specialist OS</em>
              </>
            )}
            <span>How can I help you today?</span>
          </h1>
          <p className="sub">Your AI specialist for complex business operations.</p>
        </div>

        <PromptBar
          value={prompt}
          onChange={setPrompt}
          onSubmit={handleSubmit}
          onAttachFiles={(files) => {
            setAttachedFiles((prev) => [...prev, ...files].slice(0, 4));
          }}
          placeholder="Ask anything or upload your documents…"
          ariaLabel="Ask"
          showSparkle
        />

        {attachedFiles.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {attachedFiles.map((file, idx) => (
              <span key={`${file.name}-${idx}`} className="sos-ai-attachment-chip">
                <span className="sos-ai-attachment-name">{file.name}</span>
                <button
                  type="button"
                  className="sos-ai-attachment-remove"
                  onClick={() =>
                    setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                  }
                  aria-label={`Remove ${file.name}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="chips">
          {QUICK_ACTIONS.map((chip) => (
            <a
              key={chip.route}
              className="glass chip"
              href={`#${chip.route}`}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(chip.route);
              }}
            >
              <span>{chip.label}</span>
              <span aria-hidden="true">›</span>
            </a>
          ))}
        </div>

        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">Company workspace</h2>
            {activeBundle ? (
              <button
                type="button"
                onClick={() => onNavigate('company-workspace')}
              >
                Manage ›
              </button>
            ) : (
              <StatusTag status="wa" label="Setup needed" />
            )}
          </div>
          {activeBundle ? (
            <div>
              <div className="row">
                <span>Organization</span>
                <small>{activeBundle.organization.name}</small>
              </div>
              <div className="row">
                <span>Industry &amp; size</span>
                <small>
                  {activeBundle.organization.industry} ·{' '}
                  {activeBundle.organization.companySize}
                </small>
              </div>
              <div className="row">
                <span>Workspace URL</span>
                <small>/{activeBundle.organization.slug}</small>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <p className="sub" style={{ margin: 0 }}>
                Create a company workspace to store your organization profile and isolate business operations.
              </p>
              <Button size="sm" onClick={() => setCreateModalOpen(true)}>
                Create company
              </Button>
            </div>
          )}
        </GlassCard>

        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">Specialist agents at work</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <StatusTag
                status={
                  agents.some((a) => a.config.status === 'active') ? 'ok' : 'off'
                }
                label={`${agents.filter((a) => a.config.status === 'active').length} active`}
              />
              <button type="button" onClick={() => onNavigate('agents')}>
                Manage ›
              </button>
            </div>
          </div>
          {loadingAgents ? (
            <SkeletonCard lines={3} />
          ) : agents.length === 0 ? (
            <p className="sub" style={{ margin: 0 }}>
              Specialist agents are initializing.
            </p>
          ) : (
            <div>
              {agents.map((entry) => (
                <div key={entry.definition.id} className="row">
                  <div style={{ minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{entry.definition.name}</span>
                    <small style={{ display: 'block', marginTop: 2 }}>
                      {entry.definition.domain} ·{' '}
                      <span className="sos-tabular">
                        v{entry.config.activeVersionNumber} · {entry.metrics.totalRuns}{' '}
                        {entry.metrics.totalRuns === 1 ? 'run' : 'runs'}
                      </span>
                    </small>
                  </div>
                  <StatusTag
                    status={entry.config.status === 'active' ? 'ok' : 'off'}
                    label={entry.config.status === 'active' ? 'Active' : 'Paused'}
                  />
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      <div className="stack">
        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">Connected apps</h2>
            <a
              href="#integrations"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('integrations');
              }}
            >
              Manage ›
            </a>
          </div>
          {connectedIntegrations.length === 0 ? (
            <p className="sub" style={{ margin: 0 }}>
              No integrations connected yet.
            </p>
          ) : (
            <div className="apps">
              {connectedIntegrations.map((item) => (
                <div
                  key={item.provider.id}
                  className="app"
                  title={`${item.provider.name} · ${item.connection.accountLabel || 'Connected'}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onNavigate('integrations')}
                >
                  {item.provider.shortInitial}
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard>
          <div className="ch">
            <h2 className="sos-h2">Recent activity</h2>
            <a
              href="#activity"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('activity');
              }}
            >
              View all ›
            </a>
          </div>
          <p className="sub" style={{ margin: 0 }}>
            No recent activity yet.
          </p>
        </GlassCard>

        <GlassCard variant="promo">
          <h2 className="sos-h2">Boost your productivity</h2>
          <p className="sub">Automate repetitive tasks with AI workflows.</p>
          <Button onClick={() => onNavigate('workflows')}>Create workflow</Button>
        </GlassCard>

        <GlassCard>
          <h2 className="sos-h2">Usage this month</h2>
          <p className="sub" style={{ margin: '6px 0 10px' }}>
            {requestsCount} AI {requestsCount === 1 ? 'request' : 'requests'} completed
            {usage && usage.tokensThisMonth > 0
              ? ` · ${usage.tokensThisMonth.toLocaleString()} tokens`
              : ''}
          </p>
          <ProgressBar percent={usagePercent} />
        </GlassCard>
      </div>
    </div>
  );
}
