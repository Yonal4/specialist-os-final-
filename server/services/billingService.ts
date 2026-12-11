import {
  PLAN_COMPARISON_ROWS,
  getEffectiveLimitPlan,
  getPlanDefinition,
  getStripeConfigurationStatus,
  getStripePriceIdForPlan,
  listBillingPlanDefinitions,
  resolvePlanFromStripePriceId,
} from '../lib/billing/plans.ts';
import type {
  PaymentProvider,
  VerifiedStripeInvoice,
  VerifiedStripeSubscription,
} from '../lib/billing/provider.ts';
import { getPaymentProvider } from '../lib/billing/stripeProvider.ts';
import {
  buildSafeAppReturnUrl,
  type BillingInterval,
  type BillingInvoiceStatus,
  type BillingOverviewResponse,
  type OrganizationSubscriptionRecord,
  type PaymentMethodSummary,
  type PlanId,
  type SubscriptionStatus,
} from '../lib/billing/types.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  TenantIsolationError,
  ValidationError,
} from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import type { OrganizationRole } from '../lib/tenant.ts';
import { analyticsStore } from './analyticsStore.ts';
import { billingStore } from './billingStore.ts';
import { getOrganizationBillingUsage } from './billingUsageService.ts';
import { organizationStore } from './organizationStore.ts';
import { teamStore } from './teamStore.ts';

function toIsoFromUnix(seconds: unknown): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  return new Date(seconds * 1000).toISOString();
}

function normalizeWebhookSubscriptionStatus(raw: unknown): SubscriptionStatus {
  switch (raw) {
    case 'active':
    case 'trialing':
    case 'past_due':
    case 'canceled':
    case 'incomplete':
    case 'unpaid':
    case 'paused':
      return raw;
    case 'incomplete_expired':
      return 'canceled';
    default:
      return 'incomplete';
  }
}

function normalizeWebhookInvoiceStatus(raw: unknown): BillingInvoiceStatus {
  switch (raw) {
    case 'draft':
    case 'open':
    case 'paid':
    case 'void':
    case 'uncollectible':
      return raw;
    default:
      return 'open';
  }
}

function applyVerifiedSubscriptionToStore(params: {
  organizationId: string;
  verified: VerifiedStripeSubscription;
  fallbackPlan?: PlanId;
  fallbackInterval?: BillingInterval;
}): OrganizationSubscriptionRecord {
  const existing = billingStore.getOrInitializeSubscription(params.organizationId);
  const resolvedPlan: PlanId =
    params.verified.plan || params.fallbackPlan || existing.plan;
  const resolvedInterval: BillingInterval =
    params.verified.billingInterval ||
    params.fallbackInterval ||
    existing.billingInterval;

  const nextEffectivePlan = getEffectiveLimitPlan(
    resolvedPlan,
    params.verified.status
  );

  const pastDueSince =
    params.verified.status === 'past_due'
      ? existing.pastDueSince || new Date().toISOString()
      : params.verified.status === 'active' || params.verified.status === 'trialing'
        ? ''
        : existing.pastDueSince;

  const latestPaymentError =
    params.verified.status === 'active' || params.verified.status === 'trialing'
      ? ''
      : existing.latestPaymentError;

  const updated = billingStore.updateSubscription(params.organizationId, {
    plan:
      params.verified.status === 'canceled' && !params.verified.cancelAtPeriodEnd
        ? 'starter'
        : resolvedPlan,
    effectiveLimitPlan:
      params.verified.status === 'canceled' && !params.verified.cancelAtPeriodEnd
        ? 'starter'
        : nextEffectivePlan,
    billingInterval: resolvedInterval,
    status: params.verified.status,
    provider: 'stripe',
    stripeCustomerId:
      params.verified.stripeCustomerId || existing.stripeCustomerId,
    stripeSubscriptionId: params.verified.stripeSubscriptionId,
    stripePriceId: params.verified.stripePriceId || existing.stripePriceId,
    currentPeriodStart:
      params.verified.currentPeriodStart || existing.currentPeriodStart,
    currentPeriodEnd:
      params.verified.currentPeriodEnd || existing.currentPeriodEnd,
    cancelAtPeriodEnd: params.verified.cancelAtPeriodEnd,
    canceledAt: params.verified.canceledAt || existing.canceledAt,
    pastDueSince,
    latestPaymentError,
    defaultPaymentMethod:
      params.verified.defaultPaymentMethod !== undefined
        ? params.verified.defaultPaymentMethod
        : existing.defaultPaymentMethod,
    lastVerifiedSyncAt: new Date().toISOString(),
  });

  organizationStore.syncOrganizationPlanFromBilling(
    params.organizationId,
    updated.effectiveLimitPlan
  );

  return updated;
}

