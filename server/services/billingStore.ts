import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { getEffectiveLimitPlan } from '../lib/billing/plans.ts';
import type {
  BillingEventLogRecord,
  BillingEventStatus,
  BillingInterval,
  BillingInvoiceRecord,
  OrganizationSubscriptionRecord,
  PaymentMethodSummary,
  PlanId,
  SubscriptionStatus,
} from '../lib/billing/types.ts';
import { assertValidTenantId } from '../lib/tenant.ts';

interface PersistedBillingSnapshot {
  subscriptions: OrganizationSubscriptionRecord[];
  paymentMethodsByOrg: Record<string, PaymentMethodSummary[]>;
  invoicesByOrg: Record<string, BillingInvoiceRecord[]>;
  eventsByOrg: Record<string, BillingEventLogRecord[]>;
  processedWebhookIds: string[];
}

const MAX_INVOICES_PER_ORG = 120;
const MAX_EVENTS_PER_ORG = 500;
const MAX_PROCESSED_WEBHOOK_IDS = 5000;

export function getCurrentCalendarBillingPeriod(referenceDate = new Date()): {
  periodStart: string;
  periodEnd: string;
} {
  const year = referenceDate.getUTCFullYear();
  const month = referenceDate.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0));
  return {
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
  };
}

class BillingStore {
  private readonly subscriptions = new Map<string, OrganizationSubscriptionRecord>();
  private readonly orgIdByCustomerId = new Map<string, string>();
  private readonly paymentMethodsByOrg = new Map<string, PaymentMethodSummary[]>();
  private readonly invoicesByOrg = new Map<string, BillingInvoiceRecord[]>();
  private readonly eventsByOrg = new Map<string, BillingEventLogRecord[]>();
  private readonly processedWebhookIds = new Set<string>();
  private readonly processedWebhookOrder: string[] = [];

  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'billing.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedBillingSnapshot;

