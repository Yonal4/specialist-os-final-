import { z } from 'zod';
import { env } from '../../config/env.ts';
import { ValidationError } from '../errors.ts';

export const PLAN_IDS = ['starter', 'business', 'enterprise'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const BILLING_INTERVALS = ['monthly', 'annual'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const SUBSCRIPTION_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'canceled',
  'incomplete',
  'unpaid',
  'paused',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const USAGE_METRIC_KEYS = [
  'teamMembers',
  'aiRequests',
  'aiTokens',
  'agentRuns',
  'workflowRuns',
  'documents',
] as const;
export type UsageMetricKey = (typeof USAGE_METRIC_KEYS)[number];

export interface PlanLimits {
  teamMembers: number;
  aiRequests: number;
  aiTokens: number;
  agentRuns: number;
  workflowRuns: number;
  documents: number;
}

export interface BillingPlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  description: string;
  badge: string;
  highlighted: boolean;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  currency: 'USD';
  limits: PlanLimits;
  features: string[];
  stripeMonthlyConfigured: boolean;
  stripeAnnualConfigured: boolean;
}

export interface PlanComparisonRow {
  id: string;
  label: string;
  category: 'Quotas' | 'Platform' | 'Security & Governance';
  starter: string;
  business: string;
  enterprise: string;
}

export interface PaymentMethodSummary {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  funding: string;
  isDefault: boolean;
}

export interface OrganizationSubscriptionRecord {
  id: string;
  organizationId: string;
  plan: PlanId;
  effectiveLimitPlan: PlanId;
  billingInterval: BillingInterval;
  status: SubscriptionStatus;
  provider: 'stripe' | 'none';
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripePriceId: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string;
  pastDueSince: string;
  latestInvoiceId: string;
  latestPaymentError: string;
  defaultPaymentMethod: PaymentMethodSummary | null;
  lastVerifiedSyncAt: string;
  createdAt: string;
  updatedAt: string;
}

export type BillingInvoiceStatus =
  | 'draft'
  | 'open'
  | 'paid'
  | 'void'
  | 'uncollectible';

export interface BillingInvoiceRecord {
  id: string;
  organizationId: string;
  stripeInvoiceId: string;
  number: string;
  status: BillingInvoiceStatus;
  currency: string;
  amountDueCents: number;
  amountPaidCents: number;
  amountRemainingCents: number;
  periodStart: string;
  periodEnd: string;
  hostedInvoiceUrl: string;
  invoicePdfUrl: string;
  billingReason: string;
  createdAt: string;
}

export type BillingEventStatus = 'info' | 'success' | 'warning' | 'error';

export interface BillingEventLogRecord {
  id: string;
  organizationId: string;
  eventType: string;
  status: BillingEventStatus;
  source: 'stripe_webhook' | 'stripe_sync' | 'billing_api' | 'quota_enforcement';
  stripeEventId: string;
  actorUserId: string;
  actorEmail: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export type UsageWarningLevel = 'ok' | 'warning' | 'exceeded';

export interface UsageMetricStatus {
  metric: UsageMetricKey;
  label: string;
  unit: string;
  used: number;
  limit: number;
  remaining: number;
  percentUsed: number;
  warningLevel: UsageWarningLevel;
}

export interface BillingUsageSummary {
  organizationId: string;
  periodStart: string;
  periodEnd: string;
  effectivePlan: PlanId;
  metrics: UsageMetricStatus[];
  warnings: Array<{
    metric: UsageMetricKey;
    level: 'warning' | 'exceeded';
    message: string;
  }>;
  hasWarnings: boolean;
  hasExceeded: boolean;
}

export interface StripeConfigurationStatus {
  provider: 'stripe';
  configured: boolean;
  webhookConfigured: boolean;
  publishableKeyConfigured: boolean;
  configuredPrices: {
    businessMonthly: boolean;
    businessAnnual: boolean;
    enterpriseMonthly: boolean;
    enterpriseAnnual: boolean;
  };
  missingEnvVars: string[];
}

export interface BillingOverviewResponse {
  organizationId: string;
  organizationName: string;
  capabilities: {
    canViewBilling: boolean;
    canManageBilling: boolean;
  };
  providerStatus: StripeConfigurationStatus;
  plans: BillingPlanDefinition[];
  comparisonRows: PlanComparisonRow[];
  subscription: OrganizationSubscriptionRecord;
  paymentMethods: PaymentMethodSummary[];
  invoices: BillingInvoiceRecord[];
  billingEvents: BillingEventLogRecord[];
  usage: BillingUsageSummary;
}

const RAW_CARD_KEY_PATTERN =
  /^(card_?number|pan|primary_?account_?number|cvc|cvv|cid|security_?code|raw_?card|track_?data|card_?exp|exp_?month|exp_?year)$/i;

export function containsForbiddenRawCardFields(
  value: unknown,
  seen = new Set<unknown>()
): string | null {
  if (!value || typeof value !== 'object') return null;
  if (seen.has(value)) return null;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = containsForbiddenRawCardFields(item, seen);
      if (hit) return hit;
    }
    return null;
  }

  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (RAW_CARD_KEY_PATTERN.test(k.trim())) {
      return k;
    }
    const nested = containsForbiddenRawCardFields(v, seen);
    if (nested) return nested;
  }
  return null;
}

