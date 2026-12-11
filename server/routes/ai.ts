import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { generateSecureToken } from '../lib/crypto.ts';
import { ValidationError } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import {
  AiProviderError,
  type AiAttachmentInput,
  type AiOrganizationContext,
} from '../lib/ai/types.ts';
import { getActiveAiProvider } from '../lib/ai/providerRegistry.ts';
import { getOrchestratorModelClient } from '../lib/orchestrator/planner.ts';
import {
  getWorkspaceAccessToken,
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { assertWithinUsageLimit } from '../services/billingUsageService.ts';
import { classifyChatRoute } from '../services/chatRouter.ts';
import {
  conversationStore,
  type AttachmentMetadata,
  type ConversationRecord,
} from '../services/conversationStore.ts';
import { knowledgeStore } from '../services/knowledgeStore.ts';
import { runOrchestrationTask } from '../services/orchestratorEngine.ts';
import { getMarketingAiContext, isMarketingRelatedPrompt } from '../services/marketingService.ts';
import { organizationStore } from '../services/organizationStore.ts';

export const aiRouter = Router();

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2MB per file
const MAX_TOTAL_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4MB per message

const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/xml',
  'text/xml',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const aiMessageRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'ai-chat',
});

const attachmentSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(160),
  mimeType: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine(
      (mime) => ALLOWED_ATTACHMENT_MIME_TYPES.has(mime),
      'Unsupported attachment file type. Supported formats: TXT, CSV, MD, JSON, PDF, PNG, JPEG, WebP.'
    ),
  sizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
  base64Data: z.string().min(1).max(4 * 1024 * 1024),
});

const createConversationSchema = z.object({
  organizationId: z.string().trim().max(128).optional(),
  title: z.string().trim().min(1).max(160).optional(),
});

const updateConversationSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(160).optional(),
  status: z.enum(['active', 'archived']).optional(),
});

const sendMessageSchema = z
  .object({
    content: z.string().trim().max(16000).default(''),
    attachments: z.array(attachmentSchema).max(4).default([]),
    mode: z.enum(['direct', 'auto']).default('direct'),
  })
  .refine(
    (data) => data.content.length > 0 || data.attachments.length > 0,
    'Please enter a message or attach a file.'
  );

const feedbackSchema = z.object({
  feedback: z.enum(['none', 'up', 'down']),
});

function writeSseEvent(res: Response, eventName: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function buildOrgContext(
  conversation: ConversationRecord,
  userId: string
): AiOrganizationContext | null {
  if (conversation.scope !== 'organization') {
    return null;
  }
  const bundle = organizationStore.getOrganizationBundle(
    conversation.organizationId,
    userId
  );
  return {
    organizationId: bundle.organization.id,
    name: bundle.organization.name,
    industry: bundle.organization.industry,
    companySize: bundle.organization.companySize,
    tagline: bundle.profile.tagline,
    country: bundle.profile.country,
    timezone: bundle.profile.timezone,
    currency: bundle.profile.currency,
  };
}

function validateAttachmentTotalSize(attachments: AiAttachmentInput[]): void {
  const totalBytes = attachments.reduce((sum, item) => sum + item.sizeBytes, 0);
  if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
    throw new ValidationError(
      'Combined attachments exceed the 4 MB per-message limit.'
    );
  }
}

aiRouter.use('/v1/ai', requireAuth, requireVerifiedEmail);

aiRouter.get('/v1/ai/conversations', (req: AuthRequest, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : undefined;
  const search = typeof req.query.q === 'string' ? req.query.q : undefined;

  const conversations = conversationStore.listConversations({
    userId: req.authUser!.uid,
    organizationId,
    search,
  });

  res.status(200).json({ conversations });
});

aiRouter.post(
  '/v1/ai/conversations',
  validateBody(createConversationSchema),
  (req: AuthRequest, res) => {
    const conversation = conversationStore.createConversation({
      userId: req.authUser!.uid,
      organizationId: req.body.organizationId,
      title: req.body.title,
    });

    logger.info('AI conversation created', {
      conversationId: conversation.id,
      organizationId: conversation.organizationId,
      userId: req.authUser!.uid,
    });

    res.status(201).json({ conversation });
  }
);

aiRouter.get('/v1/ai/conversations/:conversationId', (req: AuthRequest, res) => {
  const result = conversationStore.getConversationWithMessages(
    req.params.conversationId,
    req.authUser!.uid
  );
  res.status(200).json(result);
});

aiRouter.patch(
  '/v1/ai/conversations/:conversationId',
  validateBody(updateConversationSchema),
  (req: AuthRequest, res) => {
    const conversation = conversationStore.renameConversation(
      req.params.conversationId,
      req.authUser!.uid,
      req.body
    );

    logger.info('AI conversation updated', {
      conversationId: conversation.id,
      organizationId: conversation.organizationId,
      userId: req.authUser!.uid,
    });

    res.status(200).json({ conversation });
  }
);

