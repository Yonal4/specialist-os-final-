process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import Stripe from 'stripe';
import { attachFinalErrorHandlers, createApiApp } from '../app.ts';
import type {
  PaymentProvider,
  VerifiedStripeCheckoutSession,
  VerifiedStripeInvoice,
  VerifiedStripeSubscription,
} from '../lib/billing/provider.ts';
import {
  getPaymentProvider,
  setPaymentProviderForTesting,
} from '../lib/billing/stripeProvider.ts';
import { signSessionCookieValue } from '../lib/crypto.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { agentStore } from '../services/agentStore.ts';
import { analyticsStore } from '../services/analyticsStore.ts';
import { billingStore } from '../services/billingStore.ts';
import { conversationStore } from '../services/conversationStore.ts';
import { documentStore } from '../services/documentStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { sessionStore } from '../services/sessionStore.ts';
import { teamStore } from '../services/teamStore.ts';
import { workflowStore } from '../services/workflowStore.ts';

function jsonHeaders(cookie: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Cookie: cookie,
    'X-Requested-With': 'XMLHttpRequest',
  };
}

function getHeaders(cookie: string): Record<string, string> {
  return { Cookie: cookie };
}

const TEST_WEBHOOK_SECRET = 'whsec_test_specialist_os_billing_secret_12345';
const stripeTestHelper = new Stripe('sk_test_specialist_os_helper');

function signStripeWebhookPayload(payloadObj: Record<string, unknown>): {
  rawBody: string;
  signature: string;
} {
  const rawBody = JSON.stringify(payloadObj);
  const signature = stripeTestHelper.webhooks.generateTestHeaderString({
    payload: rawBody,
    secret: TEST_WEBHOOK_SECRET,
  });
  return { rawBody, signature };
}

