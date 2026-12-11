import type {
  BillingInterval,
  BillingInvoiceRecord,
  PaymentMethodSummary,
  PlanId,
  SubscriptionStatus,
} from './types.ts';

export interface VerifiedStripeSubscription {
  stripeSubscriptionId: string;
  stripeCustomerId: string;
  stripePriceId: string;
  plan: PlanId | null;
  billingInterval: BillingInterval | null;
  status: SubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string;
  defaultPaymentMethod: PaymentMethodSummary | null;
  metadataOrganizationId: string;
}

export interface VerifiedStripeCheckoutSession {
  id: string;
  mode: string;
  status: string;
  paymentStatus: string;
  customerId: string;
  subscriptionId: string;
  metadataOrganizationId: string;
  metadataTargetPlan: PlanId | null;
  metadataInterval: BillingInterval | null;
}

export interface VerifiedStripeInvoice {
  stripeInvoiceId: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  number: string;
  status: BillingInvoiceRecord['status'];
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
  latestPaymentError: string;
}

export interface VerifiedWebhookEvent {
  id: string;
  type: string;
  dataObject: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly id: 'stripe';
  isConfigured(): boolean;
  isWebhookConfigured(): boolean;

  ensureCustomer(params: {
    organizationId: string;
    organizationName: string;
    email?: string;
    existingCustomerId?: string;
  }): Promise<string>;

  createCheckoutSession(params: {
    organizationId: string;
    customerId: string;
    priceId: string;
    targetPlan: Exclude<PlanId, 'starter'>;
    billingInterval: BillingInterval;
    successUrl: string;
    cancelUrl: string;
    actorUserId: string;
  }): Promise<{ sessionId: string; url: string }>;

  createBillingPortalSession(params: {
    customerId: string;
    returnUrl: string;
  }): Promise<{ sessionId: string; url: string }>;

  retrieveCheckoutSession(sessionId: string): Promise<VerifiedStripeCheckoutSession>;

  retrieveSubscription(
    subscriptionId: string
  ): Promise<VerifiedStripeSubscription>;

  listCustomerSubscriptions(
    customerId: string
  ): Promise<VerifiedStripeSubscription[]>;

  updateSubscriptionPlan(params: {
    subscriptionId: string;
    priceId: string;
    targetPlan: Exclude<PlanId, 'starter'>;
    billingInterval: BillingInterval;
  }): Promise<VerifiedStripeSubscription>;

  cancelSubscriptionAtPeriodEnd(
    subscriptionId: string
  ): Promise<VerifiedStripeSubscription>;

  reactivateSubscription(
    subscriptionId: string
  ): Promise<VerifiedStripeSubscription>;

  listCustomerPaymentMethods(
    customerId: string,
    defaultPaymentMethodId?: string
  ): Promise<PaymentMethodSummary[]>;

  listCustomerInvoices(
    customerId: string,
    limit?: number
  ): Promise<VerifiedStripeInvoice[]>;

  verifyWebhookEvent(
    rawBody: Buffer,
    signatureHeader: string
  ): VerifiedWebhookEvent;
}
