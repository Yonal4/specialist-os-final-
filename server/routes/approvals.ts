import { Router, type NextFunction, type Response } from 'express';
import type { z } from 'zod';
import {
  assignApprovalSchema,
  commentApprovalSchema,
  createApprovalSchema,
  decisionApprovalSchema,
  markNotificationsReadSchema,
  resubmitApprovalSchema,
  type ApprovalSourceType,
  type ApprovalStatus,
} from '../lib/approvals/types.ts';
import { ValidationError } from '../lib/errors.ts';
import {
  getWorkspaceAccessToken,
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  addApprovalCommentService,
  assignApprovalReviewerService,
  buildApprovalOverview,
  createApprovalRequestService,
  decideApprovalRequestService,
  getApprovalDetailService,
  listApprovalNotificationsService,
  markApprovalNotificationsReadService,
  resubmitApprovalAfterChangesService,
} from '../services/approvalService.ts';

export const approvalsRouter = Router();

const approvalsRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
  keyPrefix: 'human-approvals',
});

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function getOrgIdQuery(req: AuthRequest): string {
  const raw =
    typeof req.query.organizationId === 'string' ? req.query.organizationId.trim() : '';
  if (!raw) {
    throw new ValidationError('organizationId query parameter is required.');
  }
  return raw;
}

function getParam(val: string | string[]): string {
  return Array.isArray(val) ? val[0] || '' : val || '';
}

approvalsRouter.use('/v1/approvals', requireAuth, requireVerifiedEmail);

approvalsRouter.get('/v1/approvals/overview', (req: AuthRequest, res: Response) => {
  const organizationId = getOrgIdQuery(req);
  const status =
    typeof req.query.status === 'string' && req.query.status.trim()
      ? (req.query.status.trim() as ApprovalStatus)
      : undefined;
  const sourceType =
    typeof req.query.sourceType === 'string' && req.query.sourceType.trim()
      ? (req.query.sourceType.trim() as ApprovalSourceType)
      : undefined;

  const result = buildApprovalOverview({
    organizationId,
    userId: req.authUser!.uid,
    status,
    sourceType,
  });

  res.status(200).json(result);
});

approvalsRouter.get(
  '/v1/approvals/notifications/list',
  (req: AuthRequest, res: Response) => {
    const organizationId = getOrgIdQuery(req);
    const result = listApprovalNotificationsService({
      organizationId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  }
);

approvalsRouter.post(
  '/v1/approvals/notifications/read',
  approvalsRateLimiter,
  validateBody(markNotificationsReadSchema),
  (req: AuthRequest, res: Response) => {
    const body = req.body as z.infer<typeof markNotificationsReadSchema>;
    const result = markApprovalNotificationsReadService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      notificationId: body.notificationId,
      markAll: body.markAll,
    });
    res.status(200).json(result);
  }
);

approvalsRouter.post(
  '/v1/approvals',
  approvalsRateLimiter,
  validateBody(createApprovalSchema),
  (req: AuthRequest, res: Response) => {
    const body = req.body as z.infer<typeof createApprovalSchema>;
    const result = createApprovalRequestService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email,
      sourceType: body.sourceType,
      sourceTaskId: body.sourceTaskId,
      sourceStepId: body.sourceStepId,
      sourceDocumentId: body.sourceDocumentId,
      sourceExecutionId: body.sourceExecutionId,
      sourceIntegrationApprovalId: body.sourceIntegrationApprovalId,
      sourceWorkflowRunId: body.sourceWorkflowRunId,
      title: body.title,
      actionSummary: body.actionSummary,
      riskLevel: body.riskLevel,
      requiredReviewerRole: body.requiredReviewerRole,
      assignedReviewerId: body.assignedReviewerId,
      aiConfidenceScore: body.aiConfidenceScore,
      uncertaintyLevel: body.uncertaintyLevel,
      aiExplanation: body.aiExplanation,
      originalPreview: body.originalPreview,
      proposedPreview: body.proposedPreview,
      supportingReferences: body.supportingReferences,
    });
    res.status(201).json(result);
  }
);

approvalsRouter.get('/v1/approvals/:approvalId', (req: AuthRequest, res: Response) => {
  const organizationId = getOrgIdQuery(req);
  const approvalId = getParam(req.params.approvalId);
  const result = getApprovalDetailService({
    organizationId,
    approvalId,
    userId: req.authUser!.uid,
  });
  res.status(200).json(result);
});

approvalsRouter.post(
  '/v1/approvals/:approvalId/assign',
  approvalsRateLimiter,
  validateBody(assignApprovalSchema),
  (req: AuthRequest, res: Response) => {
    const approvalId = getParam(req.params.approvalId);
    const body = req.body as z.infer<typeof assignApprovalSchema>;
    const result = assignApprovalReviewerService({
      organizationId: body.organizationId,
      approvalId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      assignedReviewerId: body.assignedReviewerId,
      note: body.note,
    });
    res.status(200).json(result);
  }
);

approvalsRouter.post(
  '/v1/approvals/:approvalId/decision',
  approvalsRateLimiter,
  validateBody(decisionApprovalSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const approvalId = getParam(req.params.approvalId);
    const body = req.body as z.infer<typeof decisionApprovalSchema>;
    const googleAccessToken = getWorkspaceAccessToken(req);

    const result = await decideApprovalRequestService({
      organizationId: body.organizationId,
      approvalId,
      reviewerUserId: req.authUser!.uid,
      reviewerName: req.authUser!.displayName || req.authUser!.email,
      reviewerEmail: req.authUser!.email,
      decision: body.decision,
      note: body.note,
      googleAccessToken,
    });
    res.status(200).json(result);
  })
);

approvalsRouter.post(
  '/v1/approvals/:approvalId/resubmit',
  approvalsRateLimiter,
  validateBody(resubmitApprovalSchema),
  (req: AuthRequest, res: Response) => {
    const approvalId = getParam(req.params.approvalId);
    const body = req.body as z.infer<typeof resubmitApprovalSchema>;
    const result = resubmitApprovalAfterChangesService({
      organizationId: body.organizationId,
      approvalId,
      userId: req.authUser!.uid,
      userName: req.authUser!.displayName || req.authUser!.email,
      userEmail: req.authUser!.email,
      actionSummary: body.actionSummary,
      proposedPreview: body.proposedPreview,
      note: body.note,
    });
    res.status(200).json(result);
  }
);

approvalsRouter.post(
  '/v1/approvals/:approvalId/comments',
  approvalsRateLimiter,
  validateBody(commentApprovalSchema),
  (req: AuthRequest, res: Response) => {
    const approvalId = getParam(req.params.approvalId);
    const body = req.body as z.infer<typeof commentApprovalSchema>;
    const result = addApprovalCommentService({
      organizationId: body.organizationId,
      approvalId,
      userId: req.authUser!.uid,
      userName: req.authUser!.displayName || req.authUser!.email,
      userEmail: req.authUser!.email,
      body: body.body,
    });
    res.status(201).json(result);
  }
);
