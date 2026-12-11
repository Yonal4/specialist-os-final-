import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Building2,
  Check,
  Copy,
  FileText,
  History,
  Image as ImageIcon,
  Menu,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { FormattedMessage } from '../components/ai/FormattedMessage';
import { OrchestratorTaskPanel } from '../components/ai/OrchestratorTaskPanel';
import {
  Button,
  EmptyState,
  Modal,
  PageHeader,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import { formatFileSize, prepareAiAttachments } from '../lib/files';
import {
  deleteConversationInFirestore,
  syncChatTurnToFirestore,
  syncConversationToFirestore,
  syncOrchestrationTaskToFirestore,
  syncOrchestratorDecisionToFirestore,
  updateMessageFeedbackInFirestore,
} from '../lib/firebase';
import type {
  AiAttachmentUpload,
  AiConversation,
  AiMessage,
  AiUsageSummary,
  MessageFeedback,
  OrchestrationTaskBundle,
  PendingAiDraft,
  RouteId,
} from '../types';

interface AIWorkspacePageProps {
  pendingDraft?: PendingAiDraft | null;
  onConsumePendingDraft?: () => void;
  onNavigate?: (route: RouteId) => void;
}

const QUICK_PROMPTS = [
  'Break down an operational process into clear steps and highlight key risks to review.',
  'Draft a concise vendor onboarding checklist for our operations team.',
  'Summarize key questions we should verify before approving a new supplier contract.',
];

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleDateString();
}