aiRouter.delete('/v1/ai/conversations/:conversationId', (req: AuthRequest, res) => {
  const result = conversationStore.deleteConversation(
    req.params.conversationId,
    req.authUser!.uid
  );

  logger.info('AI conversation deleted', {
    conversationId: result.id,
    userId: req.authUser!.uid,
  });

  res.status(200).json(result);
});

aiRouter.get('/v1/ai/usage', (req: AuthRequest, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : undefined;
  const usage = conversationStore.getUsageSummary(
    req.authUser!.uid,
    organizationId
  );
  res.status(200).json({ usage });
});

aiRouter.post(
  '/v1/ai/conversations/:conversationId/messages',
  aiMessageRateLimiter,
  validateBody(sendMessageSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const userId = req.authUser!.uid;
    const rawAttachments = (req.body.attachments || []) as Array<{
      id?: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
      base64Data: string;
    }>;

    const preparedAttachments: AiAttachmentInput[] = rawAttachments.map((a) => ({
      id: a.id || `att_${generateSecureToken(6)}`,
      name: a.name,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      base64Data: a.base64Data,
    }));

    validateAttachmentTotalSize(preparedAttachments);

    const attachmentMetadata: AttachmentMetadata[] = preparedAttachments.map((a) => ({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
    }));

    const { conversation: targetConv } = conversationStore.getConversationWithMessages(
      req.params.conversationId,
      userId
    );
    if (targetConv.scope === 'organization') {
      assertWithinUsageLimit(targetConv.organizationId, 'aiRequests', {
        actorUserId: userId,
      });
      assertWithinUsageLimit(targetConv.organizationId, 'aiTokens', {
        actorUserId: userId,
      });
    }

    const routeDecision =
      req.body.mode === 'auto'
        ? classifyChatRoute({
            prompt: req.body.content,
            attachments: preparedAttachments,
            scope: targetConv.scope,
            organizationId: targetConv.organizationId,
            userId,
          })
        : { route: 'direct' as const, reason: 'Direct chat mode.' };

    if (routeDecision.route === 'orchestrator') {
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const abortController = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      let activeAssistantMsgId = '';
      const orchestratorClient = getOrchestratorModelClient();

      try {
        const result = await runOrchestrationTask({
          userId,
          userEmail: req.authUser!.email,
          userDisplayName: req.authUser?.displayName,
          organizationId: targetConv.organizationId,
          conversationId: targetConv.id,
          prompt: req.body.content,
          attachments: preparedAttachments,
          googleAccessToken: getWorkspaceAccessToken(req),
          abortSignal: abortController.signal,
          callbacks: {
            onConversationStart: (payload) => {
              activeAssistantMsgId = payload.assistantMessageId;
              writeSseEvent(res, 'user_message', {
                ...payload,
                provider: orchestratorClient.id,
                model: orchestratorClient.model,
                executionMode: 'orchestrator',
              });
            },
            onTask: (bundle) => {
              writeSseEvent(res, 'task_update', bundle);
            },
            onStep: (step, task) => {
              writeSseEvent(res, 'step_update', { step, task });
            },
            onLog: (log) => {
              writeSseEvent(res, 'log', log);
            },
            onDelta: (text) => {
              writeSseEvent(res, 'delta', {
                messageId: activeAssistantMsgId,
                text,
              });
            },
            onStreamReset: ({ nextModel }) => {
              writeSseEvent(res, 'stream_reset', {
                messageId: activeAssistantMsgId,
                model: nextModel,
              });
            },
          },
        });

        writeSseEvent(res, 'done', result);
        res.end();
      } catch (err) {
        const appErr =
          err instanceof AiProviderError
            ? err
            : new AiProviderError(
                err instanceof Error
                  ? err.message
                  : 'Unable to complete your request. Please retry.',
                502,
                'AI_UPSTREAM_ERROR',
                true
              );

        logger.warn('Unified auto-routed chat orchestration failed', {
          conversationId: targetConv.id,
          organizationId: targetConv.organizationId,
          userId,
          code: appErr.code,
          message: appErr.message,
        });

        writeSseEvent(res, 'error', {
          code: appErr.code,
          message: appErr.message,
          retryable: appErr.retryable,
        });
        res.end();
      }
      return;
    }

    const { conversation, userMessage, historyBeforeTurn } =
      conversationStore.appendUserMessage({
        conversationId: req.params.conversationId,
        userId,
        content: req.body.content,
        attachments: attachmentMetadata,
      });

    const orgContext = buildOrgContext(conversation, userId);
    const provider = getActiveAiProvider();
    const assistantMessageId = `msg_${generateSecureToken(10)}`;

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    writeSseEvent(res, 'user_message', {
      conversation,
      userMessage,
      assistantMessageId,
      provider: provider.id,
      model: provider.defaultModel,
      executionMode: 'direct',
    });

    const startedAt = Date.now();
    let streamedText = '';
    let activeModel = provider.defaultModel;
    const marketingBusinessContext = conversation.scope === 'organization' && isMarketingRelatedPrompt(userMessage.content)
      ? getMarketingAiContext({organizationId:conversation.organizationId,userId})
      : '';
    const knowledgeHits =
      conversation.scope === 'organization' && userMessage.content.trim()
        ? knowledgeStore.retrieveForAiContext({
            organizationId: conversation.organizationId,
            userId,
            query: userMessage.content,
            limit: 4,
          })
        : [];

    try {
      const result = await provider.streamChat(
        {
          history: historyBeforeTurn.map((m) => ({
            role: m.role,
            content: m.content,
            attachmentSummary: m.attachmentSummary,
          })),
          userMessage: userMessage.content,
          attachments: preparedAttachments,
          knowledgeContext: knowledgeHits,
          businessContext: marketingBusinessContext,
          organizationContext: orgContext,
          userDisplayName: req.authUser?.displayName,
          onStreamReset: ({ nextModel }) => {
            streamedText = '';
            activeModel = nextModel;
            writeSseEvent(res, 'stream_reset', {
              messageId: assistantMessageId,
              model: nextModel,
            });
          },
        },
        (deltaText) => {
          streamedText += deltaText;
          writeSseEvent(res, 'delta', {
            messageId: assistantMessageId,
            text: deltaText,
          });
        },
        abortController.signal
      );

      const saved = conversationStore.saveAssistantMessage({
        conversationId: conversation.id,
        userId,
        messageId: assistantMessageId,
        content: result.text,
        provider: result.provider,
        model: result.model,
        status: 'completed',
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        citations: knowledgeHits,
      });

      const usageRecord = conversationStore.recordUsage({
        organizationId: conversation.organizationId,
        userId,
        conversationId: conversation.id,
        messageId: saved.assistantMessage.id,
        provider: result.provider,
        model: result.model,
        status: 'success',
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        latencyMs: result.latencyMs,
        module: 'ai_chat',
      });

      logger.info('AI workspace message completed', {
        conversationId: conversation.id,
        organizationId: conversation.organizationId,
        userId,
        provider: result.provider,
        model: result.model,
        totalTokens: result.usage.totalTokens,
        latencyMs: result.latencyMs,
      });

      writeSseEvent(res, 'done', {
        conversation: saved.conversation,
        userMessage,
        assistantMessage: saved.assistantMessage,
        usageRecord,
      });
      res.end();
    } catch (err) {
      const providerErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError(
              'Unable to generate AI response. Please retry.',
              502,
              'AI_UPSTREAM_ERROR',
              true
            );

      const latencyMs = Date.now() - startedAt;
      const savedError = conversationStore.saveAssistantMessage({
        conversationId: conversation.id,
        userId,
        messageId: assistantMessageId,
        content: streamedText,
        provider: provider.id,
        model: activeModel,
        status: 'error',
        errorMessage: providerErr.message,
      });

      const usageRecord = conversationStore.recordUsage({
        organizationId: conversation.organizationId,
        userId,
        conversationId: conversation.id,
        messageId: savedError.assistantMessage.id,
        provider: provider.id,
        model: activeModel,
        status: providerErr.code === 'AI_TIMEOUT' ? 'timeout' : 'error',
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs,
        module: 'ai_chat',
      });

      logger.warn('AI workspace message failed', {
        conversationId: conversation.id,
        organizationId: conversation.organizationId,
        userId,
        model: activeModel,
        code: providerErr.code,
        error: providerErr.message,
        latencyMs,
      });

      writeSseEvent(res, 'error', {
        code: providerErr.code,
        message: providerErr.message,
        retryable: providerErr.retryable,
        conversation: savedError.conversation,
        assistantMessage: savedError.assistantMessage,
        usageRecord,
      });
      res.end();
    }
  })
);