async function refreshCustomerArtifactsFromProvider(params: {
  provider: PaymentProvider;
  organizationId: string;
  customerId: string;
  defaultPaymentMethodId?: string;
}): Promise<void> {
  if (!params.customerId || !params.provider.isConfigured()) return;

  try {
    const methods = await params.provider.listCustomerPaymentMethods(
      params.customerId,
      params.defaultPaymentMethodId
    );
    billingStore.setPaymentMethods(params.organizationId, methods);
    if (methods.length > 0) {
      const def = methods.find((m) => m.isDefault) || methods[0]!;
      billingStore.updateSubscription(params.organizationId, {
        defaultPaymentMethod: def,
      });
    }
  } catch (err) {
    logger.warn('Failed to refresh Stripe payment methods', {
      organizationId: params.organizationId,
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  }

  try {
    const invoices = await params.provider.listCustomerInvoices(
      params.customerId,
      25
    );
    for (const inv of invoices) {
      upsertVerifiedInvoice(params.organizationId, inv);
    }
  } catch (err) {
    logger.warn('Failed to refresh Stripe invoices', {
      organizationId: params.organizationId,
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

function upsertVerifiedInvoice(
  organizationId: string,
  inv: VerifiedStripeInvoice
): void {
  billingStore.upsertInvoice(organizationId, {
    stripeInvoiceId: inv.stripeInvoiceId,
    number: inv.number,
    status: inv.status,
    currency: inv.currency,
    amountDueCents: inv.amountDueCents,
    amountPaidCents: inv.amountPaidCents,
    amountRemainingCents: inv.amountRemainingCents,
    periodStart: inv.periodStart,
    periodEnd: inv.periodEnd,
    hostedInvoiceUrl: inv.hostedInvoiceUrl,
    invoicePdfUrl: inv.invoicePdfUrl,
    billingReason: inv.billingReason,
    createdAt: inv.createdAt,
  });
}

function recordBillingActivityAndAudit(params: {
  organizationId: string;
  actorUserId: string;
  actorEmail?: string;
  actorRole?: OrganizationRole | 'system';
  eventType: string;
  activityStatus: 'info' | 'success' | 'warning' | 'error';
  title: string;
  summary: string;
  resourceId?: string;
  dedupeKey?: string;
  auditSeverity?: 'low' | 'medium' | 'high';
  metadata?: Record<string, string | number | boolean>;
}): void {
  analyticsStore.recordActivityEvent({
    organizationId: params.organizationId,
    dedupeKey: params.dedupeKey,
    category: 'billing',
    eventType: params.eventType,
    status: params.activityStatus,
    actorUserId: params.actorUserId || 'system',
    actorEmail: params.actorEmail,
    title: params.title,
    summary: params.summary,
    resourceType: 'subscription',
    resourceId: params.resourceId || params.organizationId,
    metadata: params.metadata,
  });

  if (params.auditSeverity) {
    analyticsStore.recordSecurityAudit({
      organizationId: params.organizationId,
      dedupeKey: params.dedupeKey ? `sec:${params.dedupeKey}` : undefined,
      category: 'billing',
      eventType: params.eventType,
      severity: params.auditSeverity,
      actorUserId: params.actorUserId || 'system',
      actorEmail: params.actorEmail,
      actorRole: params.actorRole || 'system',
      targetId: params.resourceId || params.organizationId,
      summary: params.summary,
      metadata: params.metadata,
    });
  }
}

export function getBillingOverviewService(params: {
  organizationId: string;
  userId: string;
}): BillingOverviewResponse {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'billing:view',
    'You do not have "billing:view" permission in this organization.'
  );
  const org = organizationStore.getOrganizationRaw(params.organizationId);
  if (!org) {
    throw new NotFoundError('Organization not found.');
  }

  const subscription = billingStore.getOrInitializeSubscription(
    params.organizationId,
    org.plan
  );
  // Keep organization.plan aligned with verified subscription effectiveLimitPlan
  if (org.plan !== subscription.effectiveLimitPlan) {
    organizationStore.syncOrganizationPlanFromBilling(
      params.organizationId,
      subscription.effectiveLimitPlan
    );
  }

  const usage = getOrganizationBillingUsage(params.organizationId);
  const providerStatus = getStripeConfigurationStatus();
  const paymentMethods = billingStore.listPaymentMethods(params.organizationId);
  const invoices = billingStore.listInvoices(params.organizationId);
  const billingEvents = billingStore.listBillingEvents(params.organizationId);

  return {
    organizationId: params.organizationId,
    organizationName: org.name,
    capabilities: {
      canViewBilling: true,
      canManageBilling: perms.effectivePermissions.includes('billing:manage'),
    },
    providerStatus,
    plans: listBillingPlanDefinitions(),
    comparisonRows: PLAN_COMPARISON_ROWS,
    subscription,
    paymentMethods,
    invoices,
    billingEvents,
    usage,
  };
}

export async function createCheckoutSessionService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  plan: Exclude<PlanId, 'starter'>;
  billingInterval: BillingInterval;
  successPath?: string;
  cancelPath?: string;
}): Promise<{
  sessionId: string;
  url: string;
  plan: Exclude<PlanId, 'starter'>;
  billingInterval: BillingInterval;
}> {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'billing:manage',
    'Only workspace owners or admins with "billing:manage" permission can launch billing checkout.'
  );
  const org = organizationStore.getOrganizationRaw(params.organizationId);
  if (!org) {
    throw new NotFoundError('Organization not found.');
  }

  const provider = getPaymentProvider();
  if (!provider.isConfigured()) {
    throw new ServiceUnavailableError(
      'Stripe payment provider is not configured on the server. Add STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and plan Price IDs before upgrading.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const priceId = getStripePriceIdForPlan(params.plan, params.billingInterval);
  if (!priceId) {
    throw new ServiceUnavailableError(
      `Stripe Price ID for ${getPlanDefinition(params.plan).name} (${params.billingInterval}) is not configured on the server.`,
      'PROVIDER_NOT_CONFIGURED',
      { plan: params.plan, billingInterval: params.billingInterval }
    );
  }

  const sub = billingStore.getOrInitializeSubscription(params.organizationId);
  const customerId = await provider.ensureCustomer({
    organizationId: params.organizationId,
    organizationName: org.name,
    email: params.userEmail || undefined,
    existingCustomerId: sub.stripeCustomerId || undefined,
  });

  if (customerId !== sub.stripeCustomerId) {
    billingStore.updateSubscription(params.organizationId, {
      provider: 'stripe',
      stripeCustomerId: customerId,
    });
  }

  const successUrl = buildSafeAppReturnUrl(
    params.successPath,
    '#billing?checkout=success',
    {
      checkout: 'success',
      session_id: '{CHECKOUT_SESSION_ID}',
    }
  );
  const cancelUrl = buildSafeAppReturnUrl(
    params.cancelPath,
    '#billing?checkout=canceled',
    { checkout: 'canceled' }
  );

  const session = await provider.createCheckoutSession({
    organizationId: params.organizationId,
    customerId,
    priceId,
    targetPlan: params.plan,
    billingInterval: params.billingInterval,
    successUrl,
    cancelUrl,
    actorUserId: params.userId,
  });

  billingStore.appendBillingEvent({
    organizationId: params.organizationId,
    eventType: 'checkout_session_created',
    status: 'info',
    source: 'billing_api',
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    summary: `Created Stripe Checkout session for ${getPlanDefinition(params.plan).name} (${params.billingInterval}).`,
    metadata: {
      plan: params.plan,
      billingInterval: params.billingInterval,
      sessionId: session.sessionId,
    },
  });

  recordBillingActivityAndAudit({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    eventType: 'billing_checkout_initiated',
    activityStatus: 'info',
    title: `Initiated ${getPlanDefinition(params.plan).name} checkout`,
    summary: `${params.userEmail || params.userId} opened Stripe Checkout for ${getPlanDefinition(params.plan).name} (${params.billingInterval}).`,
    resourceId: session.sessionId,
    auditSeverity: 'low',
    metadata: {
      plan: params.plan,
      billingInterval: params.billingInterval,
    },
  });

  return {
    sessionId: session.sessionId,
    url: session.url,
    plan: params.plan,
    billingInterval: params.billingInterval,
  };
}

export async function createBillingPortalSessionService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  returnPath?: string;
}): Promise<{ sessionId: string; url: string }> {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'billing:manage',
    'Only authorized billing managers can open the payment portal.'
  );
  const org = organizationStore.getOrganizationRaw(params.organizationId);
  if (!org) {
    throw new NotFoundError('Organization not found.');
  }

  const provider = getPaymentProvider();
  if (!provider.isConfigured()) {
    throw new ServiceUnavailableError(
      'Stripe Billing Portal is unavailable because STRIPE_SECRET_KEY is not configured on the server.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const sub = billingStore.getOrInitializeSubscription(params.organizationId);
  const customerId = await provider.ensureCustomer({
    organizationId: params.organizationId,
    organizationName: org.name,
    email: params.userEmail || undefined,
    existingCustomerId: sub.stripeCustomerId || undefined,
  });

  if (customerId !== sub.stripeCustomerId) {
    billingStore.updateSubscription(params.organizationId, {
      provider: 'stripe',
      stripeCustomerId: customerId,
    });
  }

  const returnUrl = buildSafeAppReturnUrl(
    params.returnPath,
    '#billing?portal=returned'
  );
  const portal = await provider.createBillingPortalSession({
    customerId,
    returnUrl,
  });

  billingStore.appendBillingEvent({
    organizationId: params.organizationId,
    eventType: 'billing_portal_opened',
    status: 'info',
    source: 'billing_api',
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    summary: 'Generated tokenized Stripe Billing Portal link for payment methods and invoices.',
  });

  recordBillingActivityAndAudit({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    eventType: 'billing_portal_opened',
    activityStatus: 'info',
    title: 'Opened Stripe Billing Portal',
    summary: `${params.userEmail || params.userId} opened Stripe Billing Portal to manage payment methods or invoices.`,
    resourceId: portal.sessionId,
    auditSeverity: 'low',
  });

  return portal;
}

export async function syncBillingService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  checkoutSessionId?: string;
}): Promise<{
  verified: boolean;
  message: string;
  overview: BillingOverviewResponse;
}> {
  teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'billing:view',
    'You do not have permission to synchronize billing status.'
  );

  const provider = getPaymentProvider();
  const existingSub = billingStore.getOrInitializeSubscription(
    params.organizationId
  );

  if (!provider.isConfigured()) {
    return {
      verified: false,
      message:
        'Stripe is not configured on the server yet, so no external payment could be verified. Subscription remains on its verified local tier.',
      overview: getBillingOverviewService({
        organizationId: params.organizationId,
        userId: params.userId,
      }),
    };
  }

  let verifiedMessage = 'Subscription state verified with Stripe.';
  let verifiedAny = false;

  if (params.checkoutSessionId) {
    const session = await provider.retrieveCheckoutSession(
      params.checkoutSessionId
    );
    if (
      session.metadataOrganizationId &&
      session.metadataOrganizationId !== params.organizationId
    ) {
      throw new TenantIsolationError(
        'Access denied: Stripe checkout session belongs to a different organization.'
      );
    }

    if (session.customerId) {
      billingStore.updateSubscription(params.organizationId, {
        provider: 'stripe',
        stripeCustomerId: session.customerId,
      });
    }

    if (
      session.subscriptionId &&
      (session.paymentStatus === 'paid' ||
        session.paymentStatus === 'no_payment_required' ||
        session.status === 'complete')
    ) {
      const verifiedSub = await provider.retrieveSubscription(
        session.subscriptionId
      );
      if (
        verifiedSub.metadataOrganizationId &&
        verifiedSub.metadataOrganizationId !== params.organizationId
      ) {
        throw new TenantIsolationError(
          'Access denied: verified Stripe subscription belongs to a different organization.'
        );
      }

      const updated = applyVerifiedSubscriptionToStore({
        organizationId: params.organizationId,
        verified: verifiedSub,
        fallbackPlan: session.metadataTargetPlan || undefined,
        fallbackInterval: session.metadataInterval || undefined,
      });

      await refreshCustomerArtifactsFromProvider({
        provider,
        organizationId: params.organizationId,
        customerId: verifiedSub.stripeCustomerId,
        defaultPaymentMethodId: verifiedSub.defaultPaymentMethod?.id,
      });

      billingStore.appendBillingEvent({
        organizationId: params.organizationId,
        eventType: 'checkout_session_verified',
        status:
          updated.status === 'active' || updated.status === 'trialing'
            ? 'success'
            : 'warning',
        source: 'stripe_sync',
        actorUserId: params.userId,
        actorEmail: params.userEmail,
        summary: `Verified Stripe Checkout session (${session.id}): ${updated.plan} (${updated.status}).`,
        metadata: {
          sessionId: session.id,
          plan: updated.plan,
          status: updated.status,
        },
      });

      verifiedAny = true;
      verifiedMessage = `Verified with Stripe: workspace is ${updated.status} on ${getPlanDefinition(updated.plan).name}.`;
    } else {
      verifiedMessage = `Stripe checkout session ${session.id} is currently "${session.status}" (payment: ${session.paymentStatus}). Plan will activate only after Stripe confirms payment.`;
    }
  } else if (existingSub.stripeSubscriptionId) {
    const verifiedSub = await provider.retrieveSubscription(
      existingSub.stripeSubscriptionId
    );
    const updated = applyVerifiedSubscriptionToStore({
      organizationId: params.organizationId,
      verified: verifiedSub,
    });
    await refreshCustomerArtifactsFromProvider({
      provider,
      organizationId: params.organizationId,
      customerId: verifiedSub.stripeCustomerId || existingSub.stripeCustomerId,
      defaultPaymentMethodId: verifiedSub.defaultPaymentMethod?.id,
    });
    verifiedAny = true;
    verifiedMessage = `Verified Stripe subscription ${updated.stripeSubscriptionId} (${updated.plan}, ${updated.status}).`;
  } else if (existingSub.stripeCustomerId) {
    const subs = await provider.listCustomerSubscriptions(
      existingSub.stripeCustomerId
    );
    const preferred =
      subs.find((s) => s.status === 'active' || s.status === 'trialing') ||
      subs[0];
    if (preferred) {
      const updated = applyVerifiedSubscriptionToStore({
        organizationId: params.organizationId,
        verified: preferred,
      });
      verifiedAny = true;
      verifiedMessage = `Synchronized Stripe subscription (${updated.plan}, ${updated.status}).`;
    }
    await refreshCustomerArtifactsFromProvider({
      provider,
      organizationId: params.organizationId,
      customerId: existingSub.stripeCustomerId,
    });
  }

  return {
    verified: verifiedAny,
    message: verifiedMessage,
    overview: getBillingOverviewService({
      organizationId: params.organizationId,
      userId: params.userId,
    }),
  };
}

