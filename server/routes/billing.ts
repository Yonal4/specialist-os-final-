import { Router, type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import {
  billingOrgQuerySchema,
  cancelSubscriptionSchema,
  changePlanSchema,
  checkoutSessionSchema,
  portalSessionSchema,
  reactivateSubscriptionSchema,
  syncBillingSchema,
} from '../lib/billing/types.ts';
import { ValidationError } from '../lib/errors.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  cancelSubscriptionService,
  changeSubscriptionPlanService,
  createBillingPortalSessionService,
  createCheckoutSessionService,
  getBillingOverviewService,
  handleStripeWebhookService,
  reactivateSubscriptionService,
  syncBillingService,
} from '../services/billingService.ts';
import { teamStore } from '../services/teamStore.ts';

export const billingRouter = Router();

const billingReadLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
  keyPrefix: 'billing-read',
});

const billingMutationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'billing-mutate',
});

const billingWebhookLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 180,
  keyPrefix: 'billing-webhook',
});

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function syncCallerIdentity(req: AuthRequest): void {
  if (!req.authUser) return;
  teamStore.recordUserIdentity({
    userId: req.authUser.uid,
    email: req.authUser.email,
    displayName: req.authUser.displayName,
  });
}

// Public webhook endpoint (authenticated via Stripe-Signature HMAC over raw bytes)
billingRouter.post(
  '/v1/billing/webhook',
  billingWebhookLimiter,
  asyncHandler(async (req: Request & { rawBody?: Buffer }, res: Response) => {
    const signature = req.header('stripe-signature') || '';
    const rawBody =
      req.rawBody && Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : Buffer.from(
            typeof req.body === 'string'
              ? req.body
              : JSON.stringify(req.body || {}),
            'utf8'
          );

    const result = await handleStripeWebhookService(rawBody, signature);
    res.status(200).json(result);
  })
);

billingRouter.use('/v1/billing', requireAuth, requireVerifiedEmail);

billingRouter.get(
  '/v1/billing/overview',
  billingReadLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const parsed = billingOrgQuerySchema.safeParse({
      organizationId: req.query.organizationId,
    });
    if (!parsed.success) {
      throw new ValidationError('organizationId query parameter is required.');
    }

    const overview = getBillingOverviewService({
      organizationId: parsed.data.organizationId,
      userId: req.authUser!.uid,
    });
    res.status(200).json(overview);
  }
);

billingRouter.post(
  '/v1/billing/checkout-session',
  billingMutationLimiter,
  validateBody(checkoutSessionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof checkoutSessionSchema>;
    const session = await createCheckoutSessionService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || '',
      plan: body.plan,
      billingInterval: body.billingInterval,
      successPath: body.successPath,
      cancelPath: body.cancelPath,
    });
    res.status(200).json(session);
  })
);

billingRouter.post(
  '/v1/billing/portal-session',
  billingMutationLimiter,
  validateBody(portalSessionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof portalSessionSchema>;
    const portal = await createBillingPortalSessionService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || '',
      returnPath: body.returnPath,
    });
    res.status(200).json(portal);
  })
);

billingRouter.post(
  '/v1/billing/sync',
  billingMutationLimiter,
  validateBody(syncBillingSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof syncBillingSchema>;
    const result = await syncBillingService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || '',
      checkoutSessionId: body.checkoutSessionId,
    });
    res.status(200).json(result);
  })
);

billingRouter.post(
  '/v1/billing/change-plan',
  billingMutationLimiter,
  validateBody(changePlanSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof changePlanSchema>;
    const result = await changeSubscriptionPlanService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || '',
      targetPlan: body.targetPlan,
      billingInterval: body.billingInterval,
    });
    res.status(200).json(result);
  })
);

billingRouter.post(
  '/v1/billing/cancel',
  billingMutationLimiter,
  validateBody(cancelSubscriptionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof cancelSubscriptionSchema>;
    const overview = await cancelSubscriptionService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || '',
      reason: body.reason,
    });
    res.status(200).json({ overview });
  })
);

billingRouter.post(
  '/v1/billing/reactivate',
  billingMutationLimiter,
  validateBody(reactivateSubscriptionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof reactivateSubscriptionSchema>;
    const overview = await reactivateSubscriptionService({
      organizationId: body.organizationId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email || '',
    });
    res.status(200).json({ overview });
  })
);