function withNoRawCardGuard<T extends z.ZodTypeAny>(schema: T) {
  return schema.superRefine((val, ctx) => {
    const forbiddenKey = containsForbiddenRawCardFields(val);
    if (forbiddenKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Raw payment card field "${forbiddenKey}" is strictly prohibited. Use tokenized Stripe Checkout or Billing Portal.`,
      });
    }
  });
}

export const billingOrgQuerySchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
});

export const checkoutSessionSchema = withNoRawCardGuard(
  z
    .object({
      organizationId: z.string().trim().min(1).max(128),
      plan: z.enum(['business', 'enterprise']),
      billingInterval: z.enum(BILLING_INTERVALS).default('monthly'),
      successPath: z.string().trim().max(300).optional(),
      cancelPath: z.string().trim().max(300).optional(),
    })
    .passthrough()
);

export const portalSessionSchema = withNoRawCardGuard(
  z
    .object({
      organizationId: z.string().trim().min(1).max(128),
      returnPath: z.string().trim().max(300).optional(),
    })
    .passthrough()
);

export const syncBillingSchema = withNoRawCardGuard(
  z
    .object({
      organizationId: z.string().trim().min(1).max(128),
      checkoutSessionId: z.string().trim().min(4).max(200).optional(),
    })
    .passthrough()
);

export const changePlanSchema = withNoRawCardGuard(
  z
    .object({
      organizationId: z.string().trim().min(1).max(128),
      targetPlan: z.enum(PLAN_IDS),
      billingInterval: z.enum(BILLING_INTERVALS).optional(),
    })
    .passthrough()
);

export const cancelSubscriptionSchema = withNoRawCardGuard(
  z
    .object({
      organizationId: z.string().trim().min(1).max(128),
      reason: z.string().trim().max(400).optional(),
    })
    .passthrough()
);

export const reactivateSubscriptionSchema = withNoRawCardGuard(
  z
    .object({
      organizationId: z.string().trim().min(1).max(128),
    })
    .passthrough()
);

/**
 * Ensures any Stripe return/success/cancel URL stays strictly within our configured
 * application origin, preventing open-redirect vulnerabilities.
 */
export function buildSafeAppReturnUrl(
  candidatePathOrUrl: string | undefined,
  fallbackHashPath: string,
  extraQuery?: Record<string, string>
): string {
  const baseOrigin = (() => {
    try {
      return new URL(env.APP_URL || 'http://localhost:3000').origin;
    } catch {
      return 'http://localhost:3000';
    }
  })();

  let targetUrl: URL;
  const raw = (candidatePathOrUrl || '').trim();
  if (!raw) {
    targetUrl = new URL(`${baseOrigin}/${fallbackHashPath.replace(/^\/+/, '')}`);
  } else if (raw.startsWith('#') || raw.startsWith('/')) {
    targetUrl = new URL(raw.startsWith('#') ? `/${raw}` : raw, baseOrigin);
  } else {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new ValidationError('Invalid return URL supplied.');
    }
    if (parsed.origin !== baseOrigin) {
      throw new ValidationError(
        'Return URL must remain on the Specialist OS application origin.'
      );
    }
    targetUrl = parsed;
  }

  if (extraQuery) {
    const params = new URLSearchParams(extraQuery);
    const existingHash = targetUrl.hash;
    if (existingHash) {
      const [hashRoute, hashQuery = ''] = existingHash.split('?');
      const hashParams = new URLSearchParams(hashQuery);
      for (const [k, v] of params.entries()) {
        if (k === 'session_id' && v === '{CHECKOUT_SESSION_ID}') continue;
        hashParams.set(k, v);
      }
      const serialized = hashParams.toString();
      targetUrl.hash = serialized ? `${hashRoute}?${serialized}` : hashRoute;
    }
  }

  let finalStr = targetUrl.toString();
  if (extraQuery?.session_id === '{CHECKOUT_SESSION_ID}') {
    const sep = finalStr.includes('#billing?') ? '&' : finalStr.includes('#billing') ? '?' : '?';
    if (!finalStr.includes('{CHECKOUT_SESSION_ID}')) {
      finalStr = `${finalStr}${sep}session_id={CHECKOUT_SESSION_ID}`;
    }
  }
  return finalStr;
}
