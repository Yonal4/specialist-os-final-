import Stripe from 'stripe';
import { env } from '../../config/env.ts';
import {
  AppError,
  ServiceUnavailableError,
  ValidationError,
} from '../errors.ts';
import {
  getStripeSecretKey,
  getStripeWebhookSecret,
  resolvePlanFromStripePriceId,
} from './plans.ts';
import type {
  PaymentProvider,
  VerifiedStripeCheckoutSession,
  VerifiedStripeInvoice,
  VerifiedStripeSubscription,
  VerifiedWebhookEvent,
} from './provider.ts';
import type {
  BillingInterval,
  BillingInvoiceStatus,
  PaymentMethodSummary,
  PlanId,
  SubscriptionStatus,
} from './types.ts';

function toIsoFromUnix(seconds?: number | null): string {
  if (!seconds || !Number.isFinite(seconds)) return '';
  return new Date(seconds * 1000).toISOString();
}

function normalizeStatus(raw?: string | null): SubscriptionStatus {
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

function normalizeInvoiceStatus(raw?: string | null): BillingInvoiceStatus {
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

function extractPaymentMethodSummary(
  pm: Stripe.PaymentMethod | string | null | undefined,
  isDefault = false
): PaymentMethodSummary | null {
  if (!pm || typeof pm === 'string') return null;
  if (!pm.card) return null;
  return {
    id: pm.id,
    brand: (pm.card.brand || 'card').toUpperCase(),
    last4: pm.card.last4 || '****',
    expMonth: pm.card.exp_month || 0,
    expYear: pm.card.exp_year || 0,
    funding: pm.card.funding || 'credit',
    isDefault,
  };
}

function normalizeSubscription(
  sub: Stripe.Subscription
): VerifiedStripeSubscription {
  const firstItem = sub.items?.data?.[0];
  const priceId =
    typeof firstItem?.price === 'string'
      ? firstItem.price
      : firstItem?.price?.id || '';

  const resolvedFromPrice = priceId
    ? resolvePlanFromStripePriceId(priceId)
    : null;

  const metaPlan = sub.metadata?.targetPlan as PlanId | undefined;
  const metaInterval = sub.metadata?.billingInterval as
    | BillingInterval
    | undefined;

  const currentPeriodStartSec =
    firstItem?.current_period_start ?? sub.start_date ?? Math.floor(Date.now() / 1000);
  const currentPeriodEndSec =
    firstItem?.current_period_end ?? currentPeriodStartSec + 30 * 24 * 60 * 60;

  const customerId =
    typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || '';

  return {
    stripeSubscriptionId: sub.id,
    stripeCustomerId: customerId,
    stripePriceId: priceId,
    plan:
      resolvedFromPrice?.plan ||
      (metaPlan === 'business' || metaPlan === 'enterprise' || metaPlan === 'starter'
        ? metaPlan
        : null),
    billingInterval:
      resolvedFromPrice?.interval ||
      (metaInterval === 'monthly' || metaInterval === 'annual'
        ? metaInterval
        : firstItem?.price?.recurring?.interval === 'year'
          ? 'annual'
          : 'monthly'),
    status: normalizeStatus(sub.status),
    currentPeriodStart: toIsoFromUnix(currentPeriodStartSec),
    currentPeriodEnd: toIsoFromUnix(currentPeriodEndSec),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    canceledAt: toIsoFromUnix(sub.canceled_at),
    defaultPaymentMethod: extractPaymentMethodSummary(
      sub.default_payment_method,
      true
    ),
    metadataOrganizationId: (sub.metadata?.organizationId || '').trim(),
  };
}

function normalizeInvoice(inv: Stripe.Invoice): VerifiedStripeInvoice {
  const customerId =
    typeof inv.customer === 'string' ? inv.customer : inv.customer?.id || '';
  const parentSub = inv.parent?.subscription_details?.subscription;
  const subscriptionId =
    typeof parentSub === 'string' ? parentSub : parentSub?.id || '';

  return {
    stripeInvoiceId: inv.id,
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    number: inv.number || inv.id,
    status: normalizeInvoiceStatus(inv.status),
    currency: (inv.currency || 'usd').toUpperCase(),
    amountDueCents: Math.max(0, inv.amount_due || 0),
    amountPaidCents: Math.max(0, inv.amount_paid || 0),
    amountRemainingCents: Math.max(0, inv.amount_remaining || 0),
    periodStart: toIsoFromUnix(inv.period_start),
    periodEnd: toIsoFromUnix(inv.period_end),
    hostedInvoiceUrl: inv.hosted_invoice_url || '',
    invoicePdfUrl: inv.invoice_pdf || '',
    billingReason: inv.billing_reason || 'subscription',
    createdAt: toIsoFromUnix(inv.created) || new Date().toISOString(),
    latestPaymentError: '',
  };
}

function wrapStripeError(err: unknown, fallbackMessage: string): never {
  if (err instanceof AppError) throw err;
  if (err instanceof Stripe.errors.StripeSignatureVerificationError) {
    throw new ValidationError('Invalid Stripe webhook signature.');
  }
  if (err instanceof Stripe.errors.StripeAuthenticationError) {
    throw new ServiceUnavailableError(
      'Stripe server credentials are invalid or unauthorized.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }
  if (err instanceof Stripe.errors.StripeInvalidRequestError) {
    throw new ValidationError(err.message || fallbackMessage);
  }
  throw new AppError(
    err instanceof Error ? err.message : fallbackMessage,
    502,
    'PAYMENT_PROVIDER_ERROR'
  );
}

class OfficialStripeProvider implements PaymentProvider {
  public readonly id = 'stripe' as const;

  private getClient(): Stripe {
    const key = getStripeSecretKey();
    if (!key) {
      throw new ServiceUnavailableError(
        'Stripe billing is not configured on the server. Set STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and Stripe price IDs to enable live checkout.',
        'PROVIDER_NOT_CONFIGURED'
      );
    }
    return new Stripe(key);
  }

  isConfigured(): boolean {
    return Boolean(getStripeSecretKey());
  }

  isWebhookConfigured(): boolean {
    return Boolean(getStripeWebhookSecret());
  }

  async ensureCustomer(params: {
    organizationId: string;
    organizationName: string;
    email?: string;
    existingCustomerId?: string;
  }): Promise<string> {
    const stripe = this.getClient();
    if (params.existingCustomerId) {
      try {
        const existing = await stripe.customers.retrieve(
          params.existingCustomerId
        );
        if (!('deleted' in existing && existing.deleted)) {
          return existing.id;
        }
      } catch {
        // Re-create if orphaned
      }
    }

    try {
      const created = await stripe.customers.create({
        name: params.organizationName.slice(0, 120),
        email: params.email || undefined,
        metadata: {
          organizationId: params.organizationId,
        },
      });
      return created.id;
    } catch (err) {
      wrapStripeError(err, 'Failed to initialize Stripe customer.');
    }
  }

  async createCheckoutSession(params: {
    organizationId: string;
    customerId: string;
    priceId: string;
    targetPlan: Exclude<PlanId, 'starter'>;
    billingInterval: BillingInterval;
    successUrl: string;
    cancelUrl: string;
    actorUserId: string;
  }): Promise<{ sessionId: string; url: string }> {
    const stripe = this.getClient();
    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: params.customerId,
        line_items: [{ price: params.priceId, quantity: 1 }],
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
        allow_promotion_codes: true,
        billing_address_collection: 'auto',
        client_reference_id: params.organizationId,
        metadata: {
          organizationId: params.organizationId,
          targetPlan: params.targetPlan,
          billingInterval: params.billingInterval,
          actorUserId: params.actorUserId,
        },
        subscription_data: {
          metadata: {
            organizationId: params.organizationId,
            targetPlan: params.targetPlan,
            billingInterval: params.billingInterval,
          },
        },
      });
      if (!session.url) {
        throw new AppError(
          'Stripe checkout session did not return a launch URL.',
          502,
          'PAYMENT_PROVIDER_ERROR'
        );
      }
      return { sessionId: session.id, url: session.url };
    } catch (err) {
      wrapStripeError(err, 'Unable to create Stripe checkout session.');
    }
  }

  async createBillingPortalSession(params: {
    customerId: string;
    returnUrl: string;
  }): Promise<{ sessionId: string; url: string }> {
    const stripe = this.getClient();
    try {
      const portal = await stripe.billingPortal.sessions.create({
        customer: params.customerId,
        return_url: params.returnUrl,
      });
      return { sessionId: portal.id, url: portal.url };
    } catch (err) {
      wrapStripeError(err, 'Unable to open Stripe Billing Portal session.');
    }
  }

  async retrieveCheckoutSession(
    sessionId: string
  ): Promise<VerifiedStripeCheckoutSession> {
    const stripe = this.getClient();
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const customerId =
        typeof session.customer === 'string'
          ? session.customer
          : session.customer?.id || '';
      const subscriptionId =
        typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription?.id || '';

      const metaPlan = session.metadata?.targetPlan as PlanId | undefined;
      const metaInterval = session.metadata?.billingInterval as
        | BillingInterval
        | undefined;

      return {
        id: session.id,
        mode: session.mode || 'subscription',
        status: session.status || 'open',
        paymentStatus: session.payment_status || 'unpaid',
        customerId,
        subscriptionId,
        metadataOrganizationId: (
          session.metadata?.organizationId ||
          session.client_reference_id ||
          ''
        ).trim(),
        metadataTargetPlan:
          metaPlan === 'business' || metaPlan === 'enterprise' ? metaPlan : null,
        metadataInterval:
          metaInterval === 'monthly' || metaInterval === 'annual'
            ? metaInterval
            : null,
      };
    } catch (err) {
      wrapStripeError(err, 'Unable to verify Stripe checkout session.');
    }
  }

  async retrieveSubscription(
    subscriptionId: string
  ): Promise<VerifiedStripeSubscription> {
    const stripe = this.getClient();
    try {
      const sub = await stripe.subscriptions.retrieve(subscriptionId, {
        expand: ['default_payment_method'],
      });
      return normalizeSubscription(sub);
    } catch (err) {
      wrapStripeError(err, 'Unable to verify Stripe subscription.');
    }
  }

  async listCustomerSubscriptions(
    customerId: string
  ): Promise<VerifiedStripeSubscription[]> {
    const stripe = this.getClient();
    try {
      const res = await stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 10,
        expand: ['data.default_payment_method'],
      });
      return res.data.map(normalizeSubscription);
    } catch (err) {
      wrapStripeError(err, 'Unable to fetch Stripe customer subscriptions.');
    }
  }

  async updateSubscriptionPlan(params: {
    subscriptionId: string;
    priceId: string;
    targetPlan: Exclude<PlanId, 'starter'>;
    billingInterval: BillingInterval;
  }): Promise<VerifiedStripeSubscription> {
    const stripe = this.getClient();
    try {
      const current = await stripe.subscriptions.retrieve(params.subscriptionId);
      const itemId = current.items.data[0]?.id;
      if (!itemId) {
        throw new ValidationError(
          'Existing Stripe subscription has no modifiable line item.'
        );
      }
      const updated = await stripe.subscriptions.update(params.subscriptionId, {
        items: [{ id: itemId, price: params.priceId }],
        proration_behavior: 'create_prorations',
        cancel_at_period_end: false,
        metadata: {
          ...current.metadata,
          targetPlan: params.targetPlan,
          billingInterval: params.billingInterval,
        },
        expand: ['default_payment_method'],
      });
      return normalizeSubscription(updated);
    } catch (err) {
      wrapStripeError(err, 'Unable to update Stripe subscription plan.');
    }
  }

  async cancelSubscriptionAtPeriodEnd(
    subscriptionId: string
  ): Promise<VerifiedStripeSubscription> {
    const stripe = this.getClient();
    try {
      const updated = await stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: true,
        expand: ['default_payment_method'],
      });
      return normalizeSubscription(updated);
    } catch (err) {
      wrapStripeError(err, 'Unable to schedule Stripe subscription cancellation.');
    }
  }

  async reactivateSubscription(
    subscriptionId: string
  ): Promise<VerifiedStripeSubscription> {
    const stripe = this.getClient();
    try {
      const updated = await stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: false,
        expand: ['default_payment_method'],
      });
      return normalizeSubscription(updated);
    } catch (err) {
      wrapStripeError(err, 'Unable to reactivate Stripe subscription.');
    }
  }

  async listCustomerPaymentMethods(
    customerId: string,
    defaultPaymentMethodId?: string
  ): Promise<PaymentMethodSummary[]> {
    const stripe = this.getClient();
    try {
      const list = await stripe.paymentMethods.list({
        customer: customerId,
        type: 'card',
        limit: 10,
      });
      return list.data
        .map((pm) =>
          extractPaymentMethodSummary(
            pm,
            Boolean(defaultPaymentMethodId && pm.id === defaultPaymentMethodId)
          )
        )
        .filter((item): item is PaymentMethodSummary => item !== null);
    } catch (err) {
      wrapStripeError(err, 'Unable to list tokenized payment methods.');
    }
  }

  async listCustomerInvoices(
    customerId: string,
    limit = 20
  ): Promise<VerifiedStripeInvoice[]> {
    const stripe = this.getClient();
    try {
      const list = await stripe.invoices.list({
        customer: customerId,
        limit,
      });
      return list.data.map(normalizeInvoice);
    } catch (err) {
      wrapStripeError(err, 'Unable to fetch Stripe invoices.');
    }
  }

  verifyWebhookEvent(
    rawBody: Buffer,
    signatureHeader: string
  ): VerifiedWebhookEvent {
    const webhookSecret = getStripeWebhookSecret();
    if (!webhookSecret) {
      throw new ServiceUnavailableError(
        'Stripe webhook secret is not configured on the server.',
        'PROVIDER_NOT_CONFIGURED'
      );
    }
    if (!rawBody || rawBody.length === 0) {
      throw new ValidationError('Empty webhook payload.');
    }
    if (!signatureHeader || !signatureHeader.trim()) {
      throw new ValidationError('Missing Stripe-Signature header.');
    }

    try {
      const stripe = new Stripe(getStripeSecretKey() || 'sk_webhook_verify_placeholder');
      const event = stripe.webhooks.constructEvent(
        rawBody,
        signatureHeader,
        webhookSecret
      );
      return {
        id: event.id,
        type: event.type,
        dataObject: event.data.object as unknown as Record<string, unknown>,
      };
    } catch (err) {
      wrapStripeError(err, 'Webhook signature verification failed.');
    }
  }
}

const defaultProvider = new OfficialStripeProvider();
let testProviderOverride: PaymentProvider | null = null;

export function getPaymentProvider(): PaymentProvider {
  if (
    testProviderOverride &&
    (process.env.NODE_ENV === 'test' || env.NODE_ENV === 'test')
  ) {
    return testProviderOverride;
  }
  return defaultProvider;
}

export function setPaymentProviderForTesting(
  provider: PaymentProvider | null
): void {
  if (process.env.NODE_ENV !== 'test' && env.NODE_ENV !== 'test') {
    throw new Error('Test payment provider override is only allowed in test mode.');
  }
  testProviderOverride = provider;
}