export function AIWorkspacePage({
  pendingDraft,
  onConsumePendingDraft,
  onNavigate,
}: AIWorkspacePageProps) {
  const { user } = useAuth();
  const { activeBundle, activeOrganizationId, effectiveRole, setCreateModalOpen } = useWorkspace();

  const scopeOrgId = activeOrganizationId || 'personal';

  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [usage, setUsage] = useState<AiUsageSummary | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [creatingConversation, setCreatingConversation] = useState(false);
  const [streaming, setStreaming] = useState(false);

  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<AiAttachmentUpload[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [quotaError, setQuotaError] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedbackPendingId, setFeedbackPendingId] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AiConversation | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [dragOverComposer, setDragOverComposer] = useState(false);

  const [taskBundles, setTaskBundles] = useState<OrchestrationTaskBundle[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [recentlyReviewedTaskIds, setRecentlyReviewedTaskIds] = useState<string[]>([]);
  const [dismissedTaskIds, setDismissedTaskIds] = useState<string[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastConsumedDraftRef = useRef<PendingAiDraft | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [activeConversationId, conversations]
  );

  const visibleTaskBundle = useMemo(() => {
    const candidates = taskBundles.filter((b) => {
      if (dismissedTaskIds.includes(b.task.id)) return false;
      const isInFlight =
        b.task.status === 'queued' ||
        b.task.status === 'planning' ||
        b.task.status === 'executing';
      const isPendingApproval =
        b.task.escalationStatus === 'pending' &&
        (b.task.requiresHumanEscalation ||
          b.task.status === 'awaiting_approval' ||
          b.task.status === 'escalated');
      const isFailed =
        b.task.status === 'failed' && b.task.escalationStatus !== 'declined';
      const isRecentlyReviewed = recentlyReviewedTaskIds.includes(b.task.id);
      return isInFlight || isPendingApproval || isFailed || isRecentlyReviewed;
    });

    if (candidates.length === 0) return null;
    return candidates.find((b) => b.task.id === selectedTaskId) || candidates[0] || null;
  }, [dismissedTaskIds, recentlyReviewedTaskIds, selectedTaskId, taskBundles]);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages.length, streaming, scrollToBottom]);

  const loadUsage = useCallback(async () => {
    try {
      const res = await apiClient.ai.getUsage(scopeOrgId);
      setUsage(res.usage);
    } catch {
      // Usage summary is non-blocking
    }
  }, [scopeOrgId]);

  const loadConversations = useCallback(
    async (queryText = searchQuery, preferredId?: string | null) => {
      setLoadingConversations(true);
      setWorkspaceError(null);
      try {
        const res = await apiClient.ai.listConversations({
          organizationId: scopeOrgId,
          search: queryText,
        });
        setConversations(res.conversations);

        setActiveConversationId((prev) => {
          if (
            preferredId &&
            res.conversations.some((c) => c.id === preferredId)
          ) {
            return preferredId;
          }
          if (prev && res.conversations.some((c) => c.id === prev)) {
            return prev;
          }
          return res.conversations[0]?.id ?? null;
        });
      } catch (err) {
        setWorkspaceError(
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : 'Unable to load conversation history.'
        );
      } finally {
        setLoadingConversations(false);
      }
    },
    [scopeOrgId, searchQuery]
  );

  useEffect(() => {
    setActiveConversationId(null);
    setMessages([]);
    setTaskBundles([]);
    setSelectedTaskId(null);
    setRecentlyReviewedTaskIds([]);
    setDismissedTaskIds([]);
    void loadConversations('');
    void loadUsage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeOrgId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadConversations(searchQuery);
    }, 180);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const loadMessagesForConversation = useCallback(
    async (convId: string | null) => {
      if (!convId) {
        setMessages([]);
        setTaskBundles([]);
        setSelectedTaskId(null);
        setRecentlyReviewedTaskIds([]);
        setDismissedTaskIds([]);
        return;
      }
      setLoadingMessages(true);
      setWorkspaceError(null);
      setTaskBundles([]);
      setSelectedTaskId(null);
      setRecentlyReviewedTaskIds([]);
      setDismissedTaskIds([]);
      try {
        const [convRes, tasksRes] = await Promise.all([
          apiClient.ai.getConversation(convId),
          apiClient.orchestrator
            .listTasks({ organizationId: scopeOrgId, conversationId: convId })
            .catch(() => ({ tasks: [] as OrchestrationTaskBundle[] })),
        ]);
        setMessages(convRes.messages);
        setTaskBundles(tasksRes.tasks);
        setSelectedTaskId(tasksRes.tasks[0]?.task.id ?? null);
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : 'Unable to load conversation messages.'
        );
        setMessages([]);
        setTaskBundles([]);
        setSelectedTaskId(null);
      } finally {
        setLoadingMessages(false);
      }
    },
    [scopeOrgId]
  );

  useEffect(() => {
    if (streaming) return;
    void loadMessagesForConversation(activeConversationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId]);

  const handleNewConversation = useCallback(async (): Promise<AiConversation | null> => {
    if (streaming || creatingConversation) return null;
    setCreatingConversation(true);
    setWorkspaceError(null);
    setQuotaError(false);
    setAttachmentError(null);
    try {
      const { conversation } = await apiClient.ai.createConversation({
        organizationId: scopeOrgId,
      });
      void syncConversationToFirestore(conversation).catch(() => {});
      setConversations((prev) => [conversation, ...prev]);
      setActiveConversationId(conversation.id);
      setMessages([]);
      setTaskBundles([]);
      setSelectedTaskId(null);
      setRecentlyReviewedTaskIds([]);
      setDismissedTaskIds([]);
      setMobileHistoryOpen(false);
      return conversation;
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Failed to create conversation.'
      );
      return null;
    } finally {
      setCreatingConversation(false);
    }
  }, [creatingConversation, scopeOrgId, streaming]);

  const upsertConversationInList = useCallback((updated: AiConversation) => {
    setConversations((prev) => {
      const filtered = prev.filter((c) => c.id !== updated.id);
      return [updated, ...filtered];
    });
  }, []);

  const upsertTaskBundle = useCallback((bundle: OrchestrationTaskBundle) => {
    setTaskBundles((prev) => {
      const filtered = prev.filter((b) => b.task.id !== bundle.task.id);
      return [bundle, ...filtered];
    });
    setSelectedTaskId(bundle.task.id);
  }, []);

  const handleRetryTask = useCallback(
    async (taskId: string) => {
      if (streaming) return;
      setWorkspaceError(null);
      try {
        const updatedBundle = await apiClient.orchestrator.retryTask(taskId);
        upsertTaskBundle(updatedBundle);
        void syncOrchestrationTaskToFirestore(updatedBundle).catch(() => {});
        if (updatedBundle.task.conversationId) {
          void loadMessagesForConversation(updatedBundle.task.conversationId);
        }
        void loadUsage();
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : 'Unable to retry orchestration task.'
        );
      }
    },
    [loadMessagesForConversation, loadUsage, streaming, upsertTaskBundle]
  );

  const handleDecideEscalation = useCallback(
    async (taskId: string, decision: 'approve' | 'decline', decisionNote?: string) => {
      if (streaming) return;
      setWorkspaceError(null);
      try {
        const updatedBundle = await apiClient.orchestrator.decideEscalation(taskId, {
          decision,
          decisionNote,
        });
        setRecentlyReviewedTaskIds((prev) =>
          prev.includes(taskId) ? prev : [...prev, taskId]
        );
        upsertTaskBundle(updatedBundle);
        void syncOrchestratorDecisionToFirestore(updatedBundle).catch(() => {});
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : 'Unable to submit review decision.'
        );
      }
    },
    [streaming, upsertTaskBundle]
  );

  const sendPrompt = useCallback(
    async (
      rawText: string,
      filesToSend: AiAttachmentUpload[],
      targetConvId?: string | null
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed && filesToSend.length === 0) return;
      if (streaming) return;

      setWorkspaceError(null);
      setQuotaError(false);
      setAttachmentError(null);

      let convId = targetConvId ?? activeConversationId;
      if (!convId) {
        const created = await handleNewConversation();
        if (!created) return;
        convId = created.id;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setStreaming(true);

      const previousDraft = rawText;
      const previousAttachments = filesToSend;
      setDraft('');
      setAttachments([]);

      let optimisticAssistantId: string | null = null;
      let latestUserMsg: AiMessage | undefined;

      try {
        await apiClient.ai.streamMessage(
          convId,
          { content: trimmed, attachments: filesToSend, mode: 'auto' },
          {
            onStart: ({
              conversation,
              userMessage,
              assistantMessageId,
              provider,
              model,
            }) => {
              upsertConversationInList(conversation);
              latestUserMsg = userMessage;
              optimisticAssistantId = assistantMessageId;

              const placeholderAssistant: AiMessage = {
                id: assistantMessageId,
                conversationId: conversation.id,
                organizationId: conversation.organizationId,
                userId: conversation.userId,
                role: 'assistant',
                content: '',
                attachments: [],
                attachmentCount: 0,
                attachmentSummary: '',
                provider,
                model,
                status: 'streaming',
                feedback: 'none',
                errorMessage: '',
                promptTokens: 0,
                completionTokens: 0,
                totalTokens: 0,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };

              setMessages((prev) => [...prev, userMessage, placeholderAssistant]);
            },
            onTaskUpdate: (bundle) => {
              upsertTaskBundle(bundle);
            },
            onStepUpdate: ({ step, task }) => {
              setTaskBundles((prev) =>
                prev.map((b) => {
                  if (b.task.id !== task.id) return b;
                  const exists = b.steps.some((s) => s.id === step.id);
                  return {
                    ...b,
                    task,
                    steps: exists
                      ? b.steps.map((s) => (s.id === step.id ? step : s))
                      : [...b.steps, step],
                  };
                })
              );
            },
            onLog: (log) => {
              setTaskBundles((prev) =>
                prev.map((b) =>
                  b.task.id === log.taskId
                    ? { ...b, logs: [...b.logs, log] }
                    : b
                )
              );
            },
            onDelta: ({ messageId, text }) => {
              const targetId = messageId || optimisticAssistantId;
              if (!targetId) return;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === targetId
                    ? { ...m, content: `${m.content}${text}`, status: 'streaming' }
                    : m
                )
              );
            },
            onStreamReset: ({ messageId, model }) => {
              const targetId = messageId || optimisticAssistantId;
              if (!targetId) return;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === targetId
                    ? { ...m, content: '', model: model || m.model, status: 'streaming' }
                    : m
                )
              );
            },
            onDone: ({
              bundle,
              conversation,
              userMessage,
              assistantMessage,
              usageRecord,
            }) => {
              if (bundle) {
                upsertTaskBundle(bundle);
                void syncOrchestrationTaskToFirestore(bundle).catch(() => {});
              }
              if (conversation) {
                upsertConversationInList(conversation);
              }
              if (assistantMessage) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMessage.id
                      ? assistantMessage
                      : userMessage && m.id === userMessage.id
                        ? userMessage
                        : m
                  )
                );
                if (conversation) {
                  void syncChatTurnToFirestore({
                    conversation,
                    userMessage: userMessage || latestUserMsg,
                    assistantMessage,
                    usageRecord,
                  }).catch(() => {});
                }
              }
              void loadUsage();
            },
            onError: ({ message, conversation, assistantMessage, usageRecord }) => {
              setWorkspaceError(message);
              if (conversation) {
                upsertConversationInList(conversation);
              }
              if (assistantMessage) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMessage.id ? assistantMessage : m
                  )
                );
                if (conversation) {
                  void syncChatTurnToFirestore({
                    conversation,
                    userMessage: latestUserMsg,
                    assistantMessage,
                    usageRecord,
                  }).catch(() => {});
                }
              } else if (optimisticAssistantId) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === optimisticAssistantId
                      ? { ...m, status: 'error', errorMessage: message }
                      : m
                  )
                );
              }
              void loadUsage();
            },
          },
          controller.signal
        );
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          if (optimisticAssistantId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === optimisticAssistantId && m.status === 'streaming'
                  ? {
                      ...m,
                      status: 'error',
                      errorMessage: 'Generation stopped before completion.',
                    }
                  : m
              )
            );
          }
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Unable to send message. Please try again.';
          const isQuota =
            err instanceof ApiClientError &&
            (err.statusCode === 402 || err.code === 'USAGE_LIMIT_EXCEEDED');
          setQuotaError(isQuota);
          setWorkspaceError(msg);
          if (!optimisticAssistantId) {
            setDraft(previousDraft);
            setAttachments(previousAttachments);
          }
        }
      } finally {
        abortControllerRef.current = null;
        setStreaming(false);
      }
    },
    [
      activeConversationId,
      handleNewConversation,
      loadUsage,
      streaming,
      upsertConversationInList,
      upsertTaskBundle,
    ]
  );

  // Process pending prompt/files passed from Dashboard prompt bar
  useEffect(() => {
    if (
      !pendingDraft ||
      lastConsumedDraftRef.current === pendingDraft ||
      loadingConversations
    ) {
      return;
    }
    const { prompt, files } = pendingDraft;
    if (!prompt.trim() && files.length === 0) {
      lastConsumedDraftRef.current = pendingDraft;
      onConsumePendingDraft?.();
      return;
    }

    lastConsumedDraftRef.current = pendingDraft;
    onConsumePendingDraft?.();

    void (async () => {
      let prepared: AiAttachmentUpload[] = [];
      if (files.length > 0) {
        const res = await prepareAiAttachments(files, []);
        prepared = res.attachments;
        if (res.error) setAttachmentError(res.error);
      }
      const created = await handleNewConversation();
      if (created) {
        await sendPrompt(prompt, prepared, created.id);
      } else {
        setDraft(prompt);
        setAttachments(prepared);
      }
    })();
  }, [
    handleNewConversation,
    loadingConversations,
    onConsumePendingDraft,
    pendingDraft,
    sendPrompt,
  ]);

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
  };

  const handleRetry = async (messageId: string) => {
    if (!activeConversationId || streaming) return;
    setWorkspaceError(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStreaming(true);

    try {
      await apiClient.ai.retryMessage(
        activeConversationId,
        messageId,
        {
          onStart: ({ assistantMessageId, provider, model }) => {
            setMessages((prev) => {
              const exists = prev.some((m) => m.id === assistantMessageId);
              if (exists) {
                return prev.map((m) =>
                  m.id === assistantMessageId
                    ? {
                        ...m,
                        content: '',
                        status: 'streaming',
                        errorMessage: '',
                        feedback: 'none',
                        provider,
                        model,
                      }
                    : m
                );
              }
              return [
                ...prev,
                {
                  id: assistantMessageId,
                  conversationId: activeConversationId,
                  organizationId: scopeOrgId,
                  userId: user?.uid || '',
                  role: 'assistant',
                  content: '',
                  attachments: [],
                  attachmentCount: 0,
                  attachmentSummary: '',
                  provider,
                  model,
                  status: 'streaming',
                  feedback: 'none',
                  errorMessage: '',
                  promptTokens: 0,
                  completionTokens: 0,
                  totalTokens: 0,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ];
            });
          },
          onDelta: ({ messageId: targetId, text }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId
                  ? { ...m, content: `${m.content}${text}`, status: 'streaming' }
                  : m
              )
            );
          },
          onStreamReset: ({ messageId: targetId, model }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId
                  ? { ...m, content: '', model: model || m.model, status: 'streaming' }
                  : m
              )
            );
          },
          onDone: ({ conversation, assistantMessage, usageRecord }) => {
            upsertConversationInList(conversation);
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMessage.id ? assistantMessage : m))
            );
            void syncChatTurnToFirestore({
              conversation,
              assistantMessage,
              usageRecord,
            }).catch(() => {});
            void loadUsage();
          },
          onError: ({ message, conversation, assistantMessage, usageRecord }) => {
            setWorkspaceError(message);
            if (conversation) upsertConversationInList(conversation);
            if (assistantMessage) {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantMessage.id ? assistantMessage : m))
              );
              if (conversation) {
                void syncChatTurnToFirestore({
                  conversation,
                  assistantMessage,
                  usageRecord,
                }).catch(() => {});
              }
            }
            void loadUsage();
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setWorkspaceError(
          err instanceof Error ? err.message : 'Unable to retry response.'
        );
      }
    } finally {
      abortControllerRef.current = null;
      setStreaming(false);
    }
  };

  const handleFeedback = async (
    message: AiMessage,
    nextChoice: 'up' | 'down'
  ) => {
    if (!activeConversation || feedbackPendingId) return;
    const targetFeedback: MessageFeedback =
      message.feedback === nextChoice ? 'none' : nextChoice;

    setFeedbackPendingId(message.id);
    try {
      const { message: updated } = await apiClient.ai.setFeedback(
        activeConversation.id,
        message.id,
        targetFeedback
      );
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      void updateMessageFeedbackInFirestore(
        activeConversation,
        message.id,
        targetFeedback
      ).catch(() => {});
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Unable to record feedback.'
      );
    } finally {
      setFeedbackPendingId(null);
    }
  };

  const handleCopyMessage = async (message: AiMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      setTimeout(() => setCopiedId((prev) => (prev === message.id ? null : prev)), 1800);
    } catch {
      setWorkspaceError('Clipboard copy is blocked by your browser.');
    }
  };

  const handleFilesSelected = async (incomingFiles: File[]) => {
    if (incomingFiles.length === 0) return;
    const result = await prepareAiAttachments(incomingFiles, attachments);
    setAttachments(result.attachments);
    setAttachmentError(result.error);
  };

  const startRename = (conv: AiConversation, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingId(conv.id);
    setRenameValue(conv.title);
  };

  const submitRename = async (convId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed || renameBusy) return;
    setRenameBusy(true);
    try {
      const { conversation } = await apiClient.ai.updateConversation(convId, {
        title: trimmed,
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? conversation : c))
      );
      void syncConversationToFirestore(conversation).catch(() => {});
      setRenamingId(null);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Failed to rename conversation.'
      );
    } finally {
      setRenameBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    const target = deleteTarget;
    setDeleteBusy(true);
    try {
      await apiClient.ai.deleteConversation(target.id);
      void deleteConversationInFirestore(target).catch(() => {});
      const remaining = conversations.filter((c) => c.id !== target.id);
      setConversations(remaining);
      if (activeConversationId === target.id) {
        setActiveConversationId(remaining[0]?.id ?? null);
        if (remaining.length === 0) {
          setMessages([]);
          setTaskBundles([]);
          setSelectedTaskId(null);
        }
      }
      setDeleteTarget(null);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Failed to delete conversation.'
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!streaming && (draft.trim() || attachments.length > 0)) {
        void sendPrompt(draft, attachments);
      }
    }
  };

  const historySidebarContent = (
    <div className="sos-ai-sidebar-inner">
      <div className="sos-ai-sidebar-top">
        <Button
          size="sm"
          onClick={() => void handleNewConversation()}
          loading={creatingConversation}
          disabled={streaming}
          style={{ width: '100%' }}
        >
          <Plus size={15} />
          <span>New conversation</span>
        </Button>

        <div className="sos-input-wrap" style={{ padding: '8px 12px', marginTop: 10 }}>
          <Search size={14} style={{ color: 'var(--t2)', flexShrink: 0 }} />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations…"
            aria-label="Search conversations"
            style={{ fontSize: 13 }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              style={{
                border: 0,
                background: 'none',
                color: 'var(--t2)',
                cursor: 'pointer',
                padding: 0,
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="sos-ai-conv-list">
        {loadingConversations ? (
          <div style={{ padding: 6 }}>
            <SkeletonCard lines={2} />
            <div style={{ height: 10 }} />
            <SkeletonCard lines={2} />
          </div>
        ) : conversations.length === 0 ? (
          <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--t2)' }}>
            <History size={20} style={{ margin: '0 auto 8px', opacity: 0.7 }} />
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--t)' }}>
              {searchQuery ? 'No matching chats' : 'No conversations yet'}
            </p>
            <p style={{ margin: '4px 0 0', fontSize: 12 }}>
              {searchQuery
                ? 'Try a different keyword.'
                : 'Start a conversation below to collaborate with Specialist OS.'}
            </p>
          </div>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isRenaming = renamingId === conv.id;

            return (
              <div
                key={conv.id}
                role="button"
                tabIndex={0}
                className={`sos-ai-conv-item ${isActive ? 'on' : ''}`}
                onClick={() => {
                  if (isRenaming || streaming) return;
                  setActiveConversationId(conv.id);
                  setMobileHistoryOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!isRenaming && !streaming) {
                      setActiveConversationId(conv.id);
                      setMobileHistoryOpen(false);
                    }
                  }
                }}
              >
                {isRenaming ? (
                  <div
                    style={{ display: 'flex', gap: 6, alignItems: 'center', width: '100%' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void submitRename(conv.id);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      autoFocus
                      maxLength={160}
                      aria-label="Rename conversation"
                      className="sos-ai-rename-input"
                    />
                    <button
                      type="button"
                      className="sos-mini-action"
                      onClick={() => void submitRename(conv.id)}
                      disabled={renameBusy}
                      aria-label="Save title"
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      className="sos-mini-action"
                      onClick={() => setRenamingId(null)}
                      aria-label="Cancel rename"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ) : (
                  <>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="sos-ai-conv-title">{conv.title}</div>
                      <div className="sos-ai-conv-meta">
                        <span>{conv.lastMessagePreview || 'Empty conversation'}</span>
                        <small>{formatRelativeTime(conv.updatedAt)}</small>
                      </div>
                    </div>
                    <div
                      className="sos-ai-conv-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="sos-mini-icon-btn"
                        title="Rename conversation"
                        aria-label={`Rename ${conv.title}`}
                        onClick={(e) => startRename(conv, e)}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="sos-mini-icon-btn danger"
                        title="Delete conversation"
                        aria-label={`Delete ${conv.title}`}
                        onClick={() => setDeleteTarget(conv)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="sos-ai-sidebar-footer">
        {activeBundle ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Building2 size={14} style={{ color: 'var(--p)', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {activeBundle.organization.name}
              </div>
              <div style={{ fontSize: 11, color: 'var(--t2)' }}>
                Company-isolated AI workspace
              </div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--t2)' }}>
              Using personal workspace scope.
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCreateModalOpen(true)}
            >
              Create company workspace
            </Button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div>
      <PageHeader
        title="AI Workspace"
        subtitle="Ask questions, upload files, or describe what you need help with."
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {usage && (
              <StatusTag
                status="ok"
                label={`${usage.requestsThisMonth} ${
                  usage.requestsThisMonth === 1 ? 'request' : 'requests'
                } this month`}
              />
            )}
            <Button
              variant="outline"
              size="sm"
              className="sos-ai-mobile-history-btn"
              onClick={() => setMobileHistoryOpen((prev) => !prev)}
            >
              <Menu size={14} />
              <span>Conversations ({conversations.length})</span>
            </Button>
            {onNavigate && !activeBundle && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onNavigate('company-workspace')}
              >
                Company Workspace
              </Button>
            )}
          </div>
        }
      />

      <div className="sos-ai-shell">
        {mobileHistoryOpen && (
          <div
            className="sos-ai-mobile-backdrop"
            onClick={() => setMobileHistoryOpen(false)}
            aria-hidden="true"
          />
        )}

        <aside
          className={`glass sos-ai-sidebar ${
            mobileHistoryOpen ? 'mobile-open' : ''
          }`}
          aria-label="Conversation history"
        >
          {historySidebarContent}
        </aside>

        <section className="glass sos-ai-main" aria-label="AI chat workspace">
          <div className="sos-ai-thread-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <div className="sos-ai-badge-icon" aria-hidden="true">
                <Sparkles size={15} />
              </div>
              <div style={{ minWidth: 0 }}>
                <h2 className="sos-h2 sos-ai-header-title">
                  {activeConversation?.title || 'New conversation'}
                </h2>
                <div style={{ fontSize: 12, color: 'var(--t2)' }}>
                  {activeBundle
                    ? `${activeBundle.organization.name} · ${activeBundle.organization.industry}`
                    : 'Personal workspace'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {activeConversation && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="sos-mini-action"
                    onClick={(e) => startRename(activeConversation, e)}
                    disabled={streaming}
                  >
                    <Pencil size={12} />
                    <span>Rename</span>
                  </button>
                  <button
                    type="button"
                    className="sos-mini-action danger"
                    onClick={() => setDeleteTarget(activeConversation)}
                    disabled={streaming}
                  >
                    <Trash2 size={12} />
                    <span>Delete</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {workspaceError && (
            <div className="sos-ai-error-banner" role="alert">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flex: 1 }}>
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{workspaceError}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {quotaError && onNavigate && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => onNavigate('billing')}
                  >
                    Review Usage &amp; Upgrade
                  </button>
                )}
                <button
                  type="button"
                  className="sos-mini-action"
                  onClick={() => {
                    setWorkspaceError(null);
                    setQuotaError(false);
                  }}
                  aria-label="Dismiss error"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}

          {visibleTaskBundle && (
            <OrchestratorTaskPanel
              bundle={visibleTaskBundle}
              userRole={effectiveRole || activeBundle?.membership.role || 'admin'}
              isOrganizationScope={Boolean(activeBundle)}
              onRetryTask={handleRetryTask}
              onDecideEscalation={handleDecideEscalation}
              onDismiss={(taskId) =>
                setDismissedTaskIds((prev) =>
                  prev.includes(taskId) ? prev : [...prev, taskId]
                )
              }
              busy={streaming}
            />
          )}

          <div className="sos-ai-messages">
            {loadingMessages ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <SkeletonCard lines={3} />
                <SkeletonCard lines={4} />
              </div>
            ) : messages.length === 0 ? (
              <div className="sos-ai-empty-wrap">
                <EmptyState
                  icon={<MessageSquare size={22} />}
                  title={
                    activeBundle
                      ? `How can Specialist OS help ${activeBundle.organization.name}?`
                      : 'Ask Specialist OS anything'
                  }
                  description="Ask a question, upload documents or images to review, or describe a business task to get started."
                />
                <div className="sos-ai-suggestions">
                  {QUICK_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      className="glass sos-ai-suggestion-chip"
                      onClick={() => setDraft(sample)}
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="me">
                      {msg.content && (
                        <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                          {msg.content}
                        </div>
                      )}
                      {(msg.attachments?.length > 0 || msg.attachmentSummary) && (
                        <div className="sos-ai-msg-attachments">
                          {msg.attachments?.length > 0 ? (
                            msg.attachments.map((att) => (
                              <span key={att.id} className="sos-ai-msg-att-pill">
                                {att.mimeType.startsWith('image/') ? (
                                  <ImageIcon size={12} />
                                ) : (
                                  <FileText size={12} />
                                )}
                                <span>
                                  {att.name} ({formatFileSize(att.sizeBytes)})
                                </span>
                              </span>
                            ))
                          ) : (
                            <span className="sos-ai-msg-att-pill">
                              <Paperclip size={12} />
                              <span>{msg.attachmentSummary}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                const isStreamingThis = msg.status === 'streaming';
                const isError = msg.status === 'error';

                return (
                  <article key={msg.id} className="glass ai sos-ai-assistant-card">
                    <div className="sos-ai-assistant-top">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 13 }}>Specialist OS</strong>
                        {isStreamingThis && (
                          <StatusTag status="wa" label="Streaming…" />
                        )}
                        {isError && (
                          <StatusTag status="off" label="Error" />
                        )}
                      </div>
                      {msg.model && !isStreamingThis && (
                        <span className="sos-ai-model-meta">
                          {msg.model}
                          {msg.totalTokens > 0 ? ` · ${msg.totalTokens} tokens` : ''}
                        </span>
                      )}
                    </div>

                    {msg.content ? (
                      <div className="sos-ai-assistant-body">
                        <FormattedMessage content={msg.content} />
                        {isStreamingThis && <span className="sos-ai-cursor" aria-hidden="true" />}
                      </div>
                    ) : isStreamingThis ? (
                      <div style={{ padding: '4px 0' }}>
                        <div className="sk" style={{ width: '75%' }} />
                        <div className="sk" style={{ width: '50%' }} />
                      </div>
                    ) : null}

                    {isError && (
                      <div className="sos-ai-inline-error">
                        <AlertCircle size={15} style={{ flexShrink: 0 }} />
                        <span>
                          {msg.errorMessage || 'Failed to complete response.'}
                        </span>
                      </div>
                    )}

                    {!isStreamingThis &&
                      Array.isArray(msg.citations) &&
                      msg.citations.length > 0 && (
                        <div className="sos-ai-citations">
                          <div className="sos-ai-citations-head">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <BookOpen size={13} style={{ color: 'var(--p)' }} />
                              <strong>
                                Knowledge Hub sources cited ({msg.citations.length})
                              </strong>
                            </span>
                            {onNavigate && (
                              <button
                                type="button"
                                className="sos-mini-action"
                                onClick={() => onNavigate('knowledge')}
                              >
                                Open Knowledge Hub
                              </button>
                            )}
                          </div>
                          <div className="sos-ai-citation-list">
                            {msg.citations.map((cit) => (
                              <div key={cit.chunkId} className="sos-ai-citation-item">
                                <div className="sos-ai-citation-title">
                                  <span>{cit.sourceTitle}</span>
                                  <small>
                                    {cit.collectionName} · Chunk #{cit.chunkIndex + 1}
                                  </small>
                                </div>
                                <div className="sos-ai-citation-snippet">
                                  {cit.snippet}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {!isStreamingThis && (
                      <div className="sos-ai-assistant-actions">
                        {msg.content && (
                          <button
                            type="button"
                            className="sos-mini-action"
                            onClick={() => void handleCopyMessage(msg)}
                          >
                            {copiedId === msg.id ? (
                              <Check size={13} />
                            ) : (
                              <Copy size={13} />
                            )}
                            <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="sos-mini-action"
                          onClick={() => void handleRetry(msg.id)}
                          disabled={streaming}
                        >
                          <RotateCcw size={13} />
                          <span>Retry</span>
                        </button>

                        {!isError && (
                          <div className="sos-ai-feedback-group">
                            <button
                              type="button"
                              className={`sos-mini-action ${
                                msg.feedback === 'up' ? 'active' : ''
                              }`}
                              aria-label="Helpful response"
                              aria-pressed={msg.feedback === 'up'}
                              disabled={feedbackPendingId === msg.id}
                              onClick={() => void handleFeedback(msg, 'up')}
                            >
                              <ThumbsUp size={13} />
                            </button>
                            <button
                              type="button"
                              className={`sos-mini-action ${
                                msg.feedback === 'down' ? 'active' : ''
                              }`}
                              aria-label="Unhelpful response"
                              aria-pressed={msg.feedback === 'down'}
                              disabled={feedbackPendingId === msg.id}
                              onClick={() => void handleFeedback(msg, 'down')}
                            >
                              <ThumbsDown size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          <div
            className={`sos-ai-composer-wrap ${dragOverComposer ? 'drag-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverComposer(true);
            }}
            onDragLeave={() => setDragOverComposer(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverComposer(false);
              const dropped = Array.from(e.dataTransfer.files || []);
              void handleFilesSelected(dropped);
            }}
          >
            {attachmentError && (
              <div className="sos-ai-attachment-error" role="alert">
                <span>{attachmentError}</span>
                <button
                  type="button"
                  onClick={() => setAttachmentError(null)}
                  aria-label="Dismiss attachment error"
                  style={{
                    border: 0,
                    background: 'none',
                    color: 'inherit',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="sos-ai-attachment-strip">
                {attachments.map((att) => (
                  <div key={att.id} className="sos-ai-attachment-chip">
                    {att.mimeType.startsWith('image/') ? (
                      <ImageIcon size={13} style={{ color: 'var(--p)', flexShrink: 0 }} />
                    ) : (
                      <FileText size={13} style={{ color: 'var(--p)', flexShrink: 0 }} />
                    )}
                    <span className="sos-ai-attachment-name">{att.name}</span>
                    <small>{formatFileSize(att.sizeBytes)}</small>
                    <button
                      type="button"
                      className="sos-ai-attachment-remove"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      aria-label={`Remove ${att.name}`}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              className="sos-ai-composer-box"
              onSubmit={(e) => {
                e.preventDefault();
                if (!streaming) {
                  void sendPrompt(draft, attachments);
                }
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.csv,.md,.json,.xml,.pdf,.png,.jpg,.jpeg,.webp"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleFilesSelected(Array.from(e.target.files || []));
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                className="ic"
                style={{ width: 38, height: 38 }}
                title="Attach file (TXT, CSV, MD, JSON, PDF, PNG, JPEG, WebP)"
                aria-label="Attach files"
                disabled={streaming}
                onClick={() => fileInputRef.current?.click()}
              >
                <Paperclip size={16} />
              </button>

              <textarea
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Ask Specialist OS a business question or drop files here…"
                aria-label="Message Specialist OS"
                disabled={streaming}
                className="sos-ai-textarea"
              />

              {streaming ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleStopStreaming}
                >
                  <Square size={13} />
                  <span>Stop</span>
                </Button>
              ) : (
                <Button
                  type="submit"
                  disabled={!draft.trim() && attachments.length === 0}
                >
                  <Send size={14} />
                  <span>Send</span>
                </Button>
              )}
            </form>
          </div>
        </section>
      </div>

      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
        title="Delete conversation"
        subtitle="This permanently removes the conversation and all of its messages."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <p className="sub" style={{ margin: 0 }}>
            Are you sure you want to delete{' '}
            <strong style={{ color: 'var(--t)' }}>
              {deleteTarget?.title}
            </strong>
            ?
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deleteBusy}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void confirmDelete()}
              loading={deleteBusy}
              style={{
                background: 'linear-gradient(135deg, #dc2626, #ef4444)',
                boxShadow: '0 8px 18px rgba(220, 38, 38, 0.25)',
              }}
            >
              Delete conversation
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
