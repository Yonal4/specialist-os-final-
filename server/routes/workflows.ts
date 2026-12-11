import { Router, type NextFunction, type Response } from 'express';
import type { z } from 'zod';
import { ValidationError } from '../lib/errors.ts';
import {
  createWorkflowSchema,
  restoreWorkflowVersionSchema,
  runActionSchema,
  triggerWorkflowRunSchema,
  updateWorkflowSchema,
  type WorkflowRunStatus,
} from '../lib/workflows/types.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  cancelWorkflowRunService,
  pauseWorkflowRunService,
  resumeWorkflowRunService,
  retryWorkflowRunService,
  triggerWorkflowRunService,
} from '../services/workflowEngine.ts';
import {
  buildWorkflowOverviewService,
  createWorkflowService,
  deleteWorkflowService,
  duplicateWorkflowService,
  getWorkflowDetailService,
  getWorkflowRunDetailService,
  listWorkflowRunsService,
  restoreWorkflowVersionService,
  updateWorkflowService,
} from '../services/workflowService.ts';

export const workflowsRouter = Router();

const workflowsRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
  keyPrefix: 'workflow-engine',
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
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId.trim()
      : '';
  if (!raw) {
    throw new ValidationError('organizationId query parameter is required.');
  }
  return raw;
}

function getParam(val: string | string[]): string {
  return Array.isArray(val) ? val[0] || '' : val || '';
}

workflowsRouter.use('/v1/workflows', requireAuth, requireVerifiedEmail);

workflowsRouter.get(
  '/v1/workflows/overview',
  (req: AuthRequest, res: Response) => {
    const organizationId = getOrgIdQuery(req);
    const overview = buildWorkflowOverviewService({
      organizationId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(overview);
  }
);

workflowsRouter.post(
  '/v1/workflows',
  workflowsRateLimiter,
  validateBody(createWorkflowSchema),
  (req: AuthRequest, res: Response) => {
    const body = req.body as z.infer<typeof createWorkflowSchema>;
    const created = createWorkflowService({
      ...body,
      userId: req.authUser!.uid,
    });
    res.status(201).json(created);
  }
);

workflowsRouter.get('/v1/workflows/runs', (req: AuthRequest, res: Response) => {
  const organizationId = getOrgIdQuery(req);
  const workflowId =
    typeof req.query.workflowId === 'string' && req.query.workflowId.trim()
      ? req.query.workflowId.trim()
      : undefined;
  const status =
    typeof req.query.status === 'string' && req.query.status.trim()
      ? (req.query.status.trim() as WorkflowRunStatus)
      : undefined;
  const result = listWorkflowRunsService({
    organizationId,
    userId: req.authUser!.uid,
    workflowId,
    status,
  });
  res.status(200).json(result);
});

workflowsRouter.get(
  '/v1/workflows/runs/:runId',
  (req: AuthRequest, res: Response) => {
    const organizationId = getOrgIdQuery(req);
    const runId = getParam(req.params.runId);
    const detail = getWorkflowRunDetailService({
      organizationId,
      runId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(detail);
  }
);

workflowsRouter.post(
  '/v1/workflows/runs/:runId/pause',
  workflowsRateLimiter,
  validateBody(runActionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const runId = getParam(req.params.runId);
    const body = req.body as z.infer<typeof runActionSchema>;
    const result = await pauseWorkflowRunService({
      organizationId: body.organizationId,
      runId,
      userId: req.authUser!.uid,
      note: body.note,
    });
    res.status(200).json(result);
  })
);

workflowsRouter.post(
  '/v1/workflows/runs/:runId/resume',
  workflowsRateLimiter,
  validateBody(runActionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const runId = getParam(req.params.runId);
    const body = req.body as z.infer<typeof runActionSchema>;
    const result = await resumeWorkflowRunService({
      organizationId: body.organizationId,
      runId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || req.authUser!.uid,
      note: body.note,
      executionMode: body.executionMode,
    });
    res.status(200).json(result);
  })
);

workflowsRouter.post(
  '/v1/workflows/runs/:runId/retry',
  workflowsRateLimiter,
  validateBody(runActionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const runId = getParam(req.params.runId);
    const body = req.body as z.infer<typeof runActionSchema>;
    const result = await retryWorkflowRunService({
      organizationId: body.organizationId,
      runId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || req.authUser!.uid,
      note: body.note,
      executionMode: body.executionMode,
    });
    res.status(200).json(result);
  })
);

workflowsRouter.post(
  '/v1/workflows/runs/:runId/cancel',
  workflowsRateLimiter,
  validateBody(runActionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const runId = getParam(req.params.runId);
    const body = req.body as z.infer<typeof runActionSchema>;
    const result = await cancelWorkflowRunService({
      organizationId: body.organizationId,
      runId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || req.authUser!.uid,
      note: body.note,
    });
    res.status(200).json(result);
  })
);

