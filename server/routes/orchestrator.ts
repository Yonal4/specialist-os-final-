import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { generateSecureToken } from '../lib/crypto.ts';
import { ValidationError } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import { AiProviderError, type AiAttachmentInput } from '../lib/ai/types.ts';
import { getOrchestratorCapabilities } from '../lib/orchestrator/registry.ts';
import type { OrchestrationTaskStatus } from '../lib/orchestrator/types.ts';
import {
  getWorkspaceAccessToken,
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { assertWithinUsageLimit } from '../services/billingUsageService.ts';
import {
  decideOrchestratorEscalation,
  retryOrchestrationTask,
  runOrchestrationTask,
} from '../services/orchestratorEngine.ts';
import { orchestratorStore } from '../services/orchestratorStore.ts';

export const orchestratorRouter = Router();

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 4 * 1024 * 1024;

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

const orchestratorRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'ai-orchestrator',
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
      'Unsupported attachment file type.'
    ),
  sizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
  base64Data: z.string().min(1).max(4 * 1024 * 1024),
});

const runOrchestratorSchema = z
  .object({
    organizationId: z.string().trim().max(128).optional(),
    conversationId: z.string().trim().max(128).optional(),
    prompt: z.string().trim().max(16000).default(''),
    attachments: z.array(attachmentSchema).max(4).default([]),
    stream: z.boolean().optional(),
  })
  .refine(
    (data) => data.prompt.length > 0 || data.attachments.length > 0,
    'Please provide a task request or attach a file.'
  );

const decisionSchema = z.object({
  decision: z.enum(['approve', 'decline']),
  decisionNote: z.string().trim().max(500).optional(),
});

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function writeSseEvent(res: Response, eventName: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

orchestratorRouter.use('/v1/orchestrator', requireAuth, requireVerifiedEmail);

orchestratorRouter.get('/v1/orchestrator/capabilities', (_req, res) => {
  res.status(200).json(getOrchestratorCapabilities());
});

orchestratorRouter.get('/v1/orchestrator/tasks', (req: AuthRequest, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : undefined;
  const conversationId =
    typeof req.query.conversationId === 'string'
      ? req.query.conversationId
      : undefined;
  const status =
    typeof req.query.status === 'string'
      ? (req.query.status as OrchestrationTaskStatus)
      : undefined;
  const includeOrgEscalations = req.query.includeOrgEscalations === 'true';

  const tasks = orchestratorStore.listTasks({
    userId: req.authUser!.uid,
    organizationId,
    conversationId,
    status,
    includeOrgEscalations,
  });

  res.status(200).json({ tasks });
});

orchestratorRouter.get('/v1/orchestrator/tasks/:taskId', (req: AuthRequest, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : undefined;
  const taskId = Array.isArray(req.params.taskId)
    ? req.params.taskId[0]
    : req.params.taskId;

  const bundle = orchestratorStore.getTaskBundle(taskId, req.authUser!.uid, {
    allowReviewer: true,
    expectedOrganizationId: organizationId,
  });

  res.status(200).json(bundle);
});

orchestratorRouter.post(
  '/v1/orchestrator/run',
  orchestratorRateLimiter,
  validateBody(runOrchestratorSchema),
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

    const totalBytes = preparedAttachments.reduce((sum, a) => sum + a.sizeBytes, 0);
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new ValidationError(
        'Combined attachments exceed the 4 MB per-request limit.'
      );
    }

    const wantsStream =
      Boolean(req.body.stream) ||
      (req.header('accept') || '').includes('text/event-stream');

    const googleAccessToken = getWorkspaceAccessToken(req);

    const resolvedScope = orchestratorStore.resolveScope(
      userId,
      req.body.organizationId,
      'orchestrator:run'
    );
    if (resolvedScope.scope === 'organization') {
      assertWithinUsageLimit(resolvedScope.organizationId, 'aiRequests', {
        actorUserId: userId,
      });
      assertWithinUsageLimit(resolvedScope.organizationId, 'aiTokens', {
        actorUserId: userId,
      });
    }

    if (!wantsStream) {
      const result = await runOrchestrationTask({
        userId,
        userEmail: req.authUser!.email,
        userDisplayName: req.authUser?.displayName,
        organizationId: req.body.organizationId,
        conversationId: req.body.conversationId,
        prompt: req.body.prompt,
        attachments: preparedAttachments,
        googleAccessToken,
      });

      res.status(200).json(result);
      return;
    }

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

    try {
      const result = await runOrchestrationTask({
        userId,
        userEmail: req.authUser!.email,
        userDisplayName: req.authUser?.displayName,
        organizationId: req.body.organizationId,
        conversationId: req.body.conversationId,
        prompt: req.body.prompt,
        attachments: preparedAttachments,
        googleAccessToken,
        abortSignal: abortController.signal,
        callbacks: {
          onConversationStart: (payload) => {
            activeAssistantMsgId = payload.assistantMessageId;
            writeSseEvent(res, 'user_message', payload);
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
                : 'Orchestration failed. Please retry.',
              502,
              'AI_UPSTREAM_ERROR',
              true
            );

      logger.warn('AI Orchestrator stream failed', {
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
  })
);

orchestratorRouter.post(
  '/v1/orchestrator/tasks/:taskId/retry',
  orchestratorRateLimiter,
  asyncHandler(async (req: AuthRequest, res) => {
    const taskId = Array.isArray(req.params.taskId)
      ? req.params.taskId[0]
      : req.params.taskId;
    const googleAccessToken = getWorkspaceAccessToken(req);

    const bundle = await retryOrchestrationTask({
      taskId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email,
      userDisplayName: req.authUser?.displayName,
      googleAccessToken,
    });

    res.status(200).json(bundle);
  })
);

orchestratorRouter.post(
  '/v1/orchestrator/tasks/:taskId/decision',
  orchestratorRateLimiter,
  validateBody(decisionSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const taskId = Array.isArray(req.params.taskId)
      ? req.params.taskId[0]
      : req.params.taskId;
    const { decision, decisionNote } = req.body as z.infer<typeof decisionSchema>;
    const googleAccessToken = getWorkspaceAccessToken(req);

    const bundle = await decideOrchestratorEscalation({
      taskId,
      reviewerUserId: req.authUser!.uid,
      decision,
      decisionNote,
      googleAccessToken,
    });

    res.status(200).json(bundle);
  })
);
