import fs from 'node:fs';
import path from 'node:path';
import type { UsageModule } from '../lib/analytics/types.ts';
import { generateSecureToken } from '../lib/crypto.ts';
import { ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.ts';
import type { KnowledgeCitation } from '../lib/knowledge/types.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import { analyticsStore } from './analyticsStore.ts';
import { teamStore } from './teamStore.ts';

export type ConversationScope = 'organization' | 'personal';
export type ConversationStatus = 'active' | 'archived';
export type MessageRole = 'user' | 'assistant';
export type MessageStatus = 'completed' | 'error';
export type MessageFeedback = 'none' | 'up' | 'down';

export interface AttachmentMetadata {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ConversationRecord {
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

export interface ConversationMessageRecord {
  id: string;
  conversationId: string;
  organizationId: string;
  userId: string;
  role: MessageRole;
  content: string;
  attachments: AttachmentMetadata[];
  attachmentCount: number;
  attachmentSummary: string;
  provider: string;
  model: string;
  status: MessageStatus;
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

export interface UsageSummary {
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

interface PersistedAiSnapshot {
  conversations: ConversationRecord[];
  messages: ConversationMessageRecord[];
  usageRecords: AiUsageRecord[];
}

export function deriveConversationTitle(rawText: string, attachmentNames: string[] = []): string {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (cleaned) {
    return cleaned.length > 60 ? `${cleaned.slice(0, 57).trimEnd()}...` : cleaned;
  }
  if (attachmentNames.length > 0) {
    const joined = attachmentNames.join(', ');
    return `File review: ${joined}`.slice(0, 60);
  }
  return 'New conversation';
}

export function formatAttachmentSummary(attachments: AttachmentMetadata[]): string {
  if (attachments.length === 0) return '';
  return attachments
    .map((a) => {
      const kb = Math.max(1, Math.round(a.sizeBytes / 1024));
      return `${a.name} (${kb} KB)`;
    })
    .join(', ')
    .slice(0, 500);
}

function buildPreview(text: string, attachmentSummary: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned) {
    return cleaned.slice(0, 240);
  }
  if (attachmentSummary) {
    return `Attached: ${attachmentSummary}`.slice(0, 240);
  }
  return '';
}

class ConversationStore {
  private readonly conversations = new Map<string, ConversationRecord>();
  private readonly messagesByConversation = new Map<string, ConversationMessageRecord[]>();
  private readonly usageRecords: AiUsageRecord[] = [];
  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'ai-workspace.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedAiSnapshot;
      for (const conv of parsed.conversations || []) {
        this.conversations.set(conv.id, conv);
      }
      for (const msg of parsed.messages || []) {
        const list = this.messagesByConversation.get(msg.conversationId) || [];
        list.push(msg);
        this.messagesByConversation.set(msg.conversationId, list);
      }
      for (const list of this.messagesByConversation.values()) {
        list.sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        );
      }
      for (const usage of parsed.usageRecords || []) {
        this.usageRecords.push(usage);
      }
    } catch {
      // Ignore corrupt store file on startup
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allMessages: ConversationMessageRecord[] = [];
      for (const list of this.messagesByConversation.values()) {
        allMessages.push(...list);
      }
      const snapshot: PersistedAiSnapshot = {
        conversations: Array.from(this.conversations.values()),
        messages: allMessages,
        usageRecords: this.usageRecords,
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal in read-only filesystem edge cases
    }
  }

  private resolveScope(
    userId: string,
    rawOrganizationId?: string | null
  ): { organizationId: string; scope: ConversationScope } {
    assertValidTenantId(userId, 'userId');
    const candidate = rawOrganizationId?.trim() || 'personal';
    if (candidate === 'personal') {
      return { organizationId: 'personal', scope: 'personal' };
    }
    teamStore.assertPermission(
      candidate,
      userId,
      'ai:chat',
      'You do not have "ai:chat" permission in this organization.'
    );
    return { organizationId: candidate, scope: 'organization' };
  }

  private assertConversationOwnership(
    conversationId: string,
    userId: string
  ): ConversationRecord {
    assertValidTenantId(conversationId, 'conversationId');
    assertValidTenantId(userId, 'userId');

    const conv = this.conversations.get(conversationId);
    if (!conv) {
      throw new NotFoundError('Conversation not found');
    }
    if (conv.scope === 'organization') {
      teamStore.assertPermission(
        conv.organizationId,
        userId,
        'ai:chat',
        'You do not have "ai:chat" permission in this organization.'
      );
    }
    if (conv.userId !== userId) {
      throw new ForbiddenError('You do not have access to this conversation');
    }
    return conv;
  }

  createConversation(params: {
    userId: string;
    organizationId?: string | null;
    title?: string;
  }): ConversationRecord {
    const { organizationId, scope } = this.resolveScope(
      params.userId,
      params.organizationId
    );
    const now = new Date().toISOString();
    const trimmedTitle = params.title?.trim() || 'New conversation';

    const conversation: ConversationRecord = {
      id: `conv_${generateSecureToken(10)}`,
      organizationId,
      userId: params.userId,
      scope,
      title: trimmedTitle.slice(0, 160),
      lastMessagePreview: '',
      messageCount: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    this.conversations.set(conversation.id, conversation);
    this.messagesByConversation.set(conversation.id, []);
    this.saveToDisk();
    return conversation;
  }

  listConversations(params: {
    userId: string;
    organizationId?: string | null;
    search?: string;
  }): ConversationRecord[] {
    const { organizationId } = this.resolveScope(params.userId, params.organizationId);
    const term = params.search?.trim().toLowerCase() || '';

    const items: ConversationRecord[] = [];
    for (const conv of this.conversations.values()) {
      if (conv.userId !== params.userId) continue;
      if (conv.organizationId !== organizationId) continue;
      if (conv.status === 'archived') continue;

      if (term) {
        const titleMatch = conv.title.toLowerCase().includes(term);
        const previewMatch = conv.lastMessagePreview.toLowerCase().includes(term);
        const messageMatch = (this.messagesByConversation.get(conv.id) || []).some((m) =>
          m.content.toLowerCase().includes(term)
        );
        if (!titleMatch && !previewMatch && !messageMatch) continue;
      }

      items.push(conv);
    }

    return items.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  getConversationWithMessages(
    conversationId: string,
    userId: string
  ): { conversation: ConversationRecord; messages: ConversationMessageRecord[] } {
    const conversation = this.assertConversationOwnership(conversationId, userId);
    const messages = [...(this.messagesByConversation.get(conversation.id) || [])];
    return { conversation, messages };
  }

  renameConversation(
    conversationId: string,
    userId: string,
    updates: { title?: string; status?: ConversationStatus }
  ): ConversationRecord {
    const conv = this.assertConversationOwnership(conversationId, userId);
    const now = new Date().toISOString();

    const nextTitle =
      updates.title !== undefined ? updates.title.trim().slice(0, 160) : conv.title;
    if (!nextTitle) {
      throw new ValidationError('Conversation title cannot be empty');
    }

    const updated: ConversationRecord = {
      ...conv,
      title: nextTitle,
      status: updates.status ?? conv.status,
      updatedAt: now,
    };

    this.conversations.set(conv.id, updated);
    this.saveToDisk();
    return updated;
  }

  deleteConversation(conversationId: string, userId: string): { deleted: true; id: string } {
    const conv = this.assertConversationOwnership(conversationId, userId);
    this.conversations.delete(conv.id);
    this.messagesByConversation.delete(conv.id);
    this.saveToDisk();
    return { deleted: true, id: conv.id };
  }

  appendUserMessage(params: {
    conversationId: string;
    userId: string;
    content: string;
    attachments: AttachmentMetadata[];
  }): {
    conversation: ConversationRecord;
    userMessage: ConversationMessageRecord;
    historyBeforeTurn: ConversationMessageRecord[];
  } {
    const conv = this.assertConversationOwnership(params.conversationId, params.userId);
    const list = this.messagesByConversation.get(conv.id) || [];
    const historyBeforeTurn = list.filter((m) => m.status === 'completed');

    const now = new Date().toISOString();
    const attachmentSummary = formatAttachmentSummary(params.attachments);
    const msg: ConversationMessageRecord = {
      id: `msg_${generateSecureToken(10)}`,
      conversationId: conv.id,
      organizationId: conv.organizationId,
      userId: params.userId,
      role: 'user',
      content: params.content,
      attachments: params.attachments,
      attachmentCount: params.attachments.length,
      attachmentSummary,
      provider: '',
      model: '',
      status: 'completed',
      feedback: 'none',
      errorMessage: '',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      createdAt: now,
      updatedAt: now,
    };

    const nextMessages = [...list, msg];
    this.messagesByConversation.set(conv.id, nextMessages);

    const nextTitle =
      conv.messageCount === 0 && conv.title === 'New conversation'
        ? deriveConversationTitle(
            params.content,
            params.attachments.map((a) => a.name)
          )
        : conv.title;

    const updatedConv: ConversationRecord = {
      ...conv,
      title: nextTitle,
      lastMessagePreview: buildPreview(params.content, attachmentSummary),
      messageCount: nextMessages.length,
      updatedAt: now,
    };
    this.conversations.set(conv.id, updatedConv);
    this.saveToDisk();

    return {
      conversation: updatedConv,
      userMessage: msg,
      historyBeforeTurn,
    };
  }

  saveAssistantMessage(params: {
    conversationId: string;
    userId: string;
    messageId?: string;
    content: string;
    provider: string;
    model: string;
    status: MessageStatus;
    errorMessage?: string;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    citations?: KnowledgeCitation[];
  }): {
    conversation: ConversationRecord;
    assistantMessage: ConversationMessageRecord;
  } {
    const conv = this.assertConversationOwnership(params.conversationId, params.userId);
    const list = [...(this.messagesByConversation.get(conv.id) || [])];
    const now = new Date().toISOString();

    const existingIndex = params.messageId
      ? list.findIndex((m) => m.id === params.messageId)
      : -1;

    let assistantMessage: ConversationMessageRecord;
    if (existingIndex >= 0) {
      const existing = list[existingIndex]!;
      assistantMessage = {
        ...existing,
        content: params.content,
        provider: params.provider,
        model: params.model,
        status: params.status,
        errorMessage: params.errorMessage || '',
        promptTokens: params.promptTokens ?? 0,
        completionTokens: params.completionTokens ?? 0,
        totalTokens: params.totalTokens ?? 0,
        citations: params.citations ?? existing.citations ?? [],
        feedback: 'none',
        updatedAt: now,
      };
      list[existingIndex] = assistantMessage;
    } else {
      assistantMessage = {
        id: params.messageId || `msg_${generateSecureToken(10)}`,
        conversationId: conv.id,
        organizationId: conv.organizationId,
        userId: params.userId,
        role: 'assistant',
        content: params.content,
        attachments: [],
        attachmentCount: 0,
        attachmentSummary: '',
        provider: params.provider,
        model: params.model,
        status: params.status,
        feedback: 'none',
        errorMessage: params.errorMessage || '',
        promptTokens: params.promptTokens ?? 0,
        completionTokens: params.completionTokens ?? 0,
        totalTokens: params.totalTokens ?? 0,
        citations: params.citations ?? [],
        createdAt: now,
        updatedAt: now,
      };
      list.push(assistantMessage);
    }

    this.messagesByConversation.set(conv.id, list);

    const preview =
      params.status === 'completed' && params.content.trim()
        ? buildPreview(params.content, '')
        : conv.lastMessagePreview;

    const updatedConv: ConversationRecord = {
      ...conv,
      lastMessagePreview: preview,
      messageCount: list.length,
      updatedAt: now,
    };
    this.conversations.set(conv.id, updatedConv);
    this.saveToDisk();

    return { conversation: updatedConv, assistantMessage };
  }

  prepareRetry(
    conversationId: string,
    messageId: string,
    userId: string
  ): {
    conversation: ConversationRecord;
    targetUserMessage: ConversationMessageRecord;
    historyBeforeTurn: ConversationMessageRecord[];
    replaceAssistantMessageId: string;
  } {
    const conv = this.assertConversationOwnership(conversationId, userId);
    assertValidTenantId(messageId, 'messageId');

    const list = this.messagesByConversation.get(conv.id) || [];
    const idx = list.findIndex((m) => m.id === messageId);
    if (idx < 0) {
      throw new NotFoundError('Message not found');
    }

    const target = list[idx]!;
    let userMsgIndex = -1;
    let replaceAssistantMessageId = `msg_${generateSecureToken(10)}`;

    if (target.role === 'assistant') {
      replaceAssistantMessageId = target.id;
      for (let i = idx - 1; i >= 0; i -= 1) {
        if (list[i]!.role === 'user') {
          userMsgIndex = i;
          break;
        }
      }
    } else {
      userMsgIndex = idx;
      const nextMsg = list[idx + 1];
      if (nextMsg && nextMsg.role === 'assistant') {
        replaceAssistantMessageId = nextMsg.id;
      }
    }

    if (userMsgIndex < 0) {
      throw new ValidationError('No preceding prompt found to retry');
    }

    const targetUserMessage = list[userMsgIndex]!;
    const historyBeforeTurn = list
      .slice(0, userMsgIndex)
      .filter((m) => m.status === 'completed');

    return {
      conversation: conv,
      targetUserMessage,
      historyBeforeTurn,
      replaceAssistantMessageId,
    };
  }

  setMessageFeedback(
    conversationId: string,
    messageId: string,
    userId: string,
    feedback: MessageFeedback
  ): ConversationMessageRecord {
    const conv = this.assertConversationOwnership(conversationId, userId);
    assertValidTenantId(messageId, 'messageId');

    const list = [...(this.messagesByConversation.get(conv.id) || [])];
    const idx = list.findIndex((m) => m.id === messageId);
    if (idx < 0) {
      throw new NotFoundError('Message not found');
    }

    const target = list[idx]!;
    if (target.role !== 'assistant') {
      throw new ValidationError('Feedback can only be submitted for assistant responses');
    }

    const updated: ConversationMessageRecord = {
      ...target,
      feedback,
      updatedAt: new Date().toISOString(),
    };
    list[idx] = updated;
    this.messagesByConversation.set(conv.id, list);
    this.saveToDisk();
    return updated;
  }

  recordUsage(params: {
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
    module?: UsageModule;
  }): AiUsageRecord {
    const record: AiUsageRecord = {
      id: `usage_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      userId: params.userId,
      conversationId: params.conversationId,
      messageId: params.messageId,
      provider: params.provider,
      model: params.model,
      status: params.status,
      promptTokens: Math.max(0, Math.round(params.promptTokens)),
      completionTokens: Math.max(0, Math.round(params.completionTokens)),
      totalTokens: Math.max(0, Math.round(params.totalTokens)),
      latencyMs: Math.max(0, Math.round(params.latencyMs)),
      createdAt: new Date().toISOString(),
    };
    this.usageRecords.push(record);
    this.saveToDisk();

    if (params.organizationId && params.organizationId !== 'personal') {
      const inferredModule: UsageModule =
        params.module ||
        (params.conversationId === 'document_intelligence'
          ? 'document_intelligence'
          : params.messageId.startsWith('agex_')
            ? 'specialist_agent'
            : params.provider === 'gemini-orchestrator'
              ? 'orchestrator'
              : 'ai_chat');

      analyticsStore.recordUsageEvent({
        organizationId: record.organizationId,
        userId: record.userId,
        module: inferredModule,
        sourceId: record.messageId || record.id,
        provider: record.provider,
        model: record.model,
        status: record.status,
        promptTokens: record.promptTokens,
        completionTokens: record.completionTokens,
        totalTokens: record.totalTokens,
        latencyMs: record.latencyMs,
        createdAt: record.createdAt,
        dedupe: true,
      });

      if (inferredModule === 'ai_chat') {
        const conv = this.conversations.get(params.conversationId);
        const ident = teamStore.resolveUserIdentity(record.userId);
        analyticsStore.recordActivityEvent({
          organizationId: record.organizationId,
          dedupeKey: `ai_msg:${record.id}`,
          category: 'ai',
          eventType:
            record.status === 'success' ? 'ai_chat_completed' : 'ai_chat_failed',
          status: record.status === 'success' ? 'success' : 'error',
          actorUserId: record.userId,
          actorEmail: ident.email,
          title:
            record.status === 'success'
              ? `AI response generated (${record.model})`
              : `AI response ${record.status} (${record.model})`,
          summary: `${conv?.title || 'AI Workspace'} · ${record.totalTokens.toLocaleString()} tokens · ${record.latencyMs}ms`,
          resourceType: 'conversation',
          resourceId: params.conversationId,
          metadata: {
            model: record.model,
            totalTokens: record.totalTokens,
            latencyMs: record.latencyMs,
          },
          createdAt: record.createdAt,
        });
      }
    }

    return record;
  }

  getUsageSummary(userId: string, rawOrganizationId?: string | null): UsageSummary {
    const { organizationId } = this.resolveScope(userId, rawOrganizationId);
    const now = new Date();
    const monthStartMs = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
    ).getTime();

    const summary: UsageSummary = {
      organizationId,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      requestsThisMonth: 0,
      tokensThisMonth: 0,
    };

    for (const rec of this.usageRecords) {
      if (rec.userId !== userId || rec.organizationId !== organizationId) continue;
      summary.totalRequests += 1;
      if (rec.status === 'success') {
        summary.successfulRequests += 1;
      } else {
        summary.failedRequests += 1;
      }
      summary.promptTokens += rec.promptTokens;
      summary.completionTokens += rec.completionTokens;
      summary.totalTokens += rec.totalTokens;

      const createdMs = new Date(rec.createdAt).getTime();
      if (createdMs >= monthStartMs) {
        summary.requestsThisMonth += 1;
        summary.tokensThisMonth += rec.totalTokens;
      }
    }

    return summary;
  }

  listUsageRecordsForOrganization(organizationId: string): AiUsageRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return this.usageRecords
      .filter((r) => r.organizationId === organizationId)
      .map((r) => ({ ...r }));
  }

  listConversationsForOrganization(organizationId: string): ConversationRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return Array.from(this.conversations.values())
      .filter((c) => c.organizationId === organizationId)
      .map((c) => ({ ...c }));
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.conversations.clear();
    this.messagesByConversation.clear();
    this.usageRecords.length = 0;
  }
}

export const conversationStore = new ConversationStore();