workflowsRouter.get(
  '/v1/workflows/:workflowId',
  (req: AuthRequest, res: Response) => {
    const organizationId = getOrgIdQuery(req);
    const workflowId = getParam(req.params.workflowId);
    const detail = getWorkflowDetailService({
      organizationId,
      workflowId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(detail);
  }
);

workflowsRouter.patch(
  '/v1/workflows/:workflowId',
  workflowsRateLimiter,
  validateBody(updateWorkflowSchema),
  (req: AuthRequest, res: Response) => {
    const workflowId = getParam(req.params.workflowId);
    const body = req.body as z.infer<typeof updateWorkflowSchema>;
    const updated = updateWorkflowService({
      ...body,
      workflowId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(updated);
  }
);

workflowsRouter.post(
  '/v1/workflows/:workflowId/duplicate',
  workflowsRateLimiter,
  (req: AuthRequest, res: Response) => {
    const workflowId = getParam(req.params.workflowId);
    const organizationId =
      (typeof req.body?.organizationId === 'string' &&
        req.body.organizationId.trim()) ||
      getOrgIdQuery(req);
    const duplicated = duplicateWorkflowService({
      organizationId,
      workflowId,
      userId: req.authUser!.uid,
    });
    res.status(201).json(duplicated);
  }
);

workflowsRouter.post(
  '/v1/workflows/:workflowId/versions/:versionId/restore',
  workflowsRateLimiter,
  validateBody(restoreWorkflowVersionSchema),
  (req: AuthRequest, res: Response) => {
    const workflowId = getParam(req.params.workflowId);
    const versionId = getParam(req.params.versionId);
    const body = req.body as z.infer<typeof restoreWorkflowVersionSchema>;
    const restored = restoreWorkflowVersionService({
      organizationId: body.organizationId,
      workflowId,
      versionId,
      userId: req.authUser!.uid,
      changeNote: body.changeNote,
    });
    res.status(200).json(restored);
  }
);

workflowsRouter.delete(
  '/v1/workflows/:workflowId',
  workflowsRateLimiter,
  (req: AuthRequest, res: Response) => {
    const organizationId = getOrgIdQuery(req);
    const workflowId = getParam(req.params.workflowId);
    const result = deleteWorkflowService({
      organizationId,
      workflowId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  }
);

workflowsRouter.post(
  '/v1/workflows/:workflowId/trigger',
  workflowsRateLimiter,
  validateBody(triggerWorkflowRunSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const workflowId = getParam(req.params.workflowId);
    const body = req.body as z.infer<typeof triggerWorkflowRunSchema>;
    const result = await triggerWorkflowRunService({
      organizationId: body.organizationId,
      workflowId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || req.authUser!.uid,
      triggerSource: body.triggerSource,
      idempotencyKey: body.idempotencyKey,
      input: body.input,
      executionMode: body.executionMode,
    });
    res.status(201).json(result);
  })
);
