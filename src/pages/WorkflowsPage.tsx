import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  FileOutput,
  GitBranch,
  History,
  Link2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow,
  XCircle,
  Zap,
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
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  deleteWorkflowInFirestore,
  syncWorkflowDefinitionToFirestore,
  syncWorkflowRunPackageToFirestore,
} from '../lib/firebase';
import type {
  ApprovalReviewerCandidate,
  ApprovalRiskLevel,
  ApprovalReviewerRoleRequirement,
  KnowledgeCollectionRecord,
  RouteId,
  SpecialistAgentDirectoryEntry,
  SpecialistAgentId,
  TagStatus,
  WorkflowAuditEventType,
  WorkflowCategory,
  WorkflowConditionOperator,
  WorkflowConditionRule,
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
  WorkflowStepType,
  WorkflowTriggerType,
} from '../types';

type PrimaryViewTab = 'workflows' | 'runs';
type StudioSubTab = 'canvas' | 'settings' | 'versions';

interface WorkflowsPageProps {
  onNavigate?: (route: RouteId) => void;
}

const STEP_TYPE_META: Record<
  WorkflowStepType,
  { label: string; shortLabel: string; accent: string; tint: string }
> = {
  trigger: {
    label: 'Trigger',
    shortLabel: 'Trigger',
    accent: '#7047f5',
    tint: 'rgba(112, 71, 245, 0.1)',
  },
  knowledge_search: {
    label: 'Knowledge Hub Search',
    shortLabel: 'Knowledge',
    accent: '#0284c7',
    tint: 'rgba(2, 132, 199, 0.1)',
  },
  specialist_agent: {
    label: 'Specialist Agent',
    shortLabel: 'Agent',
    accent: '#4f46e5',
    tint: 'rgba(79, 70, 229, 0.1)',
  },
  orchestrator_task: {
    label: 'AI Orchestrator',
    shortLabel: 'Orchestrator',
    accent: '#7c3aed',
    tint: 'rgba(124, 58, 237, 0.1)',
  },
  condition: {
    label: 'Condition & Branch',
    shortLabel: 'Condition',
    accent: '#d97706',
    tint: 'rgba(217, 119, 6, 0.1)',
  },
  human_approval: {
    label: 'Human Approval Gate',
    shortLabel: 'Approval',
    accent: '#b45309',
    tint: 'rgba(180, 83, 9, 0.1)',
  },
  output: {
    label: 'Workflow Output',
    shortLabel: 'Output',
    accent: '#15803d',
    tint: 'rgba(21, 128, 61, 0.1)',
  },
};

const WORKFLOW_ALLOWED_TOOL_OPTIONS: Array<{ id: string; label: string; detail: string }> = [
  {
    id: 'workspace:read_context',
    label: 'Workspace Context',
    detail: 'Read organization metadata and active members.',
  },
  {
    id: 'attachments:inspect_input',
    label: 'Inspect Input Payload',
    detail: 'Inspect structured trigger fields and notes.',
  },
  {
    id: 'knowledge:search',
    label: 'Knowledge Hub Search',
    detail: 'Retrieve grounded policy and reference excerpts.',
  },
  {
    id: 'documents:search',
    label: 'Document Intelligence',
    detail: 'Read extracted facts and compliance findings.',
  },
  {
    id: 'specialist:invoke_agent',
    label: 'Specialist Execution',
    detail: 'Run governed specialist reasoning within scope.',
  },
  {
    id: 'specialist:handoff_brief',
    label: 'Specialist Handoff Brief',
    detail: 'Prepare structured handoff summaries for downstream steps.',
  },
];

const FALLBACK_AGENT_OPTIONS: Array<{ id: SpecialistAgentId; name: string }> = [
  { id: 'document-analysis', name: 'Document Analysis Agent' },
  { id: 'business-research', name: 'Business Research Agent' },
  { id: 'data-extraction', name: 'Data Extraction Agent' },
  { id: 'compliance-checking', name: 'Compliance Checking Agent' },
  { id: 'business-operations', name: 'Business Operations Agent' },
];

const CATEGORY_LABELS: Record<WorkflowCategory, string> = {
  operations: 'Operations',
  compliance: 'Compliance',
  research: 'Research',
  document_intake: 'Document Intake',
  custom: 'Custom',
};

const TRIGGER_LABELS: Record<WorkflowTriggerType, string> = {
  manual: 'Manual',
  event: 'Event',
  schedule_ready: 'Schedule Ready',
};

const FAILURE_POLICY_LABELS: Record<WorkflowFailurePolicy, string> = {
  fail_fast: 'Fail fast',
  retry_then_fail: 'Retry then fail',
  continue_on_branch: 'Continue on branch',
};

const OPERATOR_LABELS: Record<WorkflowConditionOperator, string> = {
  equals: 'equals',
  not_equals: 'does not equal',
  contains: 'contains',
  not_contains: 'does not contain',
  greater_than: 'greater than',
  less_than: 'less than',
  exists: 'exists',
  is_true: 'is true',
  is_false: 'is false',
};

const AUDIT_LABELS: Record<WorkflowAuditEventType, string> = {
  run_queued: 'Run Queued',
  run_started: 'Run Started',
  step_started: 'Step Started',
  step_completed: 'Step Completed',
  step_retried: 'Step Retried',
  step_failed: 'Step Failed',
  branch_evaluated: 'Branch Evaluated',
  approval_requested: 'Approval Requested',
  approval_approved: 'Approval Approved',
  approval_rejected: 'Approval Rejected',
  run_paused: 'Run Paused',
  run_resumed: 'Run Resumed',
  run_cancelled: 'Run Cancelled',
  run_completed: 'Run Completed',
  run_failed: 'Run Failed',
};

const NODE_WIDTH = 224;
const NODE_HEIGHT = 86;

function getWorkflowStatusTag(status: WorkflowStatus): { tag: TagStatus; label: string } {
  switch (status) {
    case 'active':
      return { tag: 'ok', label: 'Active' };
    case 'draft':
      return { tag: 'wa', label: 'Draft' };
    case 'paused':
      return { tag: 'wa', label: 'Paused' };
    case 'archived':
      return { tag: 'off', label: 'Archived' };
    default:
      return { tag: 'wa', label: status };
  }
}

