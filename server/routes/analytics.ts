import { Router, type Response } from 'express';
import {
  activityFeedQuerySchema,
  analyticsDateFilterSchema,
  analyticsExportQuerySchema,
  analyticsUsageQuerySchema,
  securityAuditQuerySchema,
} from '../lib/analytics/types.ts';
import { ValidationError } from '../lib/errors.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  generateAnalyticsExportService,
  getAnalyticsOverview,
  getOperationalActivityService,
  getSecurityAuditService,
  listUsageEventsService,
} from '../services/analyticsService.ts';
import { teamStore } from '../services/teamStore.ts';

export const analyticsRouter = Router();

const analyticsReadLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  keyPrefix: 'analytics-read',
});

const analyticsExportLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'analytics-export',
});

function parseQuery<T>(
  schema: {
    safeParse: (input: unknown) => {
      success: boolean;
      data?: T;
      error?: { issues: Array<{ path: PropertyKey[]; message: string }> };
    };
  },
  query: unknown
): T {
  const parsed = schema.safeParse(query);
  if (!parsed.success || parsed.data === undefined) {
    throw new ValidationError(
      'Invalid analytics query parameters.',
      parsed.error?.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.message,
      }))
    );
  }
  return parsed.data;
}

function syncCallerIdentity(req: AuthRequest): void {
  if (!req.authUser) return;
  teamStore.recordUserIdentity({
    userId: req.authUser.uid,
    email: req.authUser.email,
    displayName: req.authUser.displayName,
  });
}

analyticsRouter.use('/v1/analytics', requireAuth, requireVerifiedEmail);
analyticsRouter.use('/v1/activity', requireAuth, requireVerifiedEmail);

analyticsRouter.get(
  '/v1/analytics/overview',
  analyticsReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseQuery(analyticsDateFilterSchema, req.query);
    const overview = getAnalyticsOverview({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      preset: q.preset,
      startDate: q.startDate,
      endDate: q.endDate,
    });
    res.status(200).json(overview);
  }
);

analyticsRouter.get(
  '/v1/analytics/usage',
  analyticsReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseQuery(analyticsUsageQuerySchema, req.query);
    const result = listUsageEventsService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      preset: q.preset,
      startDate: q.startDate,
      endDate: q.endDate,
      module: q.module,
      status: q.status,
      q: q.q,
      page: q.page,
      limit: q.limit,
    });
    res.status(200).json(result);
  }
);

analyticsRouter.get(
  '/v1/activity',
  analyticsReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseQuery(activityFeedQuerySchema, req.query);
    const feed = getOperationalActivityService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      preset: q.preset,
      startDate: q.startDate,
      endDate: q.endDate,
      category: q.category,
      status: q.status,
      actorUserId: q.actorUserId,
      q: q.q,
      page: q.page,
      limit: q.limit,
    });
    res.status(200).json(feed);
  }
);

analyticsRouter.get(
  '/v1/analytics/audit',
  analyticsReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseQuery(securityAuditQuerySchema, req.query);
    const feed = getSecurityAuditService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      preset: q.preset,
      startDate: q.startDate,
      endDate: q.endDate,
      category: q.category,
      severity: q.severity,
      actorUserId: q.actorUserId,
      q: q.q,
      page: q.page,
      limit: q.limit,
    });
    res.status(200).json(feed);
  }
);

analyticsRouter.get(
  '/v1/analytics/export',
  analyticsExportLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseQuery(analyticsExportQuerySchema, req.query);
    const report = generateAnalyticsExportService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      format: q.format,
      scope: q.scope,
      preset: q.preset,
      startDate: q.startDate,
      endDate: q.endDate,
      q: q.q,
      category: q.category,
    });

    res.setHeader('Content-Type', report.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${report.fileName.replace(/"/g, '')}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(report.content);
  }
);