export async function changeSubscriptionPlanService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  targetPlan: PlanId;
  billingInterval?: BillingInterval;
}): Promise<{
  action: 'updated' | 'checkout_required' | 'cancel_scheduled' | 'no_change';
  message: string;
  checkoutUrl?: string;
  sessionId?: string;
  overview: BillingOverviewResponse;
}> {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'billing:manage',
    'Only workspace owners or admins with "billing:manage" permission can change subscription plans.'
  );

  const current = billingStore.getOrInitializeSubscription(
    params.organizationId
  );
  const nextInterval = params.billingInterval || current.billingInterval || 'monthly';

  if (params.targetPlan === 'starter') {
    if (current.plan === 'starter' && !current.stripeSubscriptionId) {
      return {
        action: 'no_change',
        message: 'Workspace is already on the Starter plan.',
        overview: getBillingOverviewService({
          organizationId: params.organizationId,
          userId: params.userId,
        }),
      };
    }

    if (current.stripeSubscriptionId) {
      const provider = getPaymentProvider();
      if (!provider.isConfigured()) {
        throw new ServiceUnavailableError(
          'Stripe is not configured on the server to cancel the active paid subscription.',
          'PROVIDER_NOT_CONFIGURED'
        );
      }
      const canceled = await provider.cancelSubscriptionAtPeriodEnd(
        current.stripeSubscriptionId
      );
      const updated = applyVerifiedSubscriptionToStore({
        organizationId: params.organizationId,
        verified: canceled,
      });

      billingStore.appendBillingEvent({
        organizationId: params.organizationId,
        eventType: 'downgrade_to_starter_scheduled',
        status: 'warning',
        source: 'billing_api',
        actorUserId: params.userId,
        actorEmail: params.userEmail,
        summary: `Scheduled downgrade to Starter at current period end (${updated.currentPeriodEnd}).`,
      });

      recordBillingActivityAndAudit({
        organizationId: params.organizationId,
        actorUserId: params.userId,
        actorEmail: params.userEmail,
        actorRole: perms.effectiveRole,
        eventType: 'subscription_downgrade_scheduled',
        activityStatus: 'warning',
        title: 'Scheduled downgrade to Starter',
        summary: `${params.userEmail || params.userId} scheduled downgrade to Starter at period end.`,
        auditSeverity: 'medium',
      });

      return {
        action: 'cancel_scheduled',
        message: `Downgrade to Starter scheduled at period end (${new Date(updated.currentPeriodEnd).toLocaleDateString()}).`,
        overview: getBillingOverviewService({
          organizationId: params.organizationId,
          userId: params.userId,
        }),
      };
    }

    // Local starter fallback (e.g. canceled paid sub already ended)
    billingStore.updateSubscription(params.organizationId, {
      plan: 'starter',
      effectiveLimitPlan: 'starter',
      status: 'active',
      cancelAtPeriodEnd: false,
    });
    organizationStore.syncOrganizationPlanFromBilling(
      params.organizationId,
      'starter'
    );
    return {
      action: 'updated',
      message: 'Workspace is active on Starter.',
      overview: getBillingOverviewService({
        organizationId: params.organizationId,
        userId: params.userId,
      }),
    };
  }

  // Paid plan target: Business or Enterprise
  const provider = getPaymentProvider();
  if (!provider.isConfigured()) {
    throw new ServiceUnavailableError(
      'Stripe payment provider is not configured on the server. Configure Stripe keys and price IDs to upgrade plans.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const priceId = getStripePriceIdForPlan(params.targetPlan, nextInterval);
  if (!priceId) {
    throw new ServiceUnavailableError(
      `Stripe Price ID for ${getPlanDefinition(params.targetPlan).name} (${nextInterval}) is not configured.`,
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  // If no active Stripe subscription yet, never fake an upgrade — issue a Checkout Session
  if (
    !current.stripeSubscriptionId ||
    current.status === 'canceled' ||
    current.status === 'incomplete'
  ) {
    const checkout = await createCheckoutSessionService({
      organizationId: params.organizationId,
      userId: params.userId,
      userEmail: params.userEmail,
      plan: params.targetPlan,
      billingInterval: nextInterval,
    });

    return {
      action: 'checkout_required',
      message: `Complete Stripe Checkout to activate ${getPlanDefinition(params.targetPlan).name} (${nextInterval}).`,
      checkoutUrl: checkout.url,
      sessionId: checkout.sessionId,
      overview: getBillingOverviewService({
        organizationId: params.organizationId,
        userId: params.userId,
      }),
    };
  }

  if (
    current.plan === params.targetPlan &&
    current.billingInterval === nextInterval &&
    !current.cancelAtPeriodEnd
  ) {
    return {
      action: 'no_change',
      message: `Workspace is already on ${getPlanDefinition(params.targetPlan).name} (${nextInterval}).`,
      overview: getBillingOverviewService({
        organizationId: params.organizationId,
        userId: params.userId,
      }),
    };
  }

  const verifiedUpdated = await provider.updateSubscriptionPlan({
    subscriptionId: current.stripeSubscriptionId,
    priceId,
    targetPlan: params.targetPlan,
    billingInterval: nextInterval,
  });

  const saved = applyVerifiedSubscriptionToStore({
    organizationId: params.organizationId,
    verified: verifiedUpdated,
    fallbackPlan: params.targetPlan,
    fallbackInterval: nextInterval,
  });

  await refreshCustomerArtifactsFromProvider({
    provider,
    organizationId: params.organizationId,
    customerId: saved.stripeCustomerId,
    defaultPaymentMethodId: saved.defaultPaymentMethod?.id,
  });

  billingStore.appendBillingEvent({
    organizationId: params.organizationId,
    eventType: 'subscription_plan_changed',
    status: 'success',
    source: 'billing_api',
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    summary: `Verified plan update with Stripe: ${getPlanDefinition(saved.plan).name} (${saved.billingInterval}).`,
    metadata: {
      previousPlan: current.plan,
      nextPlan: saved.plan,
      billingInterval: saved.billingInterval,
    },
  });

  recordBillingActivityAndAudit({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    eventType: 'subscription_plan_changed',
    activityStatus: 'success',
    title: `Changed plan to ${getPlanDefinition(saved.plan).name}`,
    summary: `${params.userEmail || params.userId} updated subscription from ${current.plan} to ${saved.plan} (${saved.billingInterval}).`,
    resourceId: saved.stripeSubscriptionId,
    auditSeverity: 'medium',
    metadata: {
      previousPlan: current.plan,
      nextPlan: saved.plan,
      billingInterval: saved.billingInterval,
    },
  });

  return {
    action: 'updated',
    message: `Subscription updated to ${getPlanDefinition(saved.plan).name} (${saved.billingInterval}).`,
    overview: getBillingOverviewService({
      organizationId: params.organizationId,
      userId: params.userId,
    }),
  };
}

export async function cancelSubscriptionService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
  reason?: string;
}): Promise<BillingOverviewResponse> {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'billing:manage',
    'Only authorized billing managers can cancel an organization subscription.'
  );

  const current = billingStore.getOrInitializeSubscription(
    params.organizationId
  );
  if (current.plan === 'starter' && !current.stripeSubscriptionId) {
    throw new ConflictError(
      'Starter is the free baseline tier and does not have a paid subscription to cancel.'
    );
  }
  if (!current.stripeSubscriptionId) {
    throw new ConflictError(
      'No active Stripe subscription ID is attached to this organization.'
    );
  }
  if (current.cancelAtPeriodEnd) {
    throw new ConflictError(
      'Subscription is already scheduled to cancel at the end of the current billing period.'
    );
  }

  const provider = getPaymentProvider();
  if (!provider.isConfigured()) {
    throw new ServiceUnavailableError(
      'Stripe is not configured on the server to cancel subscriptions.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const canceled = await provider.cancelSubscriptionAtPeriodEnd(
    current.stripeSubscriptionId
  );
  const updated = applyVerifiedSubscriptionToStore({
    organizationId: params.organizationId,
    verified: canceled,
  });

  const reasonNote = params.reason?.trim()
    ? ` Reason: ${params.reason.trim()}`
    : '';
  billingStore.appendBillingEvent({
    organizationId: params.organizationId,
    eventType: 'subscription_cancel_scheduled',
    status: 'warning',
    source: 'billing_api',
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    summary: `Scheduled cancellation of ${getPlanDefinition(updated.plan).name} at period end (${updated.currentPeriodEnd}).${reasonNote}`,
    metadata: {
      plan: updated.plan,
      cancelAtPeriodEnd: true,
    },
  });

  recordBillingActivityAndAudit({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    eventType: 'subscription_cancel_scheduled',
    activityStatus: 'warning',
    title: 'Scheduled subscription cancellation',
    summary: `${params.userEmail || params.userId} scheduled cancellation for ${getPlanDefinition(updated.plan).name}.${reasonNote}`,
    resourceId: updated.stripeSubscriptionId,
    auditSeverity: 'medium',
  });

  return getBillingOverviewService({
    organizationId: params.organizationId,
    userId: params.userId,
  });
}

export async function reactivateSubscriptionService(params: {
  organizationId: string;
  userId: string;
  userEmail: string;
}): Promise<BillingOverviewResponse> {
  const perms = teamStore.assertPermission(
    params.organizationId,
    params.userId,
    'billing:manage',
    'Only authorized billing managers can reactivate a subscription.'
  );

  const current = billingStore.getOrInitializeSubscription(
    params.organizationId
  );
  if (!current.stripeSubscriptionId) {
    throw new ConflictError('No Stripe subscription found to reactivate.');
  }
  if (!current.cancelAtPeriodEnd) {
    throw new ConflictError('Subscription is not scheduled for cancellation.');
  }

  const provider = getPaymentProvider();
  if (!provider.isConfigured()) {
    throw new ServiceUnavailableError(
      'Stripe is not configured on the server to reactivate subscriptions.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const reactivated = await provider.reactivateSubscription(
    current.stripeSubscriptionId
  );
  const updated = applyVerifiedSubscriptionToStore({
    organizationId: params.organizationId,
    verified: reactivated,
  });

  billingStore.appendBillingEvent({
    organizationId: params.organizationId,
    eventType: 'subscription_reactivated',
    status: 'success',
    source: 'billing_api',
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    summary: `Reactivated ${getPlanDefinition(updated.plan).name} auto-renewal.`,
  });

  recordBillingActivityAndAudit({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    actorRole: perms.effectiveRole,
    eventType: 'subscription_reactivated',
    activityStatus: 'success',
    title: 'Reactivated subscription auto-renewal',
    summary: `${params.userEmail || params.userId} resumed auto-renewal on ${getPlanDefinition(updated.plan).name}.`,
    resourceId: updated.stripeSubscriptionId,
    auditSeverity: 'low',
  });

  return getBillingOverviewService({
    organizationId: params.organizationId,
    userId: params.userId,
  });
}

function resolveWebhookOrgId(obj: Record<string, unknown>): string | null {
  const metadata = obj.metadata as Record<string, unknown> | undefined;
  const metaOrg =
    typeof metadata?.organizationId === 'string'
      ? metadata.organizationId.trim()
      : '';
  if (metaOrg) return metaOrg;

  const clientRef =
    typeof obj.client_reference_id === 'string'
      ? obj.client_reference_id.trim()
      : '';
  if (clientRef) return clientRef;

  const subDetailsMeta = (
    (obj.parent as Record<string, unknown> | undefined)
      ?.subscription_details as Record<string, unknown> | undefined
  )?.metadata as Record<string, unknown> | undefined;
  if (typeof subDetailsMeta?.organizationId === 'string' && subDetailsMeta.organizationId.trim()) {
    return subDetailsMeta.organizationId.trim();
  }

  const subscriptionId =
    typeof obj.subscription === 'string'
      ? obj.subscription
      : typeof obj.id === 'string' && String(obj.object) === 'subscription'
        ? obj.id
        : '';
  if (subscriptionId) {
    const bySub = billingStore.findOrganizationIdBySubscriptionId(subscriptionId);
    if (bySub) return bySub;
  }

  const customerId =
    typeof obj.customer === 'string'
      ? obj.customer
      : typeof (obj.customer as Record<string, unknown> | undefined)?.id === 'string'
        ? String((obj.customer as Record<string, unknown>).id)
        : '';
  if (customerId) {
    return billingStore.findOrganizationIdByCustomerId(customerId);
  }

  return null;
}

function extractVerifiedSubscriptionFromWebhookObject(
  obj: Record<string, unknown>
): VerifiedStripeSubscription {
  const itemsData = (
    (obj.items as Record<string, unknown> | undefined)?.data as
      | Array<Record<string, unknown>>
      | undefined
  ) || [];
  const firstItem = itemsData[0];
  const priceObj = firstItem?.price as Record<string, unknown> | string | undefined;
  const priceId =
    typeof priceObj === 'string'
      ? priceObj
      : typeof priceObj?.id === 'string'
        ? priceObj.id
        : '';

  const resolvedFromPrice = priceId
    ? resolvePlanFromStripePriceId(priceId)
    : null;
  const metadata = (obj.metadata as Record<string, unknown> | undefined) || {};
  const metaPlan = metadata.targetPlan as PlanId | undefined;
  const metaInterval = metadata.billingInterval as BillingInterval | undefined;

  const customerId =
    typeof obj.customer === 'string'
      ? obj.customer
      : typeof (obj.customer as Record<string, unknown> | undefined)?.id === 'string'
        ? String((obj.customer as Record<string, unknown>).id)
        : '';

  const periodStartSec =
    (typeof firstItem?.current_period_start === 'number'
      ? firstItem.current_period_start
      : undefined) ??
    (typeof obj.current_period_start === 'number'
      ? obj.current_period_start
      : undefined) ??
    (typeof obj.start_date === 'number' ? obj.start_date : undefined);

  const periodEndSec =
    (typeof firstItem?.current_period_end === 'number'
      ? firstItem.current_period_end
      : undefined) ??
    (typeof obj.current_period_end === 'number'
      ? obj.current_period_end
      : undefined);

  const defaultPmObj = obj.default_payment_method as
    | Record<string, unknown>
    | string
    | undefined;
  let defaultPm: PaymentMethodSummary | null = null;
  if (defaultPmObj && typeof defaultPmObj === 'object') {
    const card = defaultPmObj.card as Record<string, unknown> | undefined;
    if (card && typeof defaultPmObj.id === 'string') {
      defaultPm = {
        id: defaultPmObj.id,
        brand: String(card.brand || 'CARD').toUpperCase(),
        last4: String(card.last4 || '****').slice(-4),
        expMonth: Number(card.exp_month) || 0,
        expYear: Number(card.exp_year) || 0,
        funding: String(card.funding || 'credit'),
        isDefault: true,
      };
    }
  }

  return {
    stripeSubscriptionId: String(obj.id || ''),
    stripeCustomerId: customerId,
    stripePriceId: priceId,
    plan:
      resolvedFromPrice?.plan ||
      (metaPlan === 'starter' || metaPlan === 'business' || metaPlan === 'enterprise'
        ? metaPlan
        : null),
    billingInterval:
      resolvedFromPrice?.interval ||
      (metaInterval === 'monthly' || metaInterval === 'annual'
        ? metaInterval
        : 'monthly'),
    status: normalizeWebhookSubscriptionStatus(obj.status),
    currentPeriodStart: toIsoFromUnix(periodStartSec),
    currentPeriodEnd: toIsoFromUnix(periodEndSec),
    cancelAtPeriodEnd: Boolean(obj.cancel_at_period_end),
    canceledAt: toIsoFromUnix(obj.canceled_at),
    defaultPaymentMethod: defaultPm,
    metadataOrganizationId:
      typeof metadata.organizationId === 'string'
        ? metadata.organizationId.trim()
        : '',
  };
}

export async function handleStripeWebhookService(
  rawBody: Buffer,
  signatureHeader: string
): Promise<{
  received: true;
  eventId: string;
  eventType: string;
  duplicate: boolean;
  organizationId: string | null;
}> {
  const provider = getPaymentProvider();
  const event = provider.verifyWebhookEvent(rawBody, signatureHeader);

  if (billingStore.hasProcessedWebhook(event.id)) {
    return {
      received: true,
      eventId: event.id,
      eventType: event.type,
      duplicate: true,
      organizationId: null,
    };
  }

  const obj = event.dataObject;
  const organizationId = resolveWebhookOrgId(obj);

  if (!organizationId || !organizationStore.getOrganizationRaw(organizationId)) {
    // Acknowledge unrecognized/external events cleanly after signature verification
    billingStore.markWebhookProcessed(event.id);
    logger.info('Verified Stripe webhook ignored (no matching organization)', {
      eventId: event.id,
      eventType: event.type,
    });
    return {
      received: true,
      eventId: event.id,
      eventType: event.type,
      duplicate: false,
      organizationId: null,
    };
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const customerId =
        typeof obj.customer === 'string' ? obj.customer : '';
      const subscriptionId =
        typeof obj.subscription === 'string' ? obj.subscription : '';
      const paymentStatus = String(obj.payment_status || '');
      const metadata = (obj.metadata as Record<string, unknown> | undefined) || {};
      const metaPlan = metadata.targetPlan as PlanId | undefined;
      const metaInterval = metadata.billingInterval as BillingInterval | undefined;

      if (customerId) {
        billingStore.updateSubscription(organizationId, {
          provider: 'stripe',
          stripeCustomerId: customerId,
        });
      }

      if (subscriptionId && provider.isConfigured()) {
        try {
          const verifiedSub = await provider.retrieveSubscription(subscriptionId);
          applyVerifiedSubscriptionToStore({
            organizationId,
            verified: verifiedSub,
            fallbackPlan: metaPlan,
            fallbackInterval: metaInterval,
          });
          await refreshCustomerArtifactsFromProvider({
            provider,
            organizationId,
            customerId: verifiedSub.stripeCustomerId || customerId,
            defaultPaymentMethodId: verifiedSub.defaultPaymentMethod?.id,
          });
        } catch {
          if (
            (paymentStatus === 'paid' || paymentStatus === 'no_payment_required') &&
            (metaPlan === 'business' || metaPlan === 'enterprise')
          ) {
            const updated = billingStore.updateSubscription(organizationId, {
              plan: metaPlan,
              effectiveLimitPlan: metaPlan,
              billingInterval: metaInterval || 'monthly',
              status: 'active',
              provider: 'stripe',
              stripeCustomerId: customerId,
              stripeSubscriptionId: subscriptionId,
              lastVerifiedSyncAt: new Date().toISOString(),
            });
            organizationStore.syncOrganizationPlanFromBilling(
              organizationId,
              updated.effectiveLimitPlan
            );
          }
        }
      }

      billingStore.appendBillingEvent({
        organizationId,
        eventType: 'checkout_completed',
        status: paymentStatus === 'paid' ? 'success' : 'info',
        source: 'stripe_webhook',
        stripeEventId: event.id,
        summary: `Verified Stripe checkout.session.completed (payment: ${paymentStatus || 'confirmed'}).`,
      });
    } else if (
      event.type === 'customer.subscription.created' ||
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted'
    ) {
      let verifiedSub = extractVerifiedSubscriptionFromWebhookObject(obj);
      if (event.type === 'customer.subscription.deleted') {
        verifiedSub = {
          ...verifiedSub,
          status: 'canceled',
          cancelAtPeriodEnd: false,
          canceledAt: verifiedSub.canceledAt || new Date().toISOString(),
        };
      }

      const saved = applyVerifiedSubscriptionToStore({
        organizationId,
        verified: verifiedSub,
      });

      billingStore.appendBillingEvent({
        organizationId,
        eventType: event.type,
        status:
          saved.status === 'active' || saved.status === 'trialing'
            ? 'success'
            : 'warning',
        source: 'stripe_webhook',
        stripeEventId: event.id,
        summary: `Stripe ${event.type}: plan ${saved.plan} (${saved.status}${saved.cancelAtPeriodEnd ? ', cancels at period end' : ''}).`,
        metadata: {
          plan: saved.plan,
          effectiveLimitPlan: saved.effectiveLimitPlan,
          status: saved.status,
          cancelAtPeriodEnd: saved.cancelAtPeriodEnd,
        },
      });

      recordBillingActivityAndAudit({
        organizationId,
        actorUserId: 'stripe_webhook',
        actorRole: 'system',
        eventType: event.type.replace(/\./g, '_'),
        activityStatus:
          saved.status === 'past_due' || saved.status === 'canceled'
            ? 'warning'
            : 'success',
        title: `Subscription ${event.type.split('.').pop()}`,
        summary: `Verified Stripe webhook updated subscription to ${saved.plan} (${saved.status}).`,
        resourceId: saved.stripeSubscriptionId || organizationId,
        dedupeKey: `stripe:${event.id}`,
        auditSeverity: 'medium',
      });
    } else if (event.type.startsWith('invoice.')) {
      const invoiceId = String(obj.id || '');
      const status = normalizeWebhookInvoiceStatus(obj.status);
      const amountDue = Number(obj.amount_due) || 0;
      const amountPaid = Number(obj.amount_paid) || 0;
      const amountRemaining = Number(obj.amount_remaining) || 0;
      const currency = String(obj.currency || 'usd').toUpperCase();

      billingStore.upsertInvoice(organizationId, {
        stripeInvoiceId: invoiceId,
        number: String(obj.number || invoiceId),
        status,
        currency,
        amountDueCents: Math.max(0, amountDue),
        amountPaidCents: Math.max(0, amountPaid),
        amountRemainingCents: Math.max(0, amountRemaining),
        periodStart: toIsoFromUnix(obj.period_start),
        periodEnd: toIsoFromUnix(obj.period_end),
        hostedInvoiceUrl: String(obj.hosted_invoice_url || ''),
        invoicePdfUrl: String(obj.invoice_pdf || ''),
        billingReason: String(obj.billing_reason || 'subscription'),
        createdAt: toIsoFromUnix(obj.created) || new Date().toISOString(),
      });

      if (event.type === 'invoice.payment_failed') {
        const current = billingStore.getOrInitializeSubscription(organizationId);
        const updated = billingStore.updateSubscription(organizationId, {
          status: 'past_due',
          pastDueSince: current.pastDueSince || new Date().toISOString(),
          latestInvoiceId: invoiceId,
          latestPaymentError:
            'Latest subscription invoice payment failed. Update your payment method in the Stripe Billing Portal.',
        });
        organizationStore.syncOrganizationPlanFromBilling(
          organizationId,
          updated.effectiveLimitPlan
        );

        billingStore.appendBillingEvent({
          organizationId,
          eventType: 'invoice_payment_failed',
          status: 'error',
          source: 'stripe_webhook',
          stripeEventId: event.id,
          summary: `Invoice ${String(obj.number || invoiceId)} payment failed (${(amountDue / 100).toFixed(2)} ${currency}).`,
        });

        recordBillingActivityAndAudit({
          organizationId,
          actorUserId: 'stripe_webhook',
          actorRole: 'system',
          eventType: 'invoice_payment_failed',
          activityStatus: 'error',
          title: 'Subscription payment failed',
          summary: `Stripe invoice ${String(obj.number || invoiceId)} failed payment; workspace marked past_due.`,
          resourceId: invoiceId,
          dedupeKey: `stripe:${event.id}`,
          auditSeverity: 'high',
        });
      } else if (
        event.type === 'invoice.paid' ||
        event.type === 'invoice.payment_succeeded'
      ) {
        const current = billingStore.getOrInitializeSubscription(organizationId);
        const updated = billingStore.updateSubscription(organizationId, {
          status: current.status === 'past_due' ? 'active' : current.status,
          pastDueSince: '',
          latestInvoiceId: invoiceId,
          latestPaymentError: '',
        });
        organizationStore.syncOrganizationPlanFromBilling(
          organizationId,
          updated.effectiveLimitPlan
        );

        billingStore.appendBillingEvent({
          organizationId,
          eventType: 'invoice_paid',
          status: 'success',
          source: 'stripe_webhook',
          stripeEventId: event.id,
          summary: `Invoice ${String(obj.number || invoiceId)} paid (${(amountPaid / 100).toFixed(2)} ${currency}).`,
        });

        recordBillingActivityAndAudit({
          organizationId,
          actorUserId: 'stripe_webhook',
          actorRole: 'system',
          eventType: 'invoice_paid',
          activityStatus: 'success',
          title: 'Subscription invoice paid',
          summary: `Verified payment of ${(amountPaid / 100).toFixed(2)} ${currency} for invoice ${String(obj.number || invoiceId)}.`,
          resourceId: invoiceId,
          dedupeKey: `stripe:${event.id}`,
          auditSeverity: 'low',
        });
      }
    } else if (
      event.type === 'payment_method.attached' ||
      event.type === 'payment_method.detached'
    ) {
      const pmId = String(obj.id || '');
      const card = obj.card as Record<string, unknown> | undefined;
      const existing = billingStore.listPaymentMethods(organizationId);

      if (event.type === 'payment_method.attached' && card && pmId) {
        const summary: PaymentMethodSummary = {
          id: pmId,
          brand: String(card.brand || 'CARD').toUpperCase(),
          last4: String(card.last4 || '****').slice(-4),
          expMonth: Number(card.exp_month) || 0,
          expYear: Number(card.exp_year) || 0,
          funding: String(card.funding || 'credit'),
          isDefault: existing.length === 0,
        };
        const merged = [
          summary,
          ...existing.filter((m) => m.id !== summary.id),
        ];
        billingStore.setPaymentMethods(organizationId, merged);
        if (summary.isDefault) {
          billingStore.updateSubscription(organizationId, {
            defaultPaymentMethod: summary,
          });
        }
      } else if (event.type === 'payment_method.detached' && pmId) {
        const remaining = existing.filter((m) => m.id !== pmId);
        billingStore.setPaymentMethods(organizationId, remaining);
        const currentSub =
          billingStore.getOrInitializeSubscription(organizationId);
        if (currentSub.defaultPaymentMethod?.id === pmId) {
          billingStore.updateSubscription(organizationId, {
            defaultPaymentMethod: remaining[0] || null,
          });
        }
      }

      billingStore.appendBillingEvent({
        organizationId,
        eventType: event.type,
        status: 'info',
        source: 'stripe_webhook',
        stripeEventId: event.id,
        summary: `Tokenized payment method ${event.type === 'payment_method.attached' ? 'attached' : 'detached'}.`,
      });
    }

    billingStore.markWebhookProcessed(event.id);
    return {
      received: true,
      eventId: event.id,
      eventType: event.type,
      duplicate: false,
      organizationId,
    };
  } catch (err) {
    logger.error('Failed processing verified Stripe webhook', {
      eventId: event.id,
      eventType: event.type,
      organizationId,
      error: err instanceof Error ? err.message : 'Unknown error',
    });
    throw err;
  }
}