      for (const sub of parsed.subscriptions || []) {
        this.subscriptions.set(sub.organizationId, sub);
        if (sub.stripeCustomerId) {
          this.orgIdByCustomerId.set(sub.stripeCustomerId, sub.organizationId);
        }
      }
      for (const [orgId, list] of Object.entries(parsed.paymentMethodsByOrg || {})) {
        this.paymentMethodsByOrg.set(orgId, list);
      }
      for (const [orgId, list] of Object.entries(parsed.invoicesByOrg || {})) {
        this.invoicesByOrg.set(orgId, list);
      }
      for (const [orgId, list] of Object.entries(parsed.eventsByOrg || {})) {
        this.eventsByOrg.set(orgId, list);
      }
      for (const eventId of parsed.processedWebhookIds || []) {
        this.processedWebhookIds.add(eventId);
        this.processedWebhookOrder.push(eventId);
      }
    } catch {
      // Ignore corrupt startup snapshot
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      fs.mkdirSync(path.dirname(this.persistencePath), { recursive: true });
      const snapshot: PersistedBillingSnapshot = {
        subscriptions: Array.from(this.subscriptions.values()),
        paymentMethodsByOrg: Object.fromEntries(this.paymentMethodsByOrg.entries()),
        invoicesByOrg: Object.fromEntries(this.invoicesByOrg.entries()),
        eventsByOrg: Object.fromEntries(this.eventsByOrg.entries()),
        processedWebhookIds: this.processedWebhookOrder.slice(-MAX_PROCESSED_WEBHOOK_IDS),
      };
      const tmp = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmp, this.persistencePath);
    } catch {
      // Best-effort persistence in read-only environments
    }
  }

  getOrInitializeSubscription(
    organizationId: string,
    defaultPlan: PlanId = 'starter'
  ): OrganizationSubscriptionRecord {
    assertValidTenantId(organizationId, 'organizationId');
    const existing = this.subscriptions.get(organizationId);
    if (existing) {
      // Roll calendar cycle forward if starter or no active Stripe period end has elapsed
      if (existing.provider === 'none' && existing.plan === 'starter') {
        const endMs = Date.parse(existing.currentPeriodEnd);
        if (!Number.isFinite(endMs) || Date.now() >= endMs) {
          const cycle = getCurrentCalendarBillingPeriod();
          const rolled: OrganizationSubscriptionRecord = {
            ...existing,
            currentPeriodStart: cycle.periodStart,
            currentPeriodEnd: cycle.periodEnd,
            updatedAt: new Date().toISOString(),
          };
          this.subscriptions.set(organizationId, rolled);
          this.saveToDisk();
          return { ...rolled };
        }
      }
      return { ...existing };
    }

    const now = new Date().toISOString();
    const cycle = getCurrentCalendarBillingPeriod();
    const created: OrganizationSubscriptionRecord = {
      id: `sub_${organizationId}`,
      organizationId,
      plan: defaultPlan,
      effectiveLimitPlan: defaultPlan,
      billingInterval: 'monthly',
      status: 'active',
      provider: 'none',
      stripeCustomerId: '',
      stripeSubscriptionId: '',
      stripePriceId: '',
      currentPeriodStart: cycle.periodStart,
      currentPeriodEnd: cycle.periodEnd,
      cancelAtPeriodEnd: false,
      canceledAt: '',
      pastDueSince: '',
      latestInvoiceId: '',
      latestPaymentError: '',
      defaultPaymentMethod: null,
      lastVerifiedSyncAt: '',
      createdAt: now,
      updatedAt: now,
    };

    this.subscriptions.set(organizationId, created);
    this.saveToDisk();
    return { ...created };
  }

  updateSubscription(
    organizationId: string,
    patch: Partial<
      Omit<OrganizationSubscriptionRecord, 'id' | 'organizationId' | 'createdAt'>
    >
  ): OrganizationSubscriptionRecord {
    const current = this.getOrInitializeSubscription(organizationId);
    const nextPlan: PlanId = patch.plan ?? current.plan;
    const nextStatus: SubscriptionStatus = patch.status ?? current.status;
    const nextEffective =
      patch.effectiveLimitPlan ?? getEffectiveLimitPlan(nextPlan, nextStatus);

    const updated: OrganizationSubscriptionRecord = {
      ...current,
      ...patch,
      plan: nextPlan,
      status: nextStatus,
      effectiveLimitPlan: nextEffective,
      updatedAt: new Date().toISOString(),
    };

    this.subscriptions.set(organizationId, updated);
    if (updated.stripeCustomerId) {
      this.orgIdByCustomerId.set(updated.stripeCustomerId, organizationId);
    }
    this.saveToDisk();
    return { ...updated };
  }

  findOrganizationIdByCustomerId(customerId: string): string | null {
    const clean = customerId.trim();
    if (!clean) return null;
    return this.orgIdByCustomerId.get(clean) || null;
  }

  findOrganizationIdBySubscriptionId(subscriptionId: string): string | null {
    const clean = subscriptionId.trim();
    if (!clean) return null;
    for (const sub of this.subscriptions.values()) {
      if (sub.stripeSubscriptionId === clean) {
        return sub.organizationId;
      }
    }
    return null;
  }

  setPaymentMethods(
    organizationId: string,
    methods: PaymentMethodSummary[]
  ): PaymentMethodSummary[] {
    assertValidTenantId(organizationId, 'organizationId');
    // Only tokenized non-sensitive metadata is stored
    const safeList: PaymentMethodSummary[] = methods.map((m) => ({
      id: String(m.id).slice(0, 128),
      brand: String(m.brand || 'CARD').slice(0, 32),
      last4: String(m.last4 || '****').slice(-4),
      expMonth: Number(m.expMonth) || 0,
      expYear: Number(m.expYear) || 0,
      funding: String(m.funding || 'credit').slice(0, 32),
      isDefault: Boolean(m.isDefault),
    }));
    this.paymentMethodsByOrg.set(organizationId, safeList);
    this.saveToDisk();
    return [...safeList];
  }

  listPaymentMethods(organizationId: string): PaymentMethodSummary[] {
    assertValidTenantId(organizationId, 'organizationId');
    return [...(this.paymentMethodsByOrg.get(organizationId) || [])];
  }

  upsertInvoice(
    organizationId: string,
    invoice: Omit<BillingInvoiceRecord, 'id' | 'organizationId'>
  ): BillingInvoiceRecord {
    assertValidTenantId(organizationId, 'organizationId');
    const existingList = [...(this.invoicesByOrg.get(organizationId) || [])];
    const idx = existingList.findIndex(
      (i) => i.stripeInvoiceId === invoice.stripeInvoiceId
    );
    const record: BillingInvoiceRecord = {
      id: idx >= 0 ? existingList[idx]!.id : `inv_${generateSecureToken(8)}`,
      organizationId,
      ...invoice,
    };

    if (idx >= 0) {
      existingList[idx] = record;
    } else {
      existingList.unshift(record);
    }

    existingList.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (existingList.length > MAX_INVOICES_PER_ORG) {
      existingList.length = MAX_INVOICES_PER_ORG;
    }

    this.invoicesByOrg.set(organizationId, existingList);
    this.saveToDisk();
    return { ...record };
  }

  listInvoices(organizationId: string): BillingInvoiceRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return [...(this.invoicesByOrg.get(organizationId) || [])];
  }

  appendBillingEvent(params: {
    organizationId: string;
    eventType: string;
    status: BillingEventStatus;
    source: BillingEventLogRecord['source'];
    stripeEventId?: string;
    actorUserId?: string;
    actorEmail?: string;
    summary: string;
    metadata?: Record<string, string | number | boolean>;
    createdAt?: string;
  }): BillingEventLogRecord {
    assertValidTenantId(params.organizationId, 'organizationId');
    const list = [...(this.eventsByOrg.get(params.organizationId) || [])];

    if (params.stripeEventId) {
      const existing = list.find(
        (ev) =>
          ev.stripeEventId === params.stripeEventId &&
          ev.eventType === params.eventType
      );
      if (existing) return { ...existing };
    }

    const record: BillingEventLogRecord = {
      id: `bevt_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      eventType: params.eventType.trim().slice(0, 100),
      status: params.status,
      source: params.source,
      stripeEventId: (params.stripeEventId || '').slice(0, 140),
      actorUserId: (params.actorUserId || 'system').slice(0, 128),
      actorEmail: (params.actorEmail || '').slice(0, 254),
      summary: params.summary.trim().slice(0, 600),
      metadata: params.metadata ? { ...params.metadata } : undefined,
      createdAt: params.createdAt || new Date().toISOString(),
    };

    list.unshift(record);
    if (list.length > MAX_EVENTS_PER_ORG) {
      list.length = MAX_EVENTS_PER_ORG;
    }
    this.eventsByOrg.set(params.organizationId, list);
    this.saveToDisk();
    return { ...record };
  }

  listBillingEvents(organizationId: string): BillingEventLogRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    return [...(this.eventsByOrg.get(organizationId) || [])];
  }

  hasProcessedWebhook(eventId: string): boolean {
    return this.processedWebhookIds.has(eventId);
  }

  markWebhookProcessed(eventId: string): void {
    if (!eventId || this.processedWebhookIds.has(eventId)) return;
    this.processedWebhookIds.add(eventId);
    this.processedWebhookOrder.push(eventId);
    if (this.processedWebhookOrder.length > MAX_PROCESSED_WEBHOOK_IDS) {
      const removed = this.processedWebhookOrder.shift();
      if (removed) {
        this.processedWebhookIds.delete(removed);
      }
    }
    this.saveToDisk();
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.subscriptions.clear();
    this.orgIdByCustomerId.clear();
    this.paymentMethodsByOrg.clear();
    this.invoicesByOrg.clear();
    this.eventsByOrg.clear();
    this.processedWebhookIds.clear();
    this.processedWebhookOrder.length = 0;
  }
}

export const billingStore = new BillingStore();
