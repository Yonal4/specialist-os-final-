import { Router, type Response } from 'express';
import { ValidationError } from '../lib/errors.ts';
import { salesOrgQuerySchema } from '../lib/sales/types.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  getSalesArchitectureService,
  getSalesOverviewService,
  getSalesPipelineService,
  getSalesReportsService,
  listSalesCustomersService,
  listSalesFollowUpsService,
  listSalesLeadsService,
  listSalesThreadsService,
} from '../services/salesService.ts';
import { teamStore } from '../services/teamStore.ts';

export const salesRouter = Router();

const salesReadLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  keyPrefix: 'sales-read',
});

function parseSalesQuery<T>(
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
      'Invalid Sales & Customers query parameters.',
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

salesRouter.use('/v1/sales', requireAuth, requireVerifiedEmail);

salesRouter.get(
  '/v1/sales/architecture',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = getSalesArchitectureService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  }
);

salesRouter.get(
  '/v1/sales/overview',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = getSalesOverviewService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  }
);

salesRouter.get(
  '/v1/sales/customers',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = listSalesCustomersService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      q: q.q,
      status: q.status,
    });
    res.status(200).json(result);
  }
);

salesRouter.get(
  '/v1/sales/leads',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = listSalesLeadsService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      q: q.q,
      status: q.status,
    });
    res.status(200).json(result);
  }
);

salesRouter.get(
  '/v1/sales/pipeline',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = getSalesPipelineService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      q: q.q,
      status: q.status,
    });
    res.status(200).json(result);
  }
);

salesRouter.get(
  '/v1/sales/messages',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = listSalesThreadsService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      q: q.q,
      status: q.status,
    });
    res.status(200).json(result);
  }
);

salesRouter.get(
  '/v1/sales/follow-ups',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = listSalesFollowUpsService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
      q: q.q,
      status: q.status,
    });
    res.status(200).json(result);
  }
);

salesRouter.get(
  '/v1/sales/reports',
  salesReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const q = parseSalesQuery(salesOrgQuerySchema, req.query);
    const result = getSalesReportsService({
      organizationId: q.organizationId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(result);
  }
);