function getRunStatusTag(status: WorkflowRunStatus): { tag: TagStatus; label: string } {
  switch (status) {
    case 'completed':
      return { tag: 'ok', label: 'Completed' };
    case 'running':
      return { tag: 'ok', label: 'Running' };
    case 'queued':
      return { tag: 'wa', label: 'Queued' };
    case 'paused':
      return { tag: 'wa', label: 'Paused' };
    case 'awaiting_approval':
      return { tag: 'wa', label: 'Awaiting Approval' };
    case 'failed':
      return { tag: 'off', label: 'Failed' };
    case 'cancelled':
      return { tag: 'off', label: 'Cancelled' };
    default:
      return { tag: 'wa', label: status };
  }
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderStepIcon(type: WorkflowStepType) {
  switch (type) {
    case 'trigger':
      return <Zap size={14} />;
    case 'knowledge_search':
      return <Database size={14} />;
    case 'specialist_agent':
      return <Bot size={14} />;
    case 'orchestrator_task':
      return <Sparkles size={14} />;
    case 'condition':
      return <GitBranch size={14} />;
    case 'human_approval':
      return <ShieldCheck size={14} />;
    case 'output':
      return <FileOutput size={14} />;
    default:
      return <Workflow size={14} />;
  }
}

function createStarterGraph(): {
  steps: WorkflowStepDefinition[];
  edges: WorkflowEdgeDefinition[];
} {
  return {
    steps: [
      {
        id: 'step_trigger',
        type: 'trigger',
        title: 'Process Trigger',
        description: 'Receives JSON input payload to start this workflow.',
        position: { x: 60, y: 140 },
        config: {
          triggerEventName: 'manual_process_start',
          sampleInputJson: JSON.stringify(
            { topic: 'Quarterly compliance check', requestId: 'REQ-1001' },
            null,
            2
          ),
        },
      },
      {
        id: 'step_agent_1',
        type: 'specialist_agent',
        title: 'Specialist Analysis',
        description: 'Runs a governed Specialist Agent over the workflow input.',
        position: { x: 350, y: 140 },
        config: {
          agentId: 'business-operations',
          promptTemplate:
            'Analyze the workflow request "{{input.topic}}" (ID: {{input.requestId}}) and summarize key risks and recommended actions.',
          requestedTools: ['workspace:read_context', 'knowledge:search'],
        },
      },
      {
        id: 'step_output_done',
        type: 'output',
        title: 'Workflow Output',
        description: 'Consolidates step results into the final workflow summary.',
        position: { x: 640, y: 140 },
        config: {
          outputTemplate:
            'Completed request {{input.requestId}}.\n\nAgent Summary:\n{{steps.step_agent_1.outputSummary}}',
        },
      },
    ],
    edges: [
      {
        id: 'edge_1',
        sourceStepId: 'step_trigger',
        targetStepId: 'step_agent_1',
        label: 'Start Analysis',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
      {
        id: 'edge_2',
        sourceStepId: 'step_agent_1',
        targetStepId: 'step_output_done',
        label: 'Finalize',
        isDefault: true,
        matchMode: 'all',
        rules: [],
      },
    ],
  };
}

function defaultStepConfig(type: WorkflowStepType): WorkflowStepDefinition['config'] {
  switch (type) {
    case 'trigger':
      return {
        triggerEventName: 'workflow_started',
        sampleInputJson: '{\n  "topic": "Operational review"\n}',
      };
    case 'knowledge_search':
      return {
        queryTemplate: '{{input.topic}}',
        collectionId: '',
        resultLimit: 5,
      };
    case 'specialist_agent':
      return {
        agentId: 'business-operations',
        promptTemplate: 'Analyze workflow input: {{input.topic}}',
        requestedTools: ['workspace:read_context', 'knowledge:search'],
      };
    case 'orchestrator_task':
      return {
        orchestratorPromptTemplate:
          'Decompose and coordinate an internal action brief for: {{input.topic}}',
      };
    case 'condition':
      return {
        conditionDescription: 'Evaluate context fields and route to the matching branch.',
      };
    case 'human_approval':
      return {
        approvalTitle: 'Workflow review checkpoint',
        approvalSummary: 'Human confirmation required before proceeding downstream.',
        riskLevel: 'medium',
        requiredReviewerRole: 'specialist_or_admin',
      };
    case 'output':
      return {
        outputTemplate: 'Workflow completed successfully.',
      };
  }
}

export function WorkflowsPage({ onNavigate }: WorkflowsPageProps) {
  const { activeBundle, activeOrganizationId, setCreateModalOpen } = useWorkspace();
  const currentUserId = activeBundle?.membership.userId || '';

  const [mainTab, setMainTab] = useState<PrimaryViewTab>('workflows');
  const [overview, setOverview] = useState<WorkflowOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  // Supporting workspace directories (Knowledge collections, Specialist Agents, Reviewers)
  const [collections, setCollections] = useState<KnowledgeCollectionRecord[]>([]);
  const [agents, setAgents] = useState<SpecialistAgentDirectoryEntry[]>([]);
  const [reviewers, setReviewers] = useState<ApprovalReviewerCandidate[]>([]);

  // Library filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<WorkflowStatus | 'all'>('all');

  // Studio / Selected Workflow
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [workflowDetail, setWorkflowDetail] = useState<WorkflowDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioSubTab>('canvas');

  // Draft builder state (unsaved edits isolated locally until Save New Version)
  const [draftSteps, setDraftSteps] = useState<WorkflowStepDefinition[]>([]);
  const [draftEdges, setDraftEdges] = useState<WorkflowEdgeDefinition[]>([]);
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftCategory, setDraftCategory] = useState<WorkflowCategory>('operations');
  const [draftStatus, setDraftStatus] = useState<WorkflowStatus>('draft');
  const [draftTriggerType, setDraftTriggerType] = useState<WorkflowTriggerType>('manual');
  const [draftFailurePolicy, setDraftFailurePolicy] =
    useState<WorkflowFailurePolicy>('retry_then_fail');
  const [draftDefaultMaxRetries, setDraftDefaultMaxRetries] = useState(1);
  const [draftPreventDuplicateActive, setDraftPreventDuplicateActive] = useState(true);
  const [draftDedupWindowSec, setDraftDedupWindowSec] = useState(120);
  const [draftMaxConcurrent, setDraftMaxConcurrent] = useState(3);
  const [draftChangeNote, setDraftChangeNote] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [savingStudio, setSavingStudio] = useState(false);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);

  // Visual Canvas Selection & Drag state
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectSourceStepId, setConnectSourceStepId] = useState<string | null>(null);
  const dragStateRef = useRef<{
    stepId: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const canvasSurfaceRef = useRef<HTMLDivElement | null>(null);

  // Create Workflow Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createTemplateId, setCreateTemplateId] = useState<string>('compliance-intake-escalation');
  const [createName, setCreateName] = useState('');
  const [createDescription, setCreateDescription] = useState('');
  const [createCategory, setCreateCategory] = useState<WorkflowCategory>('compliance');
  const [createInitialStatus, setCreateInitialStatus] = useState<'draft' | 'active'>('active');
  const [createTriggerType, setCreateTriggerType] = useState<WorkflowTriggerType>('manual');
  const [createFailurePolicy, setCreateFailurePolicy] =
    useState<WorkflowFailurePolicy>('retry_then_fail');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Delete Confirm Modal
  const [deleteTarget, setDeleteTarget] = useState<WorkflowDefinitionRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Trigger / Run Now Modal
  const [triggerTarget, setTriggerTarget] = useState<WorkflowDefinitionRecord | null>(null);
  const [triggerInputJson, setTriggerInputJson] = useState('{}');
  const [triggerSource, setTriggerSource] = useState<WorkflowRunTriggerSource>('manual');
  const [triggerIdempotencyKey, setTriggerIdempotencyKey] = useState('');
  const [triggerMode, setTriggerMode] = useState<'sync' | 'async'>('sync');
  const [triggerBusy, setTriggerBusy] = useState(false);
  const [triggerError, setTriggerError] = useState<string | null>(null);

  // Execution Queue & Run Monitor
  const [runs, setRuns] = useState<WorkflowRunRecord[]>([]);
  const [runStatusFilter, setRunStatusFilter] = useState<WorkflowRunStatus | 'all'>('all');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runDetail, setRunDetail] = useState<WorkflowRunDetailResponse | null>(null);
  const [loadingRunDetail, setLoadingRunDetail] = useState(false);
  const [runActionNote, setRunActionNote] = useState('');
  const [runActionBusy, setRunActionBusy] = useState<
    'pause' | 'resume' | 'retry' | 'cancel' | null
  >(null);

  const loadSupportingData = useCallback(async (orgId: string) => {
    const [kbRes, agentRes, apprRes] = await Promise.allSettled([
      apiClient.knowledge.overview(orgId),
      apiClient.agents.list(orgId),
      apiClient.approvals.overview(orgId),
    ]);
    if (kbRes.status === 'fulfilled') {
      setCollections(kbRes.value.collections.filter((c) => c.status === 'active'));
    }
    if (agentRes.status === 'fulfilled') {
      setAgents(agentRes.value.agents);
    }
    if (apprRes.status === 'fulfilled') {
      setReviewers(apprRes.value.reviewers);
    }
  }, []);

  const hydrateDraftFromDetail = useCallback((detail: WorkflowDetailResponse) => {
    setDraftName(detail.workflow.name);
    setDraftDescription(detail.workflow.description);
    setDraftCategory(detail.workflow.category);
    setDraftStatus(detail.workflow.status);
    setDraftTriggerType(detail.workflow.triggerType);
    setDraftFailurePolicy(detail.workflow.failurePolicy);
    setDraftDefaultMaxRetries(detail.workflow.defaultMaxRetries);
    setDraftPreventDuplicateActive(detail.workflow.preventDuplicateActiveRuns);
    setDraftDedupWindowSec(detail.workflow.deduplicationWindowSeconds);
    setDraftMaxConcurrent(detail.workflow.maxConcurrentRuns);
    setDraftSteps(structuredClone(detail.activeVersion.steps));
    setDraftEdges(structuredClone(detail.activeVersion.edges));
    setDraftChangeNote('');
    setSelectedStepId(detail.activeVersion.steps[0]?.id ?? null);
    setSelectedEdgeId(null);
    setConnectSourceStepId(null);
    setIsDirty(false);
  }, []);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!activeOrganizationId) {
        setOverview(null);
        setRuns([]);
        setLoadingOverview(false);
        return;
      }
      if (!silent) {
        setLoadingOverview(true);
      }
      setPageError(null);
      try {
        const [wfOverview, runList] = await Promise.all([
          apiClient.workflows.overview(activeOrganizationId),
          apiClient.workflows.listRuns(activeOrganizationId),
        ]);
        setOverview(wfOverview);
        setRuns(runList.runs);
        setSelectedRunId((prev) => {
          if (prev && runList.runs.some((r) => r.id === prev)) return prev;
          return runList.runs[0]?.id ?? null;
        });
      } catch (err) {
        setPageError(
          err instanceof ApiClientError ? err.message : 'Unable to load workflows.'
        );
      } finally {
        if (!silent) {
          setLoadingOverview(false);
        }
      }
    },
    [activeOrganizationId]
  );

  const loadWorkflowDetail = useCallback(
    async (workflowId: string) => {
      if (!activeOrganizationId) return;
      setLoadingDetail(true);
      setPageError(null);
      try {
        const detail = await apiClient.workflows.getDetail(
          activeOrganizationId,
          workflowId
        );
        setWorkflowDetail(detail);
        hydrateDraftFromDetail(detail);
      } catch (err) {
        setPageError(
          err instanceof ApiClientError ? err.message : 'Unable to load workflow studio.'
        );
      } finally {
        setLoadingDetail(false);
      }
    },
    [activeOrganizationId, hydrateDraftFromDetail]
  );

  const loadRunDetail = useCallback(
    async (runId: string, silent = false) => {
      if (!activeOrganizationId) return;
      if (!silent) {
        setLoadingRunDetail(true);
      }
      try {
        const detail = await apiClient.workflows.getRunDetail(activeOrganizationId, runId);
        setRunDetail(detail);
      } catch (err) {
        if (!silent) {
          setPageError(
            err instanceof ApiClientError ? err.message : 'Unable to load execution run.'
          );
        }
      } finally {
        if (!silent) {
          setLoadingRunDetail(false);
        }
      }
    },
    [activeOrganizationId]
  );

  useEffect(() => {
    setSelectedWorkflowId(null);
    setWorkflowDetail(null);
    setSelectedRunId(null);
    setRunDetail(null);
    void loadOverview();
    if (activeOrganizationId) {
      void loadSupportingData(activeOrganizationId);
    }
  }, [activeOrganizationId, loadOverview, loadSupportingData]);

  useEffect(() => {
    if (selectedWorkflowId) {
      void loadWorkflowDetail(selectedWorkflowId);
    }
  }, [selectedWorkflowId, loadWorkflowDetail]);

  useEffect(() => {
    if (mainTab === 'runs' && selectedRunId) {
      void loadRunDetail(selectedRunId);
    }
  }, [mainTab, selectedRunId, loadRunDetail]);

  const activeRunStatus = runDetail?.run.status;

  // Lightweight polling ONLY while inspecting an actively queued/running execution
  useEffect(() => {
    if (
      mainTab !== 'runs' ||
      !selectedRunId ||
      (activeRunStatus !== 'running' && activeRunStatus !== 'queued')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void loadRunDetail(selectedRunId, true);
      void loadOverview(true);
    }, 2200);
    return () => window.clearInterval(timer);
  }, [mainTab, selectedRunId, activeRunStatus, loadRunDetail, loadOverview]);

  // Canvas node pointer drag listeners
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        drag.moved = true;
      }
      const nextX = Math.max(20, Math.min(1800, Math.round(drag.originX + dx)));
      const nextY = Math.max(20, Math.min(900, Math.round(drag.originY + dy)));
      setDraftSteps((prev) =>
        prev.map((step) =>
          step.id === drag.stepId ? { ...step, position: { x: nextX, y: nextY } } : step
        )
      );
    };

    const handlePointerUp = () => {
      const drag = dragStateRef.current;
      if (!drag) return;
      dragStateRef.current = null;
      if (drag.moved) {
        setIsDirty(true);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const filteredWorkflows = useMemo(() => {
    const list = overview?.workflows ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((wf) => {
      if (statusFilter !== 'all' && wf.status !== statusFilter) return false;
      if (!q) return true;
      return (
        wf.name.toLowerCase().includes(q) ||
        wf.description.toLowerCase().includes(q) ||
        wf.category.toLowerCase().includes(q)
      );
    });
  }, [overview?.workflows, searchQuery, statusFilter]);

  const filteredRuns = useMemo(() => {
    if (runStatusFilter === 'all') return runs;
    return runs.filter((r) => r.status === runStatusFilter);
  }, [runs, runStatusFilter]);

  const selectedStep = useMemo(
    () => draftSteps.find((s) => s.id === selectedStepId) ?? null,
    [draftSteps, selectedStepId]
  );

  const selectedEdge = useMemo(
    () => draftEdges.find((e) => e.id === selectedEdgeId) ?? null,
    [draftEdges, selectedEdgeId]
  );

  const canvasBounds = useMemo(() => {
    let maxX = 1120;
    let maxY = 420;
    for (const step of draftSteps) {
      maxX = Math.max(maxX, step.position.x + NODE_WIDTH + 120);
      maxY = Math.max(maxY, step.position.y + NODE_HEIGHT + 120);
    }
    return { width: maxX, height: maxY };
  }, [draftSteps]);

  const agentOptions = useMemo(() => {
    if (agents.length > 0) {
      return agents.map((entry) => ({
        id: entry.definition.id,
        name: entry.definition.name,
        status: entry.config.status,
      }));
    }
    return FALLBACK_AGENT_OPTIONS.map((item) => ({ ...item, status: 'active' as const }));
  }, [agents]);

  const openCreateModal = (templateId = 'compliance-intake-escalation') => {
    const tpl = overview?.templates.find((t) => t.id === templateId);
    setCreateTemplateId(templateId);
    setCreateName(tpl ? tpl.name : 'Custom Business Workflow');
    setCreateDescription(tpl ? tpl.description : '');
    setCreateCategory(tpl ? tpl.category : 'operations');
    setCreateTriggerType(tpl ? tpl.triggerType : 'manual');
    setCreateFailurePolicy(tpl ? tpl.failurePolicy : 'retry_then_fail');
    setCreateInitialStatus('active');
    setCreateError(null);
    setCreateOpen(true);
  };

  const handleSelectCreateTemplate = (tplId: string) => {
    setCreateTemplateId(tplId);
    if (tplId === 'blank') {
      setCreateName('Custom Business Workflow');
      setCreateDescription('');
      setCreateCategory('custom');
      setCreateTriggerType('manual');
      setCreateFailurePolicy('retry_then_fail');
      return;
    }
    const tpl = overview?.templates.find((t) => t.id === tplId);
    if (tpl) {
      setCreateName(tpl.name);
      setCreateDescription(tpl.description);
      setCreateCategory(tpl.category);
      setCreateTriggerType(tpl.triggerType);
      setCreateFailurePolicy(tpl.failurePolicy);
    }
  };

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId) return;
    if (createName.trim().length < 2) {
      setCreateError('Workflow name must be at least 2 characters.');
      return;
    }

    setCreateBusy(true);
    setCreateError(null);
    try {
      const isBlank = createTemplateId === 'blank';
      const starter = isBlank ? createStarterGraph() : undefined;
      const result = await apiClient.workflows.create({
        organizationId: activeOrganizationId,
        templateId: isBlank ? undefined : createTemplateId,
        name: createName.trim(),
        description: createDescription.trim(),
        category: createCategory,
        status: createInitialStatus,
        triggerType: createTriggerType,
        failurePolicy: createFailurePolicy,
        steps: starter?.steps,
        edges: starter?.edges,
      });

      void syncWorkflowDefinitionToFirestore({
        workflow: result.workflow,
        version: result.version,
      });
      setCreateOpen(false);
      setPageNotice(`Created workflow "${result.workflow.name}" (v${result.version.versionNumber}).`);
      await loadOverview(true);
      setSelectedWorkflowId(result.workflow.id);
      setStudioTab('canvas');
    } catch (err) {
      setCreateError(
        err instanceof ApiClientError ? err.message : 'Unable to create workflow.'
      );
    } finally {
      setCreateBusy(false);
    }
  };

  const handleSaveStudio = async () => {
    if (!activeOrganizationId || !workflowDetail) return;
    setSavingStudio(true);
    setPageError(null);
    setPageNotice(null);
    try {
      const updated = await apiClient.workflows.update(workflowDetail.workflow.id, {
        organizationId: activeOrganizationId,
        name: draftName.trim(),
        description: draftDescription.trim(),
        category: draftCategory,
        status: draftStatus,
        triggerType: draftTriggerType,
        failurePolicy: draftFailurePolicy,
        defaultMaxRetries: draftDefaultMaxRetries,
        preventDuplicateActiveRuns: draftPreventDuplicateActive,
        deduplicationWindowSeconds: draftDedupWindowSec,
        maxConcurrentRuns: draftMaxConcurrent,
        changeNote: draftChangeNote.trim() || undefined,
        steps: draftSteps,
        edges: draftEdges,
      });

      void syncWorkflowDefinitionToFirestore({
        workflow: updated.workflow,
        version: updated.activeVersion,
      });
      setPageNotice(
        updated.createdNewVersion
          ? `Saved new workflow version v${updated.activeVersion.versionNumber}.`
          : `Saved workflow settings for "${updated.workflow.name}".`
      );
      await Promise.all([
        loadOverview(true),
        loadWorkflowDetail(workflowDetail.workflow.id),
      ]);
    } catch (err) {
      setPageError(
        err instanceof ApiClientError ? err.message : 'Unable to save workflow changes.'
      );
    } finally {
      setSavingStudio(false);
    }
  };

  const handleToggleWorkflowStatus = async (wf: WorkflowDefinitionRecord) => {
    if (!activeOrganizationId) return;
    const nextStatus: WorkflowStatus = wf.status === 'active' ? 'paused' : 'active';
    setPageError(null);
    try {
      const res = await apiClient.workflows.update(wf.id, {
        organizationId: activeOrganizationId,
        status: nextStatus,
      });
      void syncWorkflowDefinitionToFirestore({
        workflow: res.workflow,
        version: res.activeVersion,
      });
      setPageNotice(
        `${res.workflow.name} is now ${nextStatus === 'active' ? 'active' : 'paused'}.`
      );
      await loadOverview(true);
      if (selectedWorkflowId === wf.id) {
        await loadWorkflowDetail(wf.id);
      }
    } catch (err) {
      setPageError(
        err instanceof ApiClientError ? err.message : 'Unable to update workflow status.'
      );
    }
  };

  const handleDuplicateWorkflow = async (wf: WorkflowDefinitionRecord) => {
    if (!activeOrganizationId) return;
    setPageError(null);
    try {
      const res = await apiClient.workflows.duplicate(activeOrganizationId, wf.id);
      void syncWorkflowDefinitionToFirestore({
        workflow: res.workflow,
        version: res.version,
      });
      setPageNotice(`Duplicated "${wf.name}" as "${res.workflow.name}".`);
      await loadOverview(true);
    } catch (err) {
      setPageError(
        err instanceof ApiClientError ? err.message : 'Unable to duplicate workflow.'
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeOrganizationId || !deleteTarget) return;
    setDeleteBusy(true);
    setPageError(null);
    try {
      await apiClient.workflows.delete(activeOrganizationId, deleteTarget.id);
      void deleteWorkflowInFirestore(activeOrganizationId, deleteTarget.id);
      if (selectedWorkflowId === deleteTarget.id) {
        setSelectedWorkflowId(null);
        setWorkflowDetail(null);
      }
      setPageNotice(`Deleted workflow "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await loadOverview(true);
    } catch (err) {
      setPageError(
        err instanceof ApiClientError ? err.message : 'Unable to delete workflow.'
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (!activeOrganizationId || !workflowDetail) return;
    setRestoringVersionId(versionId);
    setPageError(null);
    try {
      const res = await apiClient.workflows.restoreVersion(
        workflowDetail.workflow.id,
        versionId,
        { organizationId: activeOrganizationId }
      );
      void syncWorkflowDefinitionToFirestore({
        workflow: res.workflow,
        version: res.activeVersion,
      });
      setPageNotice(`Restored snapshot as v${res.activeVersion.versionNumber}.`);
      await Promise.all([
        loadOverview(true),
        loadWorkflowDetail(workflowDetail.workflow.id),
      ]);
    } catch (err) {
      setPageError(
        err instanceof ApiClientError ? err.message : 'Unable to restore version.'
      );
    } finally {
      setRestoringVersionId(null);
    }
  };

  const openTriggerModal = async (wf: WorkflowDefinitionRecord) => {
    setTriggerTarget(wf);
    setTriggerSource(wf.triggerType === 'event' ? 'event' : 'manual');
    setTriggerIdempotencyKey('');
    setTriggerMode('sync');
    setTriggerError(null);

    if (selectedWorkflowId === wf.id && workflowDetail) {
      const trig = draftSteps.find((s) => s.type === 'trigger');
      setTriggerInputJson(trig?.config.sampleInputJson || '{}');
      return;
    }

    if (activeOrganizationId) {
      try {
        const detail = await apiClient.workflows.getDetail(activeOrganizationId, wf.id);
        const trig = detail.activeVersion.steps.find((s) => s.type === 'trigger');
        setTriggerInputJson(trig?.config.sampleInputJson || '{}');
      } catch {
        setTriggerInputJson('{}');
      }
    }
  };

  const handleTriggerRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId || !triggerTarget) return;

    let parsedInput: Record<string, unknown> = {};
    const trimmed = triggerInputJson.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setTriggerError('Trigger input must be a JSON object (e.g. {"topic": "..."}).');
          return;
        }
        parsedInput = parsed as Record<string, unknown>;
      } catch {
        setTriggerError('Trigger input contains invalid JSON.');
        return;
      }
    }

    setTriggerBusy(true);
    setTriggerError(null);
    try {
      const res = await apiClient.workflows.trigger(triggerTarget.id, {
        organizationId: activeOrganizationId,
        triggerSource,
        idempotencyKey: triggerIdempotencyKey.trim() || undefined,
        input: parsedInput,
        executionMode: triggerMode,
      });
      void syncWorkflowRunPackageToFirestore({
        run: res.run,
        stepRuns: res.stepRuns,
        auditLogs: res.auditLogs,
      });
      setTriggerTarget(null);
      setMainTab('runs');
      setSelectedRunId(res.run.id);
      setRunDetail(res);
      setPageNotice(
        `Workflow "${triggerTarget.name}" run ${res.run.status.replace(/_/g, ' ')}.`
      );
      await loadOverview(true);
    } catch (err) {
      setTriggerError(
        err instanceof ApiClientError ? err.message : 'Failed to start workflow run.'
      );
    } finally {
      setTriggerBusy(false);
    }
  };

  const handleRunControl = async (action: 'pause' | 'resume' | 'retry' | 'cancel') => {
    if (!activeOrganizationId || !runDetail) return;
    setRunActionBusy(action);
    setPageError(null);
    setPageNotice(null);
    try {
      let res: WorkflowRunDetailResponse;
      const note = runActionNote.trim() || undefined;
      if (action === 'pause') {
        res = await apiClient.workflows.pauseRun(runDetail.run.id, {
          organizationId: activeOrganizationId,
          note,
        });
      } else if (action === 'resume') {
        res = await apiClient.workflows.resumeRun(runDetail.run.id, {
          organizationId: activeOrganizationId,
          note,
          executionMode: 'sync',
        });
      } else if (action === 'retry') {
        res = await apiClient.workflows.retryRun(runDetail.run.id, {
          organizationId: activeOrganizationId,
          note,
          executionMode: 'sync',
        });
      } else {
        res = await apiClient.workflows.cancelRun(runDetail.run.id, {
          organizationId: activeOrganizationId,
          note,
        });
      }

      void syncWorkflowRunPackageToFirestore({
        run: res.run,
        stepRuns: res.stepRuns,
        auditLogs: res.auditLogs,
      });
      setRunDetail(res);
      setRunActionNote('');
      setPageNotice(`Run updated: ${res.run.status.replace(/_/g, ' ')}.`);
      await loadOverview(true);
    } catch (err) {
      setPageError(
        err instanceof ApiClientError ? err.message : 'Unable to update execution run.'
      );
    } finally {
      setRunActionBusy(null);
    }
  };

  // Graph editing helpers inside Visual Builder
  const handleAddStep = (type: WorkflowStepType) => {
    if (type === 'trigger' && draftSteps.some((s) => s.type === 'trigger')) {
      setPageError('A workflow can only have one Trigger step.');
      return;
    }
    const maxRight = draftSteps.reduce((max, s) => Math.max(max, s.position.x), 40);
    const id = `step_${type.slice(0, 5)}_${Date.now().toString(36).slice(-4)}`;
    const newStep: WorkflowStepDefinition = {
      id,
      type,
      title: STEP_TYPE_META[type].label,
      description: '',
      position: {
        x: Math.min(1650, maxRight + 260),
        y: selectedStep ? selectedStep.position.y : 140,
      },
      config: defaultStepConfig(type),
    };
    setDraftSteps((prev) => [...prev, newStep]);

    // Auto-connect from currently selected step if one is active
    if (selectedStep && selectedStep.id !== id) {
      const edgeId = `edge_${Date.now().toString(36).slice(-5)}`;
      const alreadyHasOutgoing = draftEdges.some((e) => e.sourceStepId === selectedStep.id);
      const newEdge: WorkflowEdgeDefinition = {
        id: edgeId,
        sourceStepId: selectedStep.id,
        targetStepId: id,
        label: alreadyHasOutgoing ? 'Branch' : 'Next',
        isDefault: !alreadyHasOutgoing,
        matchMode: 'all',
        rules: [],
      };
      setDraftEdges((prev) => [...prev, newEdge]);
    }

    setSelectedStepId(id);
    setSelectedEdgeId(null);
    setIsDirty(true);
  };

  const handleStepClick = (step: WorkflowStepDefinition) => {
    if (connectSourceStepId) {
      if (connectSourceStepId === step.id) {
        setConnectSourceStepId(null);
        return;
      }
      const duplicate = draftEdges.some(
        (e) => e.sourceStepId === connectSourceStepId && e.targetStepId === step.id
      );
      if (duplicate) {
        setPageError('A connection already exists between those two steps.');
        setConnectSourceStepId(null);
        return;
      }
      const hasOutgoing = draftEdges.some((e) => e.sourceStepId === connectSourceStepId);
      const newEdge: WorkflowEdgeDefinition = {
        id: `edge_${Date.now().toString(36).slice(-5)}`,
        sourceStepId: connectSourceStepId,
        targetStepId: step.id,
        label: hasOutgoing ? 'Branch' : 'Next',
        isDefault: !hasOutgoing,
        matchMode: 'all',
        rules: [],
      };
      setDraftEdges((prev) => [...prev, newEdge]);
      setConnectSourceStepId(null);
      setSelectedEdgeId(newEdge.id);
      setSelectedStepId(null);
      setIsDirty(true);
      return;
    }

    setSelectedStepId(step.id);
    setSelectedEdgeId(null);
  };

  const updateSelectedStep = (patch: Partial<WorkflowStepDefinition>) => {
    if (!selectedStep) return;
    setDraftSteps((prev) =>
      prev.map((s) => (s.id === selectedStep.id ? { ...s, ...patch } : s))
    );
    setIsDirty(true);
  };

  const updateSelectedStepConfig = (
    patch: Partial<WorkflowStepDefinition['config']>
  ) => {
    if (!selectedStep) return;
    setDraftSteps((prev) =>
      prev.map((s) =>
        s.id === selectedStep.id ? { ...s, config: { ...s.config, ...patch } } : s
      )
    );
    setIsDirty(true);
  };

  const handleDeleteStep = (stepId: string) => {
    const target = draftSteps.find((s) => s.id === stepId);
    if (!target || target.type === 'trigger') return;
    const remaining = draftSteps.filter((s) => s.id !== stepId);
    setDraftSteps(remaining);
    setDraftEdges((prev) =>
      prev.filter((e) => e.sourceStepId !== stepId && e.targetStepId !== stepId)
    );
    setSelectedStepId(remaining[0]?.id ?? null);
    setIsDirty(true);
  };

  const updateEdgeById = (edgeId: string, patch: Partial<WorkflowEdgeDefinition>) => {
    setDraftEdges((prev) =>
      prev.map((edge) => (edge.id === edgeId ? { ...edge, ...patch } : edge))
    );
    setIsDirty(true);
  };

  const handleDeleteEdge = (edgeId: string) => {
    setDraftEdges((prev) => prev.filter((e) => e.id !== edgeId));
    if (selectedEdgeId === edgeId) {
      setSelectedEdgeId(null);
    }
    setIsDirty(true);
  };

  const handleAddConditionRule = (edge: WorkflowEdgeDefinition) => {
    const newRule: WorkflowConditionRule = {
      field: 'steps.step_compliance_agent.requiresHumanApproval',
      operator: 'is_true',
      value: 'true',
    };
    updateEdgeById(edge.id, { rules: [...edge.rules, newRule] });
  };

  if (!activeOrganizationId) {
    return (
      <div>
        <PageHeader
          title="Workflow Engine"
          subtitle="Build, version, and execute governed multi-step business workflows."
        />
        <EmptyState
          icon={<Workflow size={20} />}
          title="No company workspace selected"
          description="Create or switch to a company workspace to build and run business workflows."
          actionLabel="Create Company Workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  const summary = overview?.summary;
  const canAuthor = Boolean(overview?.canAuthorWorkflows);
  const canDelete = Boolean(overview?.canDeleteWorkflows);

  return (
    <div className="sos-wf-root">
      <PageHeader
        title="Workflow Engine"
        subtitle="Design governed multi-step workflows with branching, Knowledge Hub grounding, Specialist Agents, and Human Approval gates."
        actions={
          <div className="sos-wf-header-actions">
            <div className="sos-wf-seg" role="tablist" aria-label="Workflow Engine Views">
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === 'workflows'}
                className={`sos-wf-seg-btn ${mainTab === 'workflows' ? 'on' : ''}`}
                onClick={() => setMainTab('workflows')}
              >
                Workflows ({summary?.totalWorkflows ?? 0})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === 'runs'}
                className={`sos-wf-seg-btn ${mainTab === 'runs' ? 'on' : ''}`}
                onClick={() => setMainTab('runs')}
              >
                Execution History ({summary?.totalRuns ?? runs.length})
              </button>
            </div>
            {canAuthor && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => openCreateModal('compliance-intake-escalation')}
              >
                <Plus size={14} />
                New Workflow
              </Button>
            )}
          </div>
        }
      />

      {pageError && (
        <div className="sos-doc-banner-err" role="alert" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{pageError}</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadOverview()}>
            Retry
          </Button>
        </div>
      )}

      {pageNotice && (
        <div className="sos-doc-banner-ok" style={{ marginBottom: 14 }}>
          <CheckCircle2 size={16} />
          <span style={{ flex: 1 }}>{pageNotice}</span>
          <button
            type="button"
            onClick={() => setPageNotice(null)}
            style={{
              border: 0,
              background: 'transparent',
              color: 'inherit',
              font: 'inherit',
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Dashboard Strip */}
      <div className="sos-wf-kpi-grid">
        <GlassCard>
          <div className="sos-wf-kpi-label">Active Workflows</div>
          <div className="sos-wf-kpi-value sos-tabular">
            {summary?.activeWorkflows ?? 0}
          </div>
          <div className="sos-wf-kpi-meta sos-tabular">
            {summary?.draftWorkflows ?? 0} draft · {summary?.pausedWorkflows ?? 0} paused
          </div>
        </GlassCard>

        <GlassCard>
          <div className="sos-wf-kpi-label">Total Executions</div>
          <div className="sos-wf-kpi-value sos-tabular">{summary?.totalRuns ?? 0}</div>
          <div className="sos-wf-kpi-meta sos-tabular">
            {summary?.runningOrQueuedRuns ?? 0} running or queued
          </div>
        </GlassCard>

        <GlassCard>
          <div className="sos-wf-kpi-label">Awaiting Approval</div>
          <div className="sos-wf-kpi-value sos-tabular">
            {summary?.awaitingApprovalRuns ?? 0}
          </div>
          <div className="sos-wf-kpi-meta">Paused at Human Approval gate</div>
        </GlassCard>

        <GlassCard>
          <div className="sos-wf-kpi-label">Completed / Failed</div>
          <div className="sos-wf-kpi-value sos-tabular">
            {summary?.completedRuns ?? 0} / {summary?.failedRuns ?? 0}
          </div>
          <div className="sos-wf-kpi-meta">External integrations disabled</div>
        </GlassCard>
      </div>

      {loadingOverview ? (
        <div className="stack">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      ) : mainTab === 'workflows' ? (
        selectedWorkflowId ? (
          loadingDetail && workflowDetail?.workflow.id !== selectedWorkflowId ? (
            <GlassCard>
              <SkeletonCard lines={6} />
            </GlassCard>
          ) : workflowDetail ? (
            /* ====================== VISUAL WORKFLOW STUDIO ====================== */
            <GlassCard>
            <div className="sos-wf-studio-bar">
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSelectedWorkflowId(null);
                      setWorkflowDetail(null);
                    }}
                  >
                    All Workflows
                  </Button>
                  <h2 className="sos-h2" style={{ margin: 0 }}>
                    {draftName || workflowDetail.workflow.name}
                  </h2>
                  <StatusTag
                    status={getWorkflowStatusTag(draftStatus).tag}
                    label={getWorkflowStatusTag(draftStatus).label}
                  />
                  {isDirty && <StatusTag status="wa" label="Unsaved Changes" />}
                </div>
                <p className="sub sos-tabular" style={{ margin: '5px 0 0' }}>
                  Version v{workflowDetail.activeVersion.versionNumber} ·{' '}
                  {draftSteps.length} steps · {draftEdges.length} connections ·{' '}
                  {FAILURE_POLICY_LABELS[draftFailurePolicy]}
                </p>
              </div>

              <div className="sos-wf-studio-actions">
                <div className="sos-wf-seg">
                  <button
                    type="button"
                    className={`sos-wf-seg-btn ${studioTab === 'canvas' ? 'on' : ''}`}
                    onClick={() => setStudioTab('canvas')}
                  >
                    Visual Builder
                  </button>
                  <button
                    type="button"
                    className={`sos-wf-seg-btn ${studioTab === 'settings' ? 'on' : ''}`}
                    onClick={() => setStudioTab('settings')}
                  >
                    Settings & Guards
                  </button>
                  <button
                    type="button"
                    className={`sos-wf-seg-btn ${studioTab === 'versions' ? 'on' : ''}`}
                    onClick={() => setStudioTab('versions')}
                  >
                    Versions ({workflowDetail.versions.length})
                  </button>
                </div>

                {canAuthor && (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={savingStudio}
                    onClick={() => void handleSaveStudio()}
                  >
                    <Save size={14} />
                    Save New Version
                  </Button>
                )}

                <Button
                  variant="primary"
                  size="sm"
                  disabled={workflowDetail.workflow.status !== 'active'}
                  onClick={() => void openTriggerModal(workflowDetail.workflow)}
                >
                  <Play size={14} />
                  Run Workflow
                </Button>
              </div>
            </div>

            {studioTab === 'canvas' && (
              <div className="sos-wf-builder-shell">
                {/* Step Palette Toolbar */}
                <div className="sos-wf-palette">
                  <span className="sos-wf-palette-label">Add step:</span>
                  {(
                    [
                      'knowledge_search',
                      'specialist_agent',
                      'orchestrator_task',
                      'condition',
                      'human_approval',
                      'output',
                    ] as WorkflowStepType[]
                  ).map((type) => (
                    <button
                      key={type}
                      type="button"
                      disabled={!canAuthor}
                      className="sos-wf-palette-btn"
                      onClick={() => handleAddStep(type)}
                    >
                      <Plus size={13} />
                      <span>{STEP_TYPE_META[type].shortLabel}</span>
                    </button>
                  ))}

                  {connectSourceStepId && (
                    <div className="sos-wf-connect-banner">
                      <span>Click a target step on the canvas to connect</span>
                      <button
                        type="button"
                        className="sos-wf-link-btn"
                        onClick={() => setConnectSourceStepId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                <div className="sos-wf-studio-split">
                  {/* Left: Interactive Drag & Drop Canvas with SVG Edges */}
                  <div className="sos-wf-canvas-wrap">
                    <div
                      ref={canvasSurfaceRef}
                      className="sos-wf-canvas-surface"
                      style={{
                        width: canvasBounds.width,
                        height: canvasBounds.height,
                      }}
                      onClick={() => {
                        if (connectSourceStepId) setConnectSourceStepId(null);
                      }}
                    >
                      <svg
                        className="sos-wf-svg-layer"
                        width={canvasBounds.width}
                        height={canvasBounds.height}
                      >
                        <defs>
                          <marker
                            id="wf-arrow"
                            viewBox="0 0 10 10"
                            refX="8"
                            refY="5"
                            markerWidth="6"
                            markerHeight="6"
                            orient="auto-start-reverse"
                          >
                            <path d="M 0 1 L 10 5 L 0 9 z" fill="#7047f5" />
                          </marker>
                          <marker
                            id="wf-arrow-muted"
                            viewBox="0 0 10 10"
                            refX="8"
                            refY="5"
                            markerWidth="6"
                            markerHeight="6"
                            orient="auto-start-reverse"
                          >
                            <path d="M 0 1 L 10 5 L 0 9 z" fill="#777a96" />
                          </marker>
                        </defs>

                        {draftEdges.map((edge) => {
                          const src = draftSteps.find((s) => s.id === edge.sourceStepId);
                          const tgt = draftSteps.find((s) => s.id === edge.targetStepId);
                          if (!src || !tgt) return null;

                          const x1 = src.position.x + NODE_WIDTH;
                          const y1 = src.position.y + NODE_HEIGHT / 2;
                          const x2 = tgt.position.x;
                          const y2 = tgt.position.y + NODE_HEIGHT / 2;
                          const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
                          const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                          const isSelected = selectedEdgeId === edge.id;
                          const midX = (x1 + x2) / 2;
                          const midY = (y1 + y2) / 2;
                          const labelText =
                            edge.rules.length > 0
                              ? `${edge.label || 'Branch'} (${edge.rules.length})`
                              : edge.label || (edge.isDefault ? 'Default' : 'Next');

                          return (
                            <g
                              key={edge.id}
                              style={{ cursor: 'pointer' }}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setSelectedEdgeId(edge.id);
                                setSelectedStepId(null);
                              }}
                            >
                              <path
                                d={path}
                                fill="none"
                                stroke="transparent"
                                strokeWidth={14}
                              />
                              <path
                                d={path}
                                fill="none"
                                stroke={
                                  isSelected
                                    ? '#7047f5'
                                    : edge.rules.length > 0
                                      ? '#d97706'
                                      : 'rgba(119, 122, 150, 0.55)'
                                }
                                strokeWidth={isSelected ? 2.6 : 1.9}
                                strokeDasharray={edge.isDefault ? undefined : '5 4'}
                                markerEnd={
                                  isSelected ? 'url(#wf-arrow)' : 'url(#wf-arrow-muted)'
                                }
                              />
                              <foreignObject
                                x={midX - 66}
                                y={midY - 13}
                                width={132}
                                height={26}
                              >
                                <div
                                  className={`sos-wf-edge-pill ${isSelected ? 'on' : ''}`}
                                  title={labelText}
                                >
                                  {labelText}
                                </div>
                              </foreignObject>
                            </g>
                          );
                        })}
                      </svg>

                      {draftSteps.map((step) => {
                        const meta = STEP_TYPE_META[step.type];
                        const isSelected = selectedStepId === step.id;
                        const isConnectSource = connectSourceStepId === step.id;
                        return (
                          <div
                            key={step.id}
                            className={`sos-wf-node ${isSelected ? 'on' : ''} ${isConnectSource ? 'connecting' : ''}`}
                            style={{
                              left: step.position.x,
                              top: step.position.y,
                              width: NODE_WIDTH,
                              minHeight: NODE_HEIGHT,
                            }}
                            onPointerDown={(ev) => {
                              if (connectSourceStepId || !canAuthor) return;
                              if ((ev.target as HTMLElement).closest('button')) return;
                              dragStateRef.current = {
                                stepId: step.id,
                                startClientX: ev.clientX,
                                startClientY: ev.clientY,
                                originX: step.position.x,
                                originY: step.position.y,
                                moved: false,
                              };
                            }}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              handleStepClick(step);
                            }}
                          >
                            <div className="sos-wf-node-head">
                              <span
                                className="sos-wf-node-icon"
                                style={{
                                  color: meta.accent,
                                  background: meta.tint,
                                }}
                              >
                                {renderStepIcon(step.type)}
                              </span>
                              <span className="sos-wf-node-type">{meta.shortLabel}</span>
                              {canAuthor && (
                                <button
                                  type="button"
                                  className="sos-wf-node-connect"
                                  title="Connect to another step"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setConnectSourceStepId(step.id);
                                  }}
                                >
                                  <Link2 size={12} />
                                </button>
                              )}
                            </div>
                            <div className="sos-wf-node-title">{step.title}</div>
                            <div className="sos-wf-node-sub">
                              {step.type === 'specialist_agent'
                                ? agentOptions.find((a) => a.id === step.config.agentId)?.name ||
                                  step.config.agentId ||
                                  'Assign agent'
                                : step.type === 'human_approval'
                                  ? `${step.config.riskLevel || 'medium'} risk · approval gate`
                                  : step.description || step.id}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right: Step or Edge Inspector */}
                  <div className="sos-wf-inspector">
                    {selectedStep ? (
                      <div className="stack">
                        <div className="sos-wf-insp-head">
                          <div>
                            <div className="sos-doc-section-kicker">
                              {STEP_TYPE_META[selectedStep.type].label}
                            </div>
                            <h3 className="sos-h2" style={{ margin: '2px 0 0' }}>
                              {selectedStep.title}
                            </h3>
                          </div>
                          {canAuthor && selectedStep.type !== 'trigger' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleDeleteStep(selectedStep.id)}
                            >
                              <Trash2 size={13} />
                              Remove
                            </Button>
                          )}
                        </div>

                        <label className="sos-field-label">
                          <span>Step Title</span>
                          <Input
                            value={selectedStep.title}
                            disabled={!canAuthor}
                            onChange={(e) => updateSelectedStep({ title: e.target.value })}
                          />
                        </label>

                        <label className="sos-field-label">
                          <span>Description</span>
                          <Input
                            value={selectedStep.description}
                            disabled={!canAuthor}
                            onChange={(e) =>
                              updateSelectedStep({ description: e.target.value })
                            }
                            placeholder="What this step accomplishes"
                          />
                        </label>

                        {selectedStep.type === 'trigger' && (
                          <>
                            <label className="sos-field-label">
                              <span>Event / Trigger Name</span>
                              <Input
                                value={selectedStep.config.triggerEventName || ''}
                                disabled={!canAuthor}
                                onChange={(e) =>
                                  updateSelectedStepConfig({
                                    triggerEventName: e.target.value,
                                  })
                                }
                              />
                            </label>
                            <label className="sos-field-label">
                              <span>Sample Input JSON</span>
                              <textarea
                                className="sos-textarea sos-tabular"
                                rows={5}
                                disabled={!canAuthor}
                                value={selectedStep.config.sampleInputJson || ''}
                                onChange={(e) =>
                                  updateSelectedStepConfig({
                                    sampleInputJson: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </>
                        )}

                        {selectedStep.type === 'knowledge_search' && (
                          <>
                            <label className="sos-field-label">
                              <span>Query Template</span>
                              <Input
                                value={selectedStep.config.queryTemplate || ''}
                                disabled={!canAuthor}
                                onChange={(e) =>
                                  updateSelectedStepConfig({ queryTemplate: e.target.value })
                                }
                                placeholder="e.g. {{input.topic}} compliance policy"
                              />
                            </label>
                            <label className="sos-field-label">
                              <span>Collection Scope</span>
                              <select
                                className="sos-select"
                                disabled={!canAuthor}
                                value={selectedStep.config.collectionId || ''}
                                onChange={(e) =>
                                  updateSelectedStepConfig({ collectionId: e.target.value })
                                }
                              >
                                <option value="">All active collections</option>
                                {collections.map((col) => (
                                  <option key={col.id} value={col.id}>
                                    {col.name} ({col.sourceCount} sources)
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="sos-field-label">
                              <span>Max Citations (1–15)</span>
                              <Input
                                type="number"
                                min={1}
                                max={15}
                                disabled={!canAuthor}
                                value={selectedStep.config.resultLimit ?? 5}
                                onChange={(e) =>
                                  updateSelectedStepConfig({
                                    resultLimit: Math.max(
                                      1,
                                      Math.min(15, Number(e.target.value) || 5)
                                    ),
                                  })
                                }
                              />
                            </label>
                          </>
                        )}

                        {selectedStep.type === 'specialist_agent' && (
                          <>
                            <label className="sos-field-label">
                              <span>Assigned Specialist Agent</span>
                              <select
                                className="sos-select"
                                disabled={!canAuthor}
                                value={selectedStep.config.agentId || 'business-operations'}
                                onChange={(e) =>
                                  updateSelectedStepConfig({
                                    agentId: e.target.value as SpecialistAgentId,
                                  })
                                }
                              >
                                {agentOptions.map((agent) => (
                                  <option key={agent.id} value={agent.id}>
                                    {agent.name}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="sos-field-label">
                              <span>Prompt Instructions Template</span>
                              <textarea
                                className="sos-textarea"
                                rows={4}
                                disabled={!canAuthor}
                                value={selectedStep.config.promptTemplate || ''}
                                onChange={(e) =>
                                  updateSelectedStepConfig({ promptTemplate: e.target.value })
                                }
                                placeholder="Use {{input.*}} or {{steps.step_id.outputSummary}}"
                              />
                            </label>

                            <div>
                              <div
                                style={{
                                  fontSize: 12,
                                  fontWeight: 700,
                                  color: 'var(--t)',
                                  marginBottom: 6,
                                }}
                              >
                                Governed Internal Tools (External Integrations Disabled)
                              </div>
                              <div className="sos-wf-tool-checks">
                                {WORKFLOW_ALLOWED_TOOL_OPTIONS.map((tool) => {
                                  const selectedTools =
                                    selectedStep.config.requestedTools ?? [];
                                  const checked = selectedTools.includes(tool.id);
                                  return (
                                    <label key={tool.id} className="sos-wf-check-row">
                                      <input
                                        type="checkbox"
                                        disabled={!canAuthor}
                                        checked={checked}
                                        onChange={(e) => {
                                          const next = e.target.checked
                                            ? [...selectedTools, tool.id]
                                            : selectedTools.filter((id) => id !== tool.id);
                                          updateSelectedStepConfig({
                                            requestedTools: next,
                                          });
                                        }}
                                      />
                                      <div>
                                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                                          {tool.label}
                                        </div>
                                        <small style={{ color: 'var(--t2)' }}>
                                          {tool.detail}
                                        </small>
                                      </div>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          </>
                        )}

                        {selectedStep.type === 'orchestrator_task' && (
                          <label className="sos-field-label">
                            <span>Orchestrator Task Prompt Template</span>
                            <textarea
                              className="sos-textarea"
                              rows={4}
                              disabled={!canAuthor}
                              value={selectedStep.config.orchestratorPromptTemplate || ''}
                              onChange={(e) =>
                                updateSelectedStepConfig({
                                  orchestratorPromptTemplate: e.target.value,
                                })
                              }
                            />
                          </label>
                        )}

                        {selectedStep.type === 'condition' && (
                          <label className="sos-field-label">
                            <span>Routing Rule Notes</span>
                            <textarea
                              className="sos-textarea"
                              rows={3}
                              disabled={!canAuthor}
                              value={selectedStep.config.conditionDescription || ''}
                              onChange={(e) =>
                                updateSelectedStepConfig({
                                  conditionDescription: e.target.value,
                                })
                              }
                              placeholder="Describe how outgoing branches should route."
                            />
                          </label>
                        )}

                        {selectedStep.type === 'human_approval' && (
                          <>
                            <div className="sos-doc-banner-warn" style={{ marginTop: 0 }}>
                              <ShieldAlert size={15} />
                              <span>
                                Mandatory checkpoint: runs pause here until an authorized
                                reviewer approves or rejects in the Approval Center.
                              </span>
                            </div>
                            <label className="sos-field-label">
                              <span>Approval Request Title</span>
                              <Input
                                value={selectedStep.config.approvalTitle || ''}
                                disabled={!canAuthor}
                                onChange={(e) =>
                                  updateSelectedStepConfig({ approvalTitle: e.target.value })
                                }
                              />
                            </label>
                            <label className="sos-field-label">
                              <span>Approval Action Summary</span>
                              <textarea
                                className="sos-textarea"
                                rows={3}
                                disabled={!canAuthor}
                                value={selectedStep.config.approvalSummary || ''}
                                onChange={(e) =>
                                  updateSelectedStepConfig({
                                    approvalSummary: e.target.value,
                                  })
                                }
                              />
                            </label>
                            <div className="sos-wf-two-col">
                              <label className="sos-field-label">
                                <span>Risk Level</span>
                                <select
                                  className="sos-select"
                                  disabled={!canAuthor}
                                  value={selectedStep.config.riskLevel || 'medium'}
                                  onChange={(e) =>
                                    updateSelectedStepConfig({
                                      riskLevel: e.target.value as ApprovalRiskLevel,
                                    })
                                  }
                                >
                                  <option value="low">Low</option>
                                  <option value="medium">Medium</option>
                                  <option value="high">High</option>
                                  <option value="critical">Critical</option>
                                </select>
                              </label>
                              <label className="sos-field-label">
                                <span>Reviewer Role</span>
                                <select
                                  className="sos-select"
                                  disabled={!canAuthor}
                                  value={
                                    selectedStep.config.requiredReviewerRole ||
                                    'specialist_or_admin'
                                  }
                                  onChange={(e) =>
                                    updateSelectedStepConfig({
                                      requiredReviewerRole: e.target
                                        .value as ApprovalReviewerRoleRequirement,
                                    })
                                  }
                                >
                                  <option value="specialist_or_admin">
                                    Specialist or Admin
                                  </option>
                                  <option value="admin">Admin Only</option>
                                </select>
                              </label>
                            </div>
                            {reviewers.length > 0 && (
                              <label className="sos-field-label">
                                <span>Assign Default Reviewer (Optional)</span>
                                <select
                                  className="sos-select"
                                  disabled={!canAuthor}
                                  value={selectedStep.config.assignedReviewerId || ''}
                                  onChange={(e) =>
                                    updateSelectedStepConfig({
                                      assignedReviewerId: e.target.value,
                                    })
                                  }
                                >
                                  <option value="">Unassigned (Reviewer Queue)</option>
                                  {reviewers.map((rev) => (
                                    <option key={rev.userId} value={rev.userId}>
                                      {rev.displayLabel} ({rev.role})
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                          </>
                        )}

                        {selectedStep.type === 'output' && (
                          <label className="sos-field-label">
                            <span>Output Summary Template</span>
                            <textarea
                              className="sos-textarea"
                              rows={4}
                              disabled={!canAuthor}
                              value={selectedStep.config.outputTemplate || ''}
                              onChange={(e) =>
                                updateSelectedStepConfig({ outputTemplate: e.target.value })
                              }
                            />
                          </label>
                        )}

                        {selectedStep.type !== 'trigger' && (
                          <label className="sos-field-label">
                            <span>Max Retries Override (0–5)</span>
                            <Input
                              type="number"
                              min={0}
                              max={5}
                              disabled={!canAuthor}
                              value={selectedStep.config.maxRetries ?? ''}
                              placeholder={`Default (${draftDefaultMaxRetries})`}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                updateSelectedStepConfig({
                                  maxRetries:
                                    raw === ''
                                      ? undefined
                                      : Math.max(0, Math.min(5, Number(raw) || 0)),
                                });
                              }}
                            />
                          </label>
                        )}

                        {/* Outgoing Connections from Selected Step */}
                        <div className="sos-wf-insp-section">
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              marginBottom: 8,
                            }}
                          >
                            <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                              Outgoing Branches
                            </span>
                            {canAuthor && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setConnectSourceStepId(selectedStep.id)}
                              >
                                <Link2 size={12} />
                                Connect Step
                              </Button>
                            )}
                          </div>

                          {draftEdges.filter((e) => e.sourceStepId === selectedStep.id)
                            .length === 0 ? (
                            <p className="sub" style={{ margin: 0, fontSize: 12 }}>
                              No outgoing branches yet. Click Connect Step and choose a target.
                            </p>
                          ) : (
                            <div className="stack" style={{ gap: 6 }}>
                              {draftEdges
                                .filter((e) => e.sourceStepId === selectedStep.id)
                                .map((edge) => {
                                  const tgt = draftSteps.find(
                                    (s) => s.id === edge.targetStepId
                                  );
                                  return (
                                    <button
                                      key={edge.id}
                                      type="button"
                                      className="sos-wf-branch-item"
                                      onClick={() => {
                                        setSelectedEdgeId(edge.id);
                                        setSelectedStepId(null);
                                      }}
                                    >
                                      <div style={{ minWidth: 0 }}>
                                        <div style={{ fontWeight: 700, fontSize: 12.5 }}>
                                          {edge.label || 'Next'} <ArrowRight size={11} />{' '}
                                          {tgt?.title || edge.targetStepId}
                                        </div>
                                        <small style={{ color: 'var(--t2)' }}>
                                          {edge.rules.length > 0
                                            ? `${edge.rules.length} condition rule(s) · ${edge.matchMode}`
                                            : edge.isDefault
                                              ? 'Default fallback branch'
                                              : 'Always / unconditional'}
                                        </small>
                                      </div>
                                    </button>
                                  );
                                })}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : selectedEdge ? (
                      <div className="stack">
                        <div className="sos-wf-insp-head">
                          <div>
                            <div className="sos-doc-section-kicker">Connection & Branch</div>
                            <h3 className="sos-h2" style={{ margin: '2px 0 0' }}>
                              {selectedEdge.label || 'Workflow Branch'}
                            </h3>
                          </div>
                          {canAuthor && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleDeleteEdge(selectedEdge.id)}
                            >
                              <Trash2 size={13} />
                              Remove
                            </Button>
                          )}
                        </div>

                        <p className="sub" style={{ margin: 0, fontSize: 12.5 }}>
                          From{' '}
                          <strong>
                            {draftSteps.find((s) => s.id === selectedEdge.sourceStepId)
                              ?.title || selectedEdge.sourceStepId}
                          </strong>{' '}
                          to{' '}
                          <strong>
                            {draftSteps.find((s) => s.id === selectedEdge.targetStepId)
                              ?.title || selectedEdge.targetStepId}
                          </strong>
                        </p>

                        <label className="sos-field-label">
                          <span>Branch Label</span>
                          <Input
                            value={selectedEdge.label}
                            disabled={!canAuthor}
                            onChange={(e) =>
                              updateEdgeById(selectedEdge.id, { label: e.target.value })
                            }
                          />
                        </label>

                        <label className="sos-wf-check-row">
                          <input
                            type="checkbox"
                            disabled={!canAuthor}
                            checked={selectedEdge.isDefault}
                            onChange={(e) =>
                              updateEdgeById(selectedEdge.id, {
                                isDefault: e.target.checked,
                              })
                            }
                          />
                          <div>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                              Default fallback branch
                            </div>
                            <small style={{ color: 'var(--t2)' }}>
                              Followed when no conditional rule matches.
                            </small>
                          </div>
                        </label>

                        <label className="sos-field-label">
                          <span>Rule Evaluation Mode</span>
                          <select
                            className="sos-select"
                            disabled={!canAuthor}
                            value={selectedEdge.matchMode}
                            onChange={(e) =>
                              updateEdgeById(selectedEdge.id, {
                                matchMode: e.target.value as 'all' | 'any',
                              })
                            }
                          >
                            <option value="all">Match ALL rules (AND)</option>
                            <option value="any">Match ANY rule (OR)</option>
                          </select>
                        </label>

                        <div className="sos-wf-insp-section">
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              marginBottom: 8,
                            }}
                          >
                            <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                              Condition Rules ({selectedEdge.rules.length})
                            </span>
                            {canAuthor && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleAddConditionRule(selectedEdge)}
                              >
                                <Plus size={12} />
                                Add Rule
                              </Button>
                            )}
                          </div>

                          {selectedEdge.rules.length === 0 ? (
                            <p className="sub" style={{ margin: 0, fontSize: 12 }}>
                              No rules configured. Add rules to route dynamically based on
                              context or step outputs.
                            </p>
                          ) : (
                            <div className="stack" style={{ gap: 8 }}>
                              {selectedEdge.rules.map((rule, idx) => (
                                <div key={idx} className="sos-wf-rule-card">
                                  <Input
                                    value={rule.field}
                                    disabled={!canAuthor}
                                    placeholder="e.g. input.contractValueUsd"
                                    onChange={(e) => {
                                      const next = selectedEdge.rules.map((r, rIdx) =>
                                        rIdx === idx ? { ...r, field: e.target.value } : r
                                      );
                                      updateEdgeById(selectedEdge.id, { rules: next });
                                    }}
                                  />
                                  <div className="sos-wf-two-col">
                                    <select
                                      className="sos-select"
                                      disabled={!canAuthor}
                                      value={rule.operator}
                                      onChange={(e) => {
                                        const next = selectedEdge.rules.map((r, rIdx) =>
                                          rIdx === idx
                                            ? {
                                                ...r,
                                                operator: e.target
                                                  .value as WorkflowConditionOperator,
                                              }
                                            : r
                                        );
                                        updateEdgeById(selectedEdge.id, { rules: next });
                                      }}
                                    >
                                      {Object.entries(OPERATOR_LABELS).map(
                                        ([op, label]) => (
                                          <option key={op} value={op}>
                                            {label}
                                          </option>
                                        )
                                      )}
                                    </select>
                                    <Input
                                      value={rule.value}
                                      disabled={!canAuthor}
                                      placeholder="Value"
                                      onChange={(e) => {
                                        const next = selectedEdge.rules.map((r, rIdx) =>
                                          rIdx === idx ? { ...r, value: e.target.value } : r
                                        );
                                        updateEdgeById(selectedEdge.id, { rules: next });
                                      }}
                                    />
                                  </div>
                                  {canAuthor && (
                                    <button
                                      type="button"
                                      className="sos-wf-link-btn"
                                      onClick={() => {
                                        const next = selectedEdge.rules.filter(
                                          (_, rIdx) => rIdx !== idx
                                        );
                                        updateEdgeById(selectedEdge.id, { rules: next });
                                      }}
                                    >
                                      Remove rule
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div style={{ padding: '20px 8px' }}>
                        <p className="sub" style={{ margin: 0 }}>
                          Select any step node or branch arrow on the canvas to inspect and
                          configure its behavior, agent assignment, or routing rules. Drag
                          nodes to reposition them.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {studioTab === 'settings' && (
              <div className="sos-wf-settings-grid">
                <div className="stack">
                  <label className="sos-field-label">
                    <span>Workflow Name</span>
                    <Input
                      value={draftName}
                      disabled={!canAuthor}
                      onChange={(e) => {
                        setDraftName(e.target.value);
                        setIsDirty(true);
                      }}
                    />
                  </label>
                  <label className="sos-field-label">
                    <span>Description</span>
                    <textarea
                      className="sos-textarea"
                      rows={3}
                      disabled={!canAuthor}
                      value={draftDescription}
                      onChange={(e) => {
                        setDraftDescription(e.target.value);
                        setIsDirty(true);
                      }}
                    />
                  </label>
                  <div className="sos-wf-two-col">
                    <label className="sos-field-label">
                      <span>Category</span>
                      <select
                        className="sos-select"
                        disabled={!canAuthor}
                        value={draftCategory}
                        onChange={(e) => {
                          setDraftCategory(e.target.value as WorkflowCategory);
                          setIsDirty(true);
                        }}
                      >
                        {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sos-field-label">
                      <span>Workflow Status</span>
                      <select
                        className="sos-select"
                        disabled={!canAuthor}
                        value={draftStatus}
                        onChange={(e) => {
                          setDraftStatus(e.target.value as WorkflowStatus);
                          setIsDirty(true);
                        }}
                      >
                        <option value="draft">Draft</option>
                        <option value="active">Active</option>
                        <option value="paused">Paused</option>
                        <option value="archived">Archived</option>
                      </select>
                    </label>
                  </div>
                  <label className="sos-field-label">
                    <span>Version Change Note (for next save)</span>
                    <Input
                      value={draftChangeNote}
                      disabled={!canAuthor}
                      onChange={(e) => setDraftChangeNote(e.target.value)}
                      placeholder="Describe what changed in this workflow revision"
                    />
                  </label>
                </div>

                <div className="stack">
                  <div className="sos-wf-two-col">
                    <label className="sos-field-label">
                      <span>Trigger Mode</span>
                      <select
                        className="sos-select"
                        disabled={!canAuthor}
                        value={draftTriggerType}
                        onChange={(e) => {
                          setDraftTriggerType(e.target.value as WorkflowTriggerType);
                          setIsDirty(true);
                        }}
                      >
                        {Object.entries(TRIGGER_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sos-field-label">
                      <span>Failure Policy</span>
                      <select
                        className="sos-select"
                        disabled={!canAuthor}
                        value={draftFailurePolicy}
                        onChange={(e) => {
                          setDraftFailurePolicy(e.target.value as WorkflowFailurePolicy);
                          setIsDirty(true);
                        }}
                      >
                        {Object.entries(FAILURE_POLICY_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="sos-wf-two-col">
                    <label className="sos-field-label">
                      <span>Default Max Retries (0–5)</span>
                      <Input
                        type="number"
                        min={0}
                        max={5}
                        disabled={!canAuthor}
                        value={draftDefaultMaxRetries}
                        onChange={(e) => {
                          setDraftDefaultMaxRetries(
                            Math.max(0, Math.min(5, Number(e.target.value) || 0))
                          );
                          setIsDirty(true);
                        }}
                      />
                    </label>
                    <label className="sos-field-label">
                      <span>Max Concurrent Runs (1–25)</span>
                      <Input
                        type="number"
                        min={1}
                        max={25}
                        disabled={!canAuthor}
                        value={draftMaxConcurrent}
                        onChange={(e) => {
                          setDraftMaxConcurrent(
                            Math.max(1, Math.min(25, Number(e.target.value) || 1))
                          );
                          setIsDirty(true);
                        }}
                      />
                    </label>
                  </div>

                  <label className="sos-field-label">
                    <span>Deduplication Window (seconds)</span>
                    <Input
                      type="number"
                      min={0}
                      max={86400}
                      disabled={!canAuthor}
                      value={draftDedupWindowSec}
                      onChange={(e) => {
                        setDraftDedupWindowSec(
                          Math.max(0, Math.min(86400, Number(e.target.value) || 0))
                        );
                        setIsDirty(true);
                      }}
                    />
                  </label>

                  <label className="sos-wf-check-row">
                    <input
                      type="checkbox"
                      disabled={!canAuthor}
                      checked={draftPreventDuplicateActive}
                      onChange={(e) => {
                        setDraftPreventDuplicateActive(e.target.checked);
                        setIsDirty(true);
                      }}
                    />
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        Prevent duplicate active runs
                      </div>
                      <small style={{ color: 'var(--t2)' }}>
                        Rejects matching idempotency keys or identical active runs in flight.
                      </small>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {studioTab === 'versions' && (
              <div className="stack" style={{ marginTop: 14 }}>
                {workflowDetail.versions.map((ver) => {
                  const isActive = ver.id === workflowDetail.workflow.activeVersionId;
                  return (
                    <div key={ver.id} className="sos-wf-version-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong className="sos-tabular">Version v{ver.versionNumber}</strong>
                          {isActive && <StatusTag status="ok" label="Active Version" />}
                        </div>
                        <div className="sos-wf-meta-line sos-tabular">
                          <span>{ver.changeNote || 'Workflow revision'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{ver.stepCount} steps</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDateTime(ver.createdAt)}</span>
                        </div>
                        <small style={{ color: 'var(--t2)' }}>{ver.stepsSummary}</small>
                      </div>
                      {!isActive && canAuthor && (
                        <Button
                          variant="outline"
                          size="sm"
                          loading={restoringVersionId === ver.id}
                          onClick={() => void handleRestoreVersion(ver.id)}
                        >
                          <History size={13} />
                          Restore as New Version
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
          ) : (
            <EmptyState
              icon={<Workflow size={20} />}
              title="Unable to load workflow studio"
              description="Return to the workflow library and try opening this workflow again."
              actionLabel="All Workflows"
              onAction={() => {
                setSelectedWorkflowId(null);
                setWorkflowDetail(null);
              }}
            />
          )
        ) : (
          /* ====================== WORKFLOWS LIBRARY ====================== */
          <GlassCard>
            <div className="sos-wf-toolbar">
              <div className="sos-wf-search-wrap">
                <Search size={15} className="sos-wf-search-icon" />
                <input
                  type="search"
                  className="sos-wf-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search workflows by name, category, or purpose..."
                />
              </div>
              <div className="sos-wf-seg">
                {(['all', 'active', 'draft', 'paused', 'archived'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`sos-wf-seg-btn ${statusFilter === st ? 'on' : ''}`}
                    onClick={() => setStatusFilter(st)}
                  >
                    {st === 'all' ? 'All' : st[0].toUpperCase() + st.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            {filteredWorkflows.length === 0 ? (
              <EmptyState
                icon={<Workflow size={20} />}
                title={
                  (overview?.workflows.length ?? 0) === 0
                    ? 'No workflows created yet'
                    : 'No matching workflows'
                }
                description={
                  (overview?.workflows.length ?? 0) === 0
                    ? 'Start from a governed template or create a custom multi-step workflow.'
                    : 'Adjust your search query or status filter to view workflows.'
                }
                actionLabel={canAuthor ? 'Create First Workflow' : undefined}
                onAction={
                  canAuthor
                    ? () => openCreateModal('compliance-intake-escalation')
                    : undefined
                }
              />
            ) : (
              <div className="sos-wf-list">
                {filteredWorkflows.map((wf) => {
                  const statusBadge = getWorkflowStatusTag(wf.status);
                  return (
                    <div key={wf.id} className="sos-wf-row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="sos-wf-row-title-line">
                          <button
                            type="button"
                            className="sos-wf-row-title-btn"
                            onClick={() => {
                              setSelectedWorkflowId(wf.id);
                              setStudioTab('canvas');
                            }}
                          >
                            {wf.name}
                          </button>
                          <StatusTag status={statusBadge.tag} label={statusBadge.label} />
                        </div>
                        {wf.description && (
                          <p className="sos-wf-row-desc">{wf.description}</p>
                        )}
                        <div className="sos-wf-meta-line sos-tabular">
                          <span>{CATEGORY_LABELS[wf.category]}</span>
                          <span aria-hidden="true">·</span>
                          <span>v{wf.activeVersionNumber}</span>
                          <span aria-hidden="true">·</span>
                          <span>{wf.stepCount} steps</span>
                          <span aria-hidden="true">·</span>
                          <span>{TRIGGER_LABELS[wf.triggerType]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{FAILURE_POLICY_LABELS[wf.failurePolicy]}</span>
                          <span aria-hidden="true">·</span>
                          <span>Max {wf.maxConcurrentRuns} concurrent</span>
                          <span aria-hidden="true">·</span>
                          <span>Updated {formatDateTime(wf.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="sos-wf-row-actions">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelectedWorkflowId(wf.id);
                            setStudioTab('canvas');
                          }}
                        >
                          <Settings2 size={13} />
                          Builder
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={wf.status !== 'active'}
                          onClick={() => void openTriggerModal(wf)}
                        >
                          <Play size={13} />
                          Run
                        </Button>
                        {canAuthor && wf.status !== 'archived' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleToggleWorkflowStatus(wf)}
                          >
                            {wf.status === 'active' ? 'Pause' : 'Activate'}
                          </Button>
                        )}
                        {canAuthor && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleDuplicateWorkflow(wf)}
                          >
                            <Copy size={13} />
                            Duplicate
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setDeleteTarget(wf)}
                          >
                            <Trash2 size={13} />
                            Delete
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
        )
      ) : (
        /* ====================== EXECUTION QUEUE & HISTORY ====================== */
        <div className="sos-doc-layout">
          <GlassCard className="sos-doc-library">
            <div className="ch" style={{ marginBottom: 10 }}>
              <h2 className="sos-h2">Executions</h2>
              <Button variant="outline" size="sm" onClick={() => void loadOverview()}>
                <RefreshCw size={13} />
                Refresh
              </Button>
            </div>

            <select
              className="sos-select"
              style={{ marginBottom: 10 }}
              value={runStatusFilter}
              onChange={(e) =>
                setRunStatusFilter(e.target.value as WorkflowRunStatus | 'all')
              }
            >
              <option value="all">All statuses</option>
              <option value="awaiting_approval">Awaiting approval</option>
              <option value="running">Running</option>
              <option value="queued">Queued</option>
              <option value="paused">Paused</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </select>

            {filteredRuns.length === 0 ? (
              <p className="sub" style={{ margin: 0 }}>
                No workflow executions match the current filter.
              </p>
            ) : (
              <div className="sos-doc-list">
                {filteredRuns.map((run) => {
                  const badge = getRunStatusTag(run.status);
                  const active = selectedRunId === run.id;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      className={`sos-doc-list-item ${active ? 'on' : ''}`}
                      onClick={() => setSelectedRunId(run.id)}
                    >
                      <div className="sos-doc-item-top">
                        <span className="sos-doc-item-title">{run.workflowName}</span>
                        <StatusTag status={badge.tag} label={badge.label} />
                      </div>
                      <div className="sos-doc-item-meta sos-tabular">
                        v{run.versionNumber} · {run.completedStepCount} steps ·{' '}
                        {formatDateTime(run.createdAt)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </GlassCard>

          <GlassCard>
            {!selectedRunId ? (
              <EmptyState
                icon={<Activity size={20} />}
                title="Select an execution run"
                description="Choose a workflow run from the left queue to inspect step traces, approval gates, and audit logs."
              />
            ) : loadingRunDetail || !runDetail ? (
              <SkeletonCard lines={6} />
            ) : (
              <div className="stack">
                <div className="sos-doc-detail-head">
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <h2 className="sos-h2" style={{ margin: 0 }}>
                        {runDetail.run.workflowName}
                      </h2>
                      <StatusTag
                        status={getRunStatusTag(runDetail.run.status).tag}
                        label={getRunStatusTag(runDetail.run.status).label}
                      />
                    </div>
                    <div className="sos-wf-meta-line sos-tabular" style={{ marginTop: 6 }}>
                      <span>Run {runDetail.run.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>Version v{runDetail.run.versionNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>Trigger: {runDetail.run.triggerSource}</span>
                      <span aria-hidden="true">·</span>
                      <span>Retries: {runDetail.run.retryCount}</span>
                      {runDetail.run.idempotencyKey && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Key: {runDetail.run.idempotencyKey}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="sos-doc-actions-bar">
                    {(runDetail.run.status === 'running' ||
                      runDetail.run.status === 'queued') && (
                      <Button
                        variant="outline"
                        size="sm"
                        loading={runActionBusy === 'pause'}
                        onClick={() => void handleRunControl('pause')}
                      >
                        <Pause size={13} />
                        Pause
                      </Button>
                    )}

                    {runDetail.run.status === 'paused' && (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={runActionBusy === 'resume'}
                        onClick={() => void handleRunControl('resume')}
                      >
                        <Play size={13} />
                        Resume
                      </Button>
                    )}

                    {runDetail.run.status === 'failed' && (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={runActionBusy === 'retry'}
                        onClick={() => void handleRunControl('retry')}
                      >
                        <RotateCcw size={13} />
                        Retry Step
                      </Button>
                    )}

                    {(runDetail.run.status === 'queued' ||
                      runDetail.run.status === 'running' ||
                      runDetail.run.status === 'paused' ||
                      runDetail.run.status === 'awaiting_approval') && (
                      <Button
                        variant="outline"
                        size="sm"
                        loading={runActionBusy === 'cancel'}
                        onClick={() => void handleRunControl('cancel')}
                      >
                        <XCircle size={13} />
                        Cancel Run
                      </Button>
                    )}
                  </div>
                </div>

                {runDetail.run.status === 'awaiting_approval' && (
                  <div className="sos-doc-banner-warn">
                    <ShieldCheck size={16} />
                    <div style={{ flex: 1 }}>
                      <strong>Human Approval Required:</strong> Execution is paused at step{' '}
                      <code>{runDetail.run.currentStepId}</code> (Approval ID:{' '}
                      <code>{runDetail.run.pendingApprovalId}</code>). Approval cannot be
                      bypassed.
                    </div>
                    {onNavigate && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => onNavigate('approvals')}
                      >
                        Review in Approval Center
                      </Button>
                    )}
                  </div>
                )}

                {runDetail.run.errorMessage && (
                  <div className="sos-doc-banner-err">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <AlertCircle size={16} />
                      <span>{runDetail.run.errorMessage}</span>
                    </div>
                  </div>
                )}

                {runDetail.run.finalSummary && (
                  <div className="sos-appr-surface">
                    <div className="sos-doc-section-kicker" style={{ marginBottom: 6 }}>
                      Final Workflow Output
                    </div>
                    <pre className="sos-appr-pre">{runDetail.run.finalSummary}</pre>
                  </div>
                )}

                {/* Control note input when run is controllable */}
                {(runDetail.run.status === 'queued' ||
                  runDetail.run.status === 'running' ||
                  runDetail.run.status === 'paused' ||
                  runDetail.run.status === 'awaiting_approval' ||
                  runDetail.run.status === 'failed') && (
                  <label className="sos-field-label">
                    <span>Operator Control Note (logged on pause / resume / retry / cancel)</span>
                    <Input
                      value={runActionNote}
                      onChange={(e) => setRunActionNote(e.target.value)}
                      placeholder="Optional operator reason saved in workflow audit log"
                    />
                  </label>
                )}

                {/* Step Trace */}
                <div>
                  <div className="sos-doc-section-kicker" style={{ marginBottom: 8 }}>
                    Step Execution Trace ({runDetail.stepRuns.length})
                  </div>
                  <div className="stack" style={{ gap: 8 }}>
                    {runDetail.stepRuns.map((sr) => (
                      <div key={sr.id} className="sos-appr-surface">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {renderStepIcon(sr.stepType)}
                            <strong>{sr.stepTitle}</strong>
                            <span className="sos-wf-meta-line sos-tabular">
                              {STEP_TYPE_META[sr.stepType].shortLabel} · Attempt{' '}
                              {sr.attemptCount}
                              {sr.totalTokens > 0 ? ` · ${sr.totalTokens} tokens` : ''}
                              {sr.branchTaken ? ` · Branch: ${sr.branchTaken}` : ''}
                            </span>
                          </div>
                          <StatusTag
                            status={
                              sr.status === 'completed'
                                ? 'ok'
                                : sr.status === 'failed'
                                  ? 'off'
                                  : 'wa'
                            }
                            label={sr.status.replace(/_/g, ' ')}
                          />
                        </div>
                        {sr.outputSummary && (
                          <p
                            style={{
                              margin: '8px 0 0',
                              fontSize: 13,
                              lineHeight: 1.5,
                              color: 'var(--t)',
                            }}
                          >
                            {sr.outputSummary}
                          </p>
                        )}
                        {sr.errorMessage && (
                          <p
                            style={{
                              margin: '6px 0 0',
                              fontSize: 12.5,
                              color: '#b91c1c',
                              fontWeight: 600,
                            }}
                          >
                            {sr.errorMessage}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Immutable Audit Log */}
                <div>
                  <div className="sos-doc-section-kicker" style={{ marginBottom: 8 }}>
                    Execution Audit Log ({runDetail.auditLogs.length})
                  </div>
                  <div className="sos-appr-surface">
                    {runDetail.auditLogs.map((log) => (
                      <div key={log.id} className="sos-wf-audit-row sos-tabular">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Clock size={12} />
                          <strong>{AUDIT_LABELS[log.eventType] || log.eventType}</strong>
                          {log.stepId && <code>{log.stepId}</code>}
                        </div>
                        <span style={{ color: 'var(--t2)' }}>
                          {formatDateTime(log.createdAt)}
                        </span>
                        <div style={{ gridColumn: '1 / -1', color: 'var(--t2)' }}>
                          {log.message}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Create Workflow Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Workflow"
        subtitle="Start from a governed operational template or a blank visual flow."
        maxWidth={560}
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createBusy}
              onClick={(e) => void handleCreateWorkflow(e)}
            >
              Create Workflow
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreateWorkflow(e)} className="stack">
          {createError && (
            <div className="sos-doc-banner-err" style={{ marginTop: 0 }}>
              <span>{createError}</span>
            </div>
          )}

          <label className="sos-field-label">
            <span>Starter Template</span>
            <select
              className="sos-select"
              value={createTemplateId}
              onChange={(e) => handleSelectCreateTemplate(e.target.value)}
            >
              {(overview?.templates ?? []).map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.steps.length} steps)
                </option>
              ))}
              <option value="blank">Blank Starter Workflow (Trigger → Agent → Output)</option>
            </select>
          </label>

          <label className="sos-field-label">
            <span>Workflow Name</span>
            <Input
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="e.g. Vendor Contract Compliance Pipeline"
            />
          </label>

          <label className="sos-field-label">
            <span>Description</span>
            <textarea
              className="sos-textarea"
              rows={2}
              value={createDescription}
              onChange={(e) => setCreateDescription(e.target.value)}
            />
          </label>

          <div className="sos-wf-two-col">
            <label className="sos-field-label">
              <span>Category</span>
              <select
                className="sos-select"
                value={createCategory}
                onChange={(e) => setCreateCategory(e.target.value as WorkflowCategory)}
              >
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="sos-field-label">
              <span>Initial Status</span>
              <select
                className="sos-select"
                value={createInitialStatus}
                onChange={(e) =>
                  setCreateInitialStatus(e.target.value as 'draft' | 'active')
                }
              >
                <option value="active">Active (Ready to run)</option>
                <option value="draft">Draft (Edit first)</option>
              </select>
            </label>
          </div>

          <div className="sos-wf-two-col">
            <label className="sos-field-label">
              <span>Trigger Mode</span>
              <select
                className="sos-select"
                value={createTriggerType}
                onChange={(e) =>
                  setCreateTriggerType(e.target.value as WorkflowTriggerType)
                }
              >
                {Object.entries(TRIGGER_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="sos-field-label">
              <span>Failure Policy</span>
              <select
                className="sos-select"
                value={createFailurePolicy}
                onChange={(e) =>
                  setCreateFailurePolicy(e.target.value as WorkflowFailurePolicy)
                }
              >
                {Object.entries(FAILURE_POLICY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </form>
      </Modal>

      {/* Run Workflow Modal */}
      <Modal
        isOpen={Boolean(triggerTarget)}
        onClose={() => setTriggerTarget(null)}
        title={`Run ${triggerTarget?.name || 'Workflow'}`}
        subtitle="Provide JSON input payload and optional idempotency key to prevent duplicate execution."
        maxWidth={540}
        footer={
          <>
            <Button variant="outline" onClick={() => setTriggerTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={triggerBusy}
              onClick={(e) => void handleTriggerRun(e)}
            >
              <Play size={14} />
              Start Execution
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleTriggerRun(e)} className="stack">
          {triggerError && (
            <div className="sos-doc-banner-err" style={{ marginTop: 0 }}>
              <span>{triggerError}</span>
            </div>
          )}

          <label className="sos-field-label">
            <span>Input Payload (JSON)</span>
            <textarea
              className="sos-textarea sos-tabular"
              rows={7}
              value={triggerInputJson}
              onChange={(e) => setTriggerInputJson(e.target.value)}
            />
          </label>

          <div className="sos-wf-two-col">
            <label className="sos-field-label">
              <span>Trigger Source</span>
              <select
                className="sos-select"
                value={triggerSource}
                onChange={(e) =>
                  setTriggerSource(e.target.value as WorkflowRunTriggerSource)
                }
              >
                <option value="manual">Manual</option>
                <option value="event">Event</option>
                <option value="schedule_ready">Schedule Ready</option>
                <option value="orchestrator">Orchestrator</option>
              </select>
            </label>

            <label className="sos-field-label">
              <span>Execution Mode</span>
              <select
                className="sos-select"
                value={triggerMode}
                onChange={(e) => setTriggerMode(e.target.value as 'sync' | 'async')}
              >
                <option value="sync">Synchronous (wait for checkpoint)</option>
                <option value="async">Queued background run</option>
              </select>
            </label>
          </div>

          <label className="sos-field-label">
            <span>Idempotency Key (Optional)</span>
            <Input
              value={triggerIdempotencyKey}
              onChange={(e) => setTriggerIdempotencyKey(e.target.value)}
              placeholder="e.g. po-8841-intake"
            />
          </label>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Workflow"
        subtitle={`Are you sure you want to delete "${deleteTarget?.name || ''}"?`}
        maxWidth={440}
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={deleteBusy}
              onClick={() => void handleConfirmDelete()}
            >
              Delete Workflow
            </Button>
          </>
        }
      >
        <p className="sub" style={{ margin: 0 }}>
          Workflow definitions with active, paused, queued, or awaiting-approval runs
          cannot be deleted until those runs finish or are cancelled.
        </p>
      </Modal>
    </div>
  );
}