aiRouter.post(
  '/v1/ai/conversations/:conversationId/messages/:messageId/retry',
  aiMessageRateLimiter,
  asyncHandler(async (req: AuthRequest, res) => {
    const userId = req.authUser!.uid;
    const {
      conversation,
      targetUserMessage,
      historyBeforeTurn,
      replaceAssistantMessageId,
    } = conversationStore.prepareRetry(
      req.params.conversationId,
      req.params.messageId,
      userId
    );

    const orgContext = buildOrgContext(conversation, userId);
    if (conversation.scope === 'organization') {
      assertWithinUsageLimit(conversation.organizationId, 'aiRequests', {
        actorUserId: userId,
      });
      assertWithinUsageLimit(conversation.organizationId, 'aiTokens', {
        actorUserId: userId,
      });
    }
    const provider = getActiveAiProvider();

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    writeSseEvent(res, 'retry_started', {
      conversation,
      userMessage: targetUserMessage,
      assistantMessageId: replaceAssistantMessageId,
      provider: provider.id,
      model: provider.defaultModel,
    });

    const startedAt = Date.now();
    let streamedText = '';
    let activeModel = provider.defaultModel;

    const promptWithAttachmentContext =
      targetUserMessage.attachmentSummary && !targetUserMessage.content.includes(targetUserMessage.attachmentSummary)
        ? `${targetUserMessage.content}\n\n[Note: User originally attached ${targetUserMessage.attachmentSummary}]`.trim()
        : targetUserMessage.content;

    const marketingBusinessContext = conversation.scope === 'organization' && isMarketingRelatedPrompt(promptWithAttachmentContext)
      ? getMarketingAiContext({organizationId:conversation.organizationId,userId})
      : '';
    const knowledgeHits =
      conversation.scope === 'organization' && promptWithAttachmentContext.trim()
        ? knowledgeStore.retrieveForAiContext({
            organizationId: conversation.organizationId,
            userId,
            query: promptWithAttachmentContext,
            limit: 4,
          })
        : [];

    try {
      const result = await provider.streamChat(
        {
          history: historyBeforeTurn.map((m) => ({
            role: m.role,
            content: m.content,
            attachmentSummary: m.attachmentSummary,
          })),
          userMessage: promptWithAttachmentContext,
          knowledgeContext: knowledgeHits,
          businessContext: marketingBusinessContext,
          organizationContext: orgContext,
          userDisplayName: req.authUser?.displayName,
          onStreamReset: ({ nextModel }) => {
            streamedText = '';
            activeModel = nextModel;
            writeSseEvent(res, 'stream_reset', {
              messageId: replaceAssistantMessageId,
              model: nextModel,
            });
          },
        },
        (deltaText) => {
          streamedText += deltaText;
          writeSseEvent(res, 'delta', {
            messageId: replaceAssistantMessageId,
            text: deltaText,
          });
        },
        abortController.signal
      );

      const saved = conversationStore.saveAssistantMessage({
        conversationId: conversation.id,
        userId,
        messageId: replaceAssistantMessageId,
        content: result.text,
        provider: result.provider,
        model: result.model,
        status: 'completed',
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        citations: knowledgeHits,
      });

      const usageRecord = conversationStore.recordUsage({
        organizationId: conversation.organizationId,
        userId,
        conversationId: conversation.id,
        messageId: saved.assistantMessage.id,
        provider: result.provider,
        model: result.model,
        status: 'success',
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        latencyMs: result.latencyMs,
        module: 'ai_chat',
      });

      writeSseEvent(res, 'done', {
        conversation: saved.conversation,
        userMessage: targetUserMessage,
        assistantMessage: saved.assistantMessage,
        usageRecord,
      });
      res.end();
    } catch (err) {
      const providerErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError(
              'Unable to retry AI response right now. Please try again.',
              502,
              'AI_UPSTREAM_ERROR',
              true
            );

      const latencyMs = Date.now() - startedAt;
      const savedError = conversationStore.saveAssistantMessage({
        conversationId: conversation.id,
        userId,
        messageId: replaceAssistantMessageId,
        content: streamedText,
        provider: provider.id,
        model: activeModel,
        status: 'error',
        errorMessage: providerErr.message,
      });

      const usageRecord = conversationStore.recordUsage({
        organizationId: conversation.organizationId,
        userId,
        conversationId: conversation.id,
        messageId: savedError.assistantMessage.id,
        provider: provider.id,
        model: activeModel,
        status: providerErr.code === 'AI_TIMEOUT' ? 'timeout' : 'error',
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs,
        module: 'ai_chat',
      });

      writeSseEvent(res, 'error', {
        code: providerErr.code,
        message: providerErr.message,
        retryable: providerErr.retryable,
        conversation: savedError.conversation,
        assistantMessage: savedError.assistantMessage,
        usageRecord,
      });
      res.end();
    }
  })
);

aiRouter.patch(
  '/v1/ai/conversations/:conversationId/messages/:messageId/feedback',
  validateBody(feedbackSchema),
  (req: AuthRequest, res) => {
    const message = conversationStore.setMessageFeedback(
      req.params.conversationId,
      req.params.messageId,
      req.authUser!.uid,
      req.body.feedback
    );
    res.status(200).json({ message });
  }
);