describe('Step 14 — Billing, Subscription & Usage Quota System', () => {
  let server: http.Server;
  let baseUrl: string;
  const realProvider = getPaymentProvider();

  let ownerCookie: string;
  let managerCookie: string;
  let employeeCookie: string;
  let unverifiedCookie: string;
  let rivalCookie: string;

  let acmeOrgId: string;
  let rivalOrgId: string;

  const savedEnv: Record<string, string | undefined> = {};

  function setStripeTestEnv(configured: boolean) {
    const keys = [
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_PRICE_BUSINESS_MONTHLY',
      'STRIPE_PRICE_BUSINESS_ANNUAL',
      'STRIPE_PRICE_ENTERPRISE_MONTHLY',
      'STRIPE_PRICE_ENTERPRISE_ANNUAL',
    ];
    for (const k of keys) {
      if (!(k in savedEnv)) {
        savedEnv[k] = process.env[k];
      }
      if (configured) {
        if (k === 'STRIPE_SECRET_KEY') process.env[k] = 'sk_test_mock_configured';
        else if (k === 'STRIPE_WEBHOOK_SECRET') process.env[k] = TEST_WEBHOOK_SECRET;
        else if (k === 'STRIPE_PRICE_BUSINESS_MONTHLY') process.env[k] = 'price_biz_mo';
        else if (k === 'STRIPE_PRICE_BUSINESS_ANNUAL') process.env[k] = 'price_biz_yr';
        else if (k === 'STRIPE_PRICE_ENTERPRISE_MONTHLY') process.env[k] = 'price_ent_mo';
        else if (k === 'STRIPE_PRICE_ENTERPRISE_ANNUAL') process.env[k] = 'price_ent_yr';
      } else {
        process.env[k] = '';
      }
    }
  }

  function createStubStripeProvider(options?: {
    checkoutSessionOrgId?: string;
    checkoutPaymentStatus?: string;
    subscriptionStatus?: VerifiedStripeSubscription['status'];
    plan?: 'business' | 'enterprise';
  }): {
    provider: PaymentProvider;
    state: {
      canceledAtPeriodEnd: boolean;
      currentPlan: 'business' | 'enterprise';
      currentInterval: 'monthly' | 'annual';
    };
  } {
    const state = {
      canceledAtPeriodEnd: false,
      currentPlan: options?.plan || ('business' as 'business' | 'enterprise'),
      currentInterval: 'monthly' as 'monthly' | 'annual',
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const periodStart = new Date((nowSec - 60) * 1000).toISOString();
    const periodEnd = new Date((nowSec + 30 * 86400) * 1000).toISOString();

    const buildSub = (orgId: string): VerifiedStripeSubscription => ({
      stripeSubscriptionId: 'sub_test_verified_123',
      stripeCustomerId: 'cus_test_verified_123',
      stripePriceId: state.currentPlan === 'enterprise' ? 'price_ent_mo' : 'price_biz_mo',
      plan: state.currentPlan,
      billingInterval: state.currentInterval,
      status: options?.subscriptionStatus || 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: state.canceledAtPeriodEnd,
      canceledAt: state.canceledAtPeriodEnd ? new Date().toISOString() : '',
      defaultPaymentMethod: {
        id: 'pm_test_visa_4242',
        brand: 'VISA',
        last4: '4242',
        expMonth: 12,
        expYear: 2029,
        funding: 'credit',
        isDefault: true,
      },
      metadataOrganizationId: orgId,
    });

    const provider: PaymentProvider = {
      id: 'stripe',
      isConfigured: () => Boolean(process.env.STRIPE_SECRET_KEY),
      isWebhookConfigured: () => Boolean(process.env.STRIPE_WEBHOOK_SECRET),
      ensureCustomer: async () => 'cus_test_verified_123',
      createCheckoutSession: async (params) => ({
        sessionId: 'cs_test_verified_999',
        url: `https://checkout.stripe.com/c/pay/cs_test_verified_999?plan=${params.targetPlan}`,
      }),
      createBillingPortalSession: async () => ({
        sessionId: 'bps_test_verified_888',
        url: 'https://billing.stripe.com/p/session/bps_test_verified_888',
      }),
      retrieveCheckoutSession: async (sessionId): Promise<VerifiedStripeCheckoutSession> => ({
        id: sessionId,
        mode: 'subscription',
        status: 'complete',
        paymentStatus: options?.checkoutPaymentStatus || 'paid',
        customerId: 'cus_test_verified_123',
        subscriptionId: 'sub_test_verified_123',
        metadataOrganizationId: options?.checkoutSessionOrgId ?? acmeOrgId,
        metadataTargetPlan: state.currentPlan,
        metadataInterval: state.currentInterval,
      }),
      retrieveSubscription: async () =>
        buildSub(options?.checkoutSessionOrgId ?? acmeOrgId),
      listCustomerSubscriptions: async () => [
        buildSub(options?.checkoutSessionOrgId ?? acmeOrgId),
      ],
      updateSubscriptionPlan: async (params) => {
        state.currentPlan = params.targetPlan as 'business' | 'enterprise';
        state.currentInterval = params.billingInterval;
        state.canceledAtPeriodEnd = false;
        return buildSub(acmeOrgId);
      },
      cancelSubscriptionAtPeriodEnd: async () => {
        state.canceledAtPeriodEnd = true;
        return buildSub(acmeOrgId);
      },
      reactivateSubscription: async () => {
        state.canceledAtPeriodEnd = false;
        return buildSub(acmeOrgId);
      },
      listCustomerPaymentMethods: async () => [
        {
          id: 'pm_test_visa_4242',
          brand: 'VISA',
          last4: '4242',
          expMonth: 12,
          expYear: 2029,
          funding: 'credit',
          isDefault: true,
        },
      ],
      listCustomerInvoices: async (): Promise<VerifiedStripeInvoice[]> => [
        {
          stripeInvoiceId: 'in_test_001',
          stripeCustomerId: 'cus_test_verified_123',
          stripeSubscriptionId: 'sub_test_verified_123',
          number: 'INV-2026-0001',
          status: 'paid',
          currency: 'USD',
          amountDueCents: 4900,
          amountPaidCents: 4900,
          amountRemainingCents: 0,
          periodStart,
          periodEnd,
          hostedInvoiceUrl: 'https://invoice.stripe.com/i/test_001',
          invoicePdfUrl: 'https://invoice.stripe.com/i/test_001/pdf',
          billingReason: 'subscription_create',
          createdAt: new Date().toISOString(),
          latestPaymentError: '',
        },
      ],
      verifyWebhookEvent: (rawBody, sig) =>
        realProvider.verifyWebhookEvent(rawBody, sig),
    };

    return { provider, state };
  }

  before(async () => {
    const app = createApiApp();
    attachFinalErrorHandlers(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address && typeof address === 'object') {
          baseUrl = `http://127.0.0.1:${address.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    setPaymentProviderForTesting(null);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    setPaymentProviderForTesting(null);
    setStripeTestEnv(false);

    billingStore.clearAllForTesting();
    analyticsStore.clearAllForTesting();
    sessionStore.clearAllForTesting();
    organizationStore.clearAllForTesting();
    teamStore.clearAllForTesting();
    conversationStore.clearAllForTesting();
    agentStore.clearAllForTesting();
    documentStore.clearAllForTesting();
    workflowStore.clearAllForTesting();

    const sOwner = sessionStore.createSession({
      userId: 'user_owner',
      email: 'owner@acme.test',
      displayName: 'Olivia Owner',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    ownerCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sOwner.rawToken)}`;

    const sMgr = sessionStore.createSession({
      userId: 'user_mgr',
      email: 'mgr@acme.test',
      displayName: 'Morgan Manager',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    managerCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sMgr.rawToken)}`;

    const sEmp = sessionStore.createSession({
      userId: 'user_emp',
      email: 'emp@acme.test',
      displayName: 'Evan Employee',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    employeeCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sEmp.rawToken)}`;

    const sUnverified = sessionStore.createSession({
      userId: 'user_unverified',
      email: 'pending@acme.test',
      displayName: 'Pending',
      emailVerified: false,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    unverifiedCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sUnverified.rawToken)}`;

    const sRival = sessionStore.createSession({
      userId: 'user_rival',
      email: 'ceo@rival.test',
      displayName: 'Rival Owner',
      emailVerified: true,
      authProvider: 'password',
      deviceLabel: 'Test',
    });
    rivalCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sRival.rawToken)}`;

    teamStore.recordUserIdentity({
      userId: 'user_owner',
      email: 'owner@acme.test',
      displayName: 'Olivia Owner',
    });
    teamStore.recordUserIdentity({
      userId: 'user_mgr',
      email: 'mgr@acme.test',
      displayName: 'Morgan Manager',
    });
    teamStore.recordUserIdentity({
      userId: 'user_emp',
      email: 'emp@acme.test',
      displayName: 'Evan Employee',
    });

    const acme = organizationStore.createOrganization('user_owner', {
      name: 'Acme Billing Corp',
      industry: 'Technology & SaaS',
      companySize: '11-50',
      plan: 'enterprise', // Must be ignored server-side!
    });
    acmeOrgId = acme.organization.id;

    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_mgr',
      role: 'manager',
      status: 'active',
    });
    organizationStore.addMembershipForTesting({
      organizationId: acmeOrgId,
      userId: 'user_emp',
      role: 'employee',
      status: 'active',
    });

    const rival = organizationStore.createOrganization('user_rival', {
      name: 'Rival Labs',
      industry: 'Financial Services',
      companySize: '1-10',
    });
    rivalOrgId = rival.organization.id;
  });

  it('enforces RBAC, email verification, and multi-tenant isolation on billing endpoints', async () => {
    const unverifiedRes = await fetch(
      `${baseUrl}/api/v1/billing/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(unverifiedCookie) }
    );
    assert.equal(unverifiedRes.status, 403);

    // Employee denied billing:view
    const empRes = await fetch(
      `${baseUrl}/api/v1/billing/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(employeeCookie) }
    );
    assert.equal(empRes.status, 403);

    // Manager allowed billing:view (read-only), denied billing:manage
    const mgrOverview = await fetch(
      `${baseUrl}/api/v1/billing/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(managerCookie) }
    );
    assert.equal(mgrOverview.status, 200);
    const mgrBody = await mgrOverview.json();
    assert.equal(mgrBody.capabilities.canViewBilling, true);
    assert.equal(mgrBody.capabilities.canManageBilling, false);

    setStripeTestEnv(true);
    const mgrCheckout = await fetch(`${baseUrl}/api/v1/billing/checkout-session`, {
      method: 'POST',
      headers: jsonHeaders(managerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        plan: 'business',
        billingInterval: 'monthly',
      }),
    });
    assert.equal(mgrCheckout.status, 403);

    // Cross-tenant isolation: rival cannot read Acme billing
    const crossTenant = await fetch(
      `${baseUrl}/api/v1/billing/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(rivalCookie) }
    );
    assert.equal(crossTenant.status, 403);
    assert.ok(rivalOrgId);
  });

  it('prevents client-side plan escalation, cross-tenant checkout hijacking, and raw card input', async () => {
    // createOrganization forced plan to starter even though 'enterprise' was supplied
    const org = organizationStore.getOrganizationRaw(acmeOrgId);
    assert.equal(org?.plan, 'starter');

    // Direct PATCH /v1/organizations/:id trying to alter plan is blocked (403)
    const patchPlan = await fetch(`${baseUrl}/api/v1/organizations/${acmeOrgId}`, {
      method: 'PATCH',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({ plan: 'enterprise' }),
    });
    assert.equal(patchPlan.status, 403);

    // Raw card PAN / CVC rejection at Zod boundary
    setStripeTestEnv(true);
    const rawCardRes = await fetch(`${baseUrl}/api/v1/billing/checkout-session`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        plan: 'business',
        billingInterval: 'monthly',
        cardNumber: '4242424242424242',
        cvc: '123',
      }),
    });
    assert.equal(rawCardRes.status, 400);
    const rawCardBody = await rawCardRes.json();
    assert.equal(rawCardBody.error.code, 'VALIDATION_ERROR');

    // Cross-tenant checkoutSessionId rejected on sync
    const { provider } = createStubStripeProvider({
      checkoutSessionOrgId: rivalOrgId,
    });
    setPaymentProviderForTesting(provider);

    const hijackSync = await fetch(`${baseUrl}/api/v1/billing/sync`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        checkoutSessionId: 'cs_test_rival_session',
      }),
    });
    assert.equal(hijackSync.status, 403);
  });

  it('never fakes paid upgrades or checkout URLs when Stripe is unconfigured', async () => {
    setStripeTestEnv(false);

    const overviewRes = await fetch(
      `${baseUrl}/api/v1/billing/overview?organizationId=${acmeOrgId}`,
      { headers: getHeaders(ownerCookie) }
    );
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();
    assert.equal(overview.providerStatus.configured, false);
    assert.equal(overview.subscription.plan, 'starter');

    const checkoutRes = await fetch(`${baseUrl}/api/v1/billing/checkout-session`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        plan: 'business',
        billingInterval: 'monthly',
      }),
    });
    assert.equal(checkoutRes.status, 503);
    const checkoutErr = await checkoutRes.json();
    assert.equal(checkoutErr.error.code, 'PROVIDER_NOT_CONFIGURED');

    const syncRes = await fetch(`${baseUrl}/api/v1/billing/sync`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        checkoutSessionId: 'cs_fake_success',
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncBody = await syncRes.json();
    assert.equal(syncBody.verified, false);
    assert.equal(syncBody.overview.subscription.plan, 'starter');
  });

  it('verifies Stripe webhook HMAC signatures over raw bytes and executes full subscription lifecycle', async () => {
    setStripeTestEnv(true);
    const { provider } = createStubStripeProvider({ plan: 'business' });
    setPaymentProviderForTesting(provider);

    // 1. Create checkout session (returns official session URL, plan stays starter)
    const checkoutRes = await fetch(`${baseUrl}/api/v1/billing/checkout-session`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        plan: 'business',
        billingInterval: 'monthly',
      }),
    });
    assert.equal(checkoutRes.status, 200);
    const checkoutJson = await checkoutRes.json();
    assert.equal(checkoutJson.sessionId, 'cs_test_verified_999');
    assert.equal(
      organizationStore.getOrganizationRaw(acmeOrgId)?.plan,
      'starter',
      'checkout creation alone must not upgrade plan'
    );

    // 2. Reject missing & forged webhook signatures
    const unsignedWebhook = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'evt_bad_1', type: 'checkout.session.completed' }),
    });
    assert.equal(unsignedWebhook.status, 400);

    const forgedWebhook = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': 't=1700000000,v1=deadbeefforgedsignature',
      },
      body: JSON.stringify({ id: 'evt_bad_2', type: 'checkout.session.completed' }),
    });
    assert.equal(forgedWebhook.status, 400);

    // 3. Deliver validly signed checkout.session.completed webhook
    const completedEvent = {
      id: 'evt_checkout_completed_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_verified_999',
          object: 'checkout.session',
          customer: 'cus_test_verified_123',
          subscription: 'sub_test_verified_123',
          payment_status: 'paid',
          status: 'complete',
          client_reference_id: acmeOrgId,
          metadata: {
            organizationId: acmeOrgId,
            targetPlan: 'business',
            billingInterval: 'monthly',
          },
        },
      },
    };
    const signedCheckout = signStripeWebhookPayload(completedEvent);
    const webhookRes = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': signedCheckout.signature,
      },
      body: signedCheckout.rawBody,
    });
    assert.equal(webhookRes.status, 200);
    const webhookBody = await webhookRes.json();
    assert.equal(webhookBody.duplicate, false);
    assert.equal(webhookBody.organizationId, acmeOrgId);

    // Duplicate delivery is idempotent
    const dupRes = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': signedCheckout.signature,
      },
      body: signedCheckout.rawBody,
    });
    assert.equal(dupRes.status, 200);
    assert.equal((await dupRes.json()).duplicate, true);

    // Organization & subscription upgraded to Business, tokenized card + invoice stored
    assert.equal(organizationStore.getOrganizationRaw(acmeOrgId)?.plan, 'business');
    const bizOverview = await (
      await fetch(`${baseUrl}/api/v1/billing/overview?organizationId=${acmeOrgId}`, {
        headers: getHeaders(ownerCookie),
      })
    ).json();
    assert.equal(bizOverview.subscription.plan, 'business');
    assert.equal(bizOverview.subscription.status, 'active');
    assert.equal(bizOverview.subscription.defaultPaymentMethod?.last4, '4242');
    assert.equal(bizOverview.invoices.length, 1);
    assert.equal(bizOverview.invoices[0].number, 'INV-2026-0001');

    // 4. Invoice payment failure sets past_due
    const nowSec = Math.floor(Date.now() / 1000);
    const failedInvoiceEvent = {
      id: 'evt_invoice_failed_1',
      object: 'event',
      type: 'invoice.payment_failed',
      data: {
        object: {
          id: 'in_test_failed_002',
          object: 'invoice',
          customer: 'cus_test_verified_123',
          number: 'INV-2026-0002',
          status: 'open',
          currency: 'usd',
          amount_due: 4900,
          amount_paid: 0,
          amount_remaining: 4900,
          period_start: nowSec,
          period_end: nowSec + 30 * 86400,
          billing_reason: 'subscription_cycle',
          created: nowSec,
        },
      },
    };
    const signedFail = signStripeWebhookPayload(failedInvoiceEvent);
    const failRes = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': signedFail.signature,
      },
      body: signedFail.rawBody,
    });
    assert.equal(failRes.status, 200);
    assert.equal(
      billingStore.getOrInitializeSubscription(acmeOrgId).status,
      'past_due'
    );

    // 5. Cancel at period end & reactivate
    const cancelRes = await fetch(`${baseUrl}/api/v1/billing/cancel`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({ organizationId: acmeOrgId, reason: 'Testing pause' }),
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(
      (await cancelRes.json()).overview.subscription.cancelAtPeriodEnd,
      true
    );

    const reactivateRes = await fetch(`${baseUrl}/api/v1/billing/reactivate`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({ organizationId: acmeOrgId }),
    });
    assert.equal(reactivateRes.status, 200);
    assert.equal(
      (await reactivateRes.json()).overview.subscription.cancelAtPeriodEnd,
      false
    );

    // 6. Subscription deleted webhook reverts plan & effective limits back to starter
    const deletedEvent = {
      id: 'evt_sub_deleted_1',
      object: 'event',
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_test_verified_123',
          object: 'subscription',
          customer: 'cus_test_verified_123',
          status: 'canceled',
          cancel_at_period_end: false,
          canceled_at: nowSec,
          metadata: { organizationId: acmeOrgId, targetPlan: 'business' },
          items: { data: [{ price: { id: 'price_biz_mo' } }] },
        },
      },
    };
    const signedDel = signStripeWebhookPayload(deletedEvent);
    const delRes = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': signedDel.signature,
      },
      body: signedDel.rawBody,
    });
    assert.equal(delRes.status, 200);
    assert.equal(organizationStore.getOrganizationRaw(acmeOrgId)?.plan, 'starter');
    assert.equal(
      billingStore.getOrInitializeSubscription(acmeOrgId).effectiveLimitPlan,
      'starter'
    );
  });

  it('tracks live usage warnings at >=80% and enforces 402 USAGE_LIMIT_EXCEEDED until verified upgrade', async () => {
    // Seed 80 AI usage events -> triggers 80% warning on Starter (100 limit)
    for (let i = 0; i < 80; i++) {
      analyticsStore.recordUsageEvent({
        organizationId: acmeOrgId,
        userId: 'user_owner',
        module: 'ai_chat',
        sourceId: `msg_${i}`,
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        status: 'success',
        promptTokens: 50,
        completionTokens: 50,
        totalTokens: 100,
        latencyMs: 120,
      });
    }

    const warnOverview = await (
      await fetch(`${baseUrl}/api/v1/billing/overview?organizationId=${acmeOrgId}`, {
        headers: getHeaders(ownerCookie),
      })
    ).json();
    assert.equal(warnOverview.usage.hasWarnings, true);
    const aiMetric = warnOverview.usage.metrics.find(
      (m: { metric: string }) => m.metric === 'aiRequests'
    );
    assert.equal(aiMetric.used, 80);
    assert.equal(aiMetric.percentUsed, 80);
    assert.equal(aiMetric.warningLevel, 'warning');

    // Push to 100 AI requests -> live endpoints block with 402 USAGE_LIMIT_EXCEEDED
    for (let i = 80; i < 100; i++) {
      analyticsStore.recordUsageEvent({
        organizationId: acmeOrgId,
        userId: 'user_owner',
        module: 'ai_chat',
        sourceId: `msg_${i}`,
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        status: 'success',
        promptTokens: 50,
        completionTokens: 50,
        totalTokens: 100,
        latencyMs: 120,
      });
    }

    const conv = conversationStore.createConversation({
      organizationId: acmeOrgId,
      userId: 'user_owner',
      title: 'Quota Check',
    });

    const aiBlockRes = await fetch(
      `${baseUrl}/api/v1/ai/conversations/${conv.id}/messages`,
      {
        method: 'POST',
        headers: jsonHeaders(ownerCookie),
        body: JSON.stringify({ content: 'Hello over quota' }),
      }
    );
    assert.equal(aiBlockRes.status, 402);
    const aiBlockBody = await aiBlockRes.json();
    assert.equal(aiBlockBody.error.code, 'USAGE_LIMIT_EXCEEDED');

    const orchBlockRes = await fetch(`${baseUrl}/api/v1/orchestrator/run`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        prompt: 'Run orchestration over quota',
      }),
    });
    assert.equal(orchBlockRes.status, 402);
    assert.equal((await orchBlockRes.json()).error.code, 'USAGE_LIMIT_EXCEEDED');

    // Team seat limit on Starter = 5 (already 3 active members: owner, mgr, emp).
    // Sending 2 invitations succeeds (3 + 2 = 5); 3rd invitation must block with 402.
    const inv1 = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'seat4@acme.test',
        role: 'employee',
      }),
    });
    assert.equal(inv1.status, 201);

    const inv2 = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'seat5@acme.test',
        role: 'employee',
      }),
    });
    assert.equal(inv2.status, 201);

    const invBlocked = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'seat6@acme.test',
        role: 'employee',
      }),
    });
    assert.equal(invBlocked.status, 402);
    assert.equal((await invBlocked.json()).error.code, 'USAGE_LIMIT_EXCEEDED');

    // Upgrade to Business via signed Stripe webhook -> seat limit expands to 25 and unblocks!
    setStripeTestEnv(true);
    const { provider } = createStubStripeProvider({ plan: 'business' });
    setPaymentProviderForTesting(provider);

    const upgradeEvent = {
      id: 'evt_upgrade_unblock_1',
      object: 'event',
      type: 'customer.subscription.created',
      data: {
        object: {
          id: 'sub_test_verified_123',
          object: 'subscription',
          customer: 'cus_test_verified_123',
          status: 'active',
          metadata: {
            organizationId: acmeOrgId,
            targetPlan: 'business',
            billingInterval: 'monthly',
          },
          items: { data: [{ price: { id: 'price_biz_mo' } }] },
        },
      },
    };
    const signedUpgrade = signStripeWebhookPayload(upgradeEvent);
    const webhookRes = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': signedUpgrade.signature,
      },
      body: signedUpgrade.rawBody,
    });
    assert.equal(webhookRes.status, 200);

    const invAfterUpgrade = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: jsonHeaders(ownerCookie),
      body: JSON.stringify({
        organizationId: acmeOrgId,
        email: 'seat6@acme.test',
        role: 'employee',
      }),
    });
    assert.equal(invAfterUpgrade.status, 201);
  });
});
