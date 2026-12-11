import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PIPELINE_STAGE_BLUEPRINTS,
  type SalesCustomerRecord,
  type SalesDealRecord,
  type SalesFollowUpRecord,
  type SalesLeadRecord,
  type SalesMessageThreadRecord,
  type SalesPipelineStageRecord,
  type SalesThreadMessageRecord,
} from '../lib/sales/types.ts';
import { assertValidTenantId } from '../lib/tenant.ts';

interface PersistedSalesSnapshot {
  customers: SalesCustomerRecord[];
  leads: SalesLeadRecord[];
  pipelineStages: SalesPipelineStageRecord[];
  deals: SalesDealRecord[];
  threads: SalesMessageThreadRecord[];
  messages: SalesThreadMessageRecord[];
  followUps: SalesFollowUpRecord[];
}

class SalesStore {
  private readonly customers = new Map<string, SalesCustomerRecord>();
  private readonly leads = new Map<string, SalesLeadRecord>();
  private readonly pipelineStages = new Map<string, SalesPipelineStageRecord>();
  private readonly deals = new Map<string, SalesDealRecord>();
  private readonly threads = new Map<string, SalesMessageThreadRecord>();
  private readonly messagesByThread = new Map<string, SalesThreadMessageRecord[]>();
  private readonly followUps = new Map<string, SalesFollowUpRecord>();
  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'sales_customers.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as Partial<PersistedSalesSnapshot>;
      for (const customer of parsed.customers || []) {
        this.customers.set(customer.id, customer);
      }
      for (const lead of parsed.leads || []) {
        this.leads.set(lead.id, lead);
      }
      for (const stage of parsed.pipelineStages || []) {
        this.pipelineStages.set(stage.id, stage);
      }
      for (const deal of parsed.deals || []) {
        this.deals.set(deal.id, deal);
      }
      for (const thread of parsed.threads || []) {
        this.threads.set(thread.id, thread);
      }
      for (const message of parsed.messages || []) {
        const list = this.messagesByThread.get(message.threadId) || [];
        list.push(message);
        this.messagesByThread.set(message.threadId, list);
      }
      for (const followUp of parsed.followUps || []) {
        this.followUps.set(followUp.id, followUp);
      }
    } catch {
      // Ignore malformed persistence snapshot during startup
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allMessages: SalesThreadMessageRecord[] = [];
      for (const list of this.messagesByThread.values()) {
        allMessages.push(...list);
      }
      const snapshot: PersistedSalesSnapshot = {
        customers: Array.from(this.customers.values()),
        leads: Array.from(this.leads.values()),
        pipelineStages: Array.from(this.pipelineStages.values()),
        deals: Array.from(this.deals.values()),
        threads: Array.from(this.threads.values()),
        messages: allMessages,
        followUps: Array.from(this.followUps.values()),
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal in read-only filesystem edge cases
    }
  }

  ensureDefaultPipelineStages(
    organizationId: string,
    actorUserId = 'system'
  ): SalesPipelineStageRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const existing = Array.from(this.pipelineStages.values())
      .filter((stage) => stage.organizationId === organizationId)
      .sort((a, b) => a.orderIndex - b.orderIndex);

    if (existing.length > 0) {
      return existing;
    }

    const now = new Date().toISOString();
    const created: SalesPipelineStageRecord[] = DEFAULT_PIPELINE_STAGE_BLUEPRINTS.map(
      (bp) => {
        const record: SalesPipelineStageRecord = {
          id: `stage_${organizationId}_${bp.slug}`,
          organizationId,
          name: bp.name,
          slug: bp.slug,
          orderIndex: bp.orderIndex,
          probabilityPct: bp.probabilityPct,
          stageType: bp.stageType,
          colorHex: bp.colorHex,
          createdBy: actorUserId,
          updatedBy: actorUserId,
          createdAt: now,
          updatedAt: now,
        };
        this.pipelineStages.set(record.id, record);
        return record;
      }
    );

    this.saveToDisk();
    return created;
  }

  listCustomers(
    organizationId: string,
    filters?: { q?: string; status?: string }
  ): SalesCustomerRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const q = filters?.q?.trim().toLowerCase() || '';
    const status = filters?.status?.trim().toLowerCase() || '';

    return Array.from(this.customers.values())
      .filter((customer) => {
        if (customer.organizationId !== organizationId) return false;
        if (
          status &&
          status !== 'all' &&
          customer.status.toLowerCase() !== status &&
          customer.lifecycleStage.toLowerCase() !== status
        ) {
          return false;
        }
        if (q) {
          const hay = [
            customer.name,
            customer.companyName,
            customer.email,
            customer.industry,
            customer.tagsSummary,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  listLeads(
    organizationId: string,
    filters?: { q?: string; status?: string }
  ): SalesLeadRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const q = filters?.q?.trim().toLowerCase() || '';
    const status = filters?.status?.trim().toLowerCase() || '';

    return Array.from(this.leads.values())
      .filter((lead) => {
        if (lead.organizationId !== organizationId) return false;
        if (status && status !== 'all' && lead.status.toLowerCase() !== status) {
          return false;
        }
        if (q) {
          const hay = [lead.fullName, lead.companyName, lead.email, lead.source]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  listPipelineStages(organizationId: string, actorUserId = 'system'): SalesPipelineStageRecord[] {
    return this.ensureDefaultPipelineStages(organizationId, actorUserId);
  }

  listDeals(
    organizationId: string,
    filters?: { q?: string; status?: string }
  ): SalesDealRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const q = filters?.q?.trim().toLowerCase() || '';
    const status = filters?.status?.trim().toLowerCase() || '';

    return Array.from(this.deals.values())
      .filter((deal) => {
        if (deal.organizationId !== organizationId) return false;
        if (status && status !== 'all' && deal.status.toLowerCase() !== status) {
          return false;
        }
        if (q) {
          const hay = [deal.title, deal.summary].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  listMessageThreads(
    organizationId: string,
    filters?: { q?: string; status?: string }
  ): SalesMessageThreadRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const q = filters?.q?.trim().toLowerCase() || '';
    const status = filters?.status?.trim().toLowerCase() || '';

    return Array.from(this.threads.values())
      .filter((thread) => {
        if (thread.organizationId !== organizationId) return false;
        if (status && status !== 'all' && thread.status.toLowerCase() !== status) {
          return false;
        }
        if (q) {
          const hay = [thread.subject, thread.lastMessagePreview, thread.channel]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.lastMessageAt || b.updatedAt).getTime() -
          new Date(a.lastMessageAt || a.updatedAt).getTime()
      );
  }

  listThreadMessages(
    organizationId: string,
    threadId: string
  ): SalesThreadMessageRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(threadId, 'threadId');
    const thread = this.threads.get(threadId);
    if (!thread || thread.organizationId !== organizationId) {
      return [];
    }
    return [...(this.messagesByThread.get(threadId) || [])].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
  }

  listFollowUps(
    organizationId: string,
    filters?: { q?: string; status?: string }
  ): SalesFollowUpRecord[] {
    assertValidTenantId(organizationId, 'organizationId');
    const q = filters?.q?.trim().toLowerCase() || '';
    const status = filters?.status?.trim().toLowerCase() || '';

    return Array.from(this.followUps.values())
      .filter((item) => {
        if (item.organizationId !== organizationId) return false;
        if (status && status !== 'all' && item.status.toLowerCase() !== status) {
          return false;
        }
        if (q) {
          const hay = [item.title, item.description, item.followUpType]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  }

  clearAllForTesting(): void {
    this.customers.clear();
    this.leads.clear();
    this.pipelineStages.clear();
    this.deals.clear();
    this.threads.clear();
    this.messagesByThread.clear();
    this.followUps.clear();
    if (this.persistenceEnabled && fs.existsSync(this.persistencePath)) {
      try {
        fs.unlinkSync(this.persistencePath);
      } catch {
        // Ignore cleanup failure in tests
      }
    }
  }
}

export const salesStore = new SalesStore();
