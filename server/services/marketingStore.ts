import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { NotFoundError } from '../lib/errors.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import type {
  MarketingBrandProfile,
  MarketingResourceCreate,
  MarketingResourceRecord,
  MarketingSettings,
  MarketingListFilters,
} from '../lib/marketing/apiTypes.ts';

interface PersistedSnapshot {
  resources: MarketingResourceRecord[];
  settings: MarketingSettings[];
  brands: MarketingBrandProfile[];
}

export class MarketingStore {
  private resources = new Map<string, MarketingResourceRecord>();
  private settings = new Map<string, MarketingSettings>();
  private brands = new Map<string, MarketingBrandProfile>();
  private readonly filePath = path.resolve(process.cwd(), '.data', 'marketing_foundation.json');

  constructor(private readonly persistenceEnabled = process.env.NODE_ENV !== 'test') {
    if (this.persistenceEnabled) this.load();
  }

  private recordKey(orgId: string, id: string): string {
    return orgId + '::' + id;
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedSnapshot>;
      this.resources = new Map((data.resources || []).map((item) => [this.recordKey(item.organizationId, item.id), item]));
      this.settings = new Map((data.settings || []).map((item) => [item.organizationId, item]));
      this.brands = new Map((data.brands || []).map((item) => [item.organizationId, item]));
    } catch {
      // Ignore an invalid snapshot during startup; later writes still fail loudly.
    }
  }

  private commitMutation<T>(map: Map<string, T>, mapKey: string, value: T | undefined): void {
    const previous = map.get(mapKey);
    if (value === undefined) map.delete(mapKey); else map.set(mapKey, value);
    try { this.persist(); } catch (error) {
      if (previous === undefined) map.delete(mapKey); else map.set(mapKey, previous);
      throw error;
    }
  }

  private persist(): void {
    if (!this.persistenceEnabled) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = this.filePath + '.tmp';
    const snapshot: PersistedSnapshot = {
      resources: Array.from(this.resources.values()),
      settings: Array.from(this.settings.values()),
      brands: Array.from(this.brands.values()),
    };
    fs.writeFileSync(temporaryPath, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(temporaryPath, this.filePath);
  }

  list(filters: MarketingListFilters) {
    assertValidTenantId(filters.organizationId, 'organizationId');
    const search = filters.q?.toLocaleLowerCase() || '';
    const matching = Array.from(this.resources.values())
      .filter((item) => item.organizationId === filters.organizationId)
      .filter((item) => !filters.kind || item.kind === filters.kind)
      .filter((item) => !filters.status || item.status === filters.status)
      .filter((item) => !search || (item.name + ' ' + item.summary).toLocaleLowerCase().includes(search))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const offset = (filters.page - 1) * filters.pageSize;
    const totalPages = Math.ceil(matching.length / filters.pageSize);
    return {
      items: matching.slice(offset, offset + filters.pageSize),
      pagination: {
        page: filters.page,
        pageSize: filters.pageSize,
        total: matching.length,
        totalPages,
        hasMore: filters.page < totalPages,
      },
    };
  }

  get(orgId: string, id: string): MarketingResourceRecord {
    assertValidTenantId(orgId, 'organizationId');
    const item = this.resources.get(this.recordKey(orgId, id));
    if (!item) throw new NotFoundError('Marketing resource not found.');
    return item;
  }

  create(input: MarketingResourceCreate & { actorUserId: string }): MarketingResourceRecord {
    assertValidTenantId(input.organizationId, 'organizationId');
    const now = new Date().toISOString();
    const record: MarketingResourceRecord = {
      id: 'mkt_' + generateSecureToken(12),
      organizationId: input.organizationId,
      kind: input.kind,
      name: input.name,
      summary: input.summary,
      details: input.details || '',
      status: input.status,
      tags: input.tags,
      referenceIds: input.referenceIds,
      campaign: input.campaign,
      history: input.kind === 'campaign' ? [{ id:'evt_'+generateSecureToken(8), action:'created', actorUserId:input.actorUserId, createdAt:now }] : undefined,
      createdBy: input.actorUserId,
      updatedBy: input.actorUserId,
      createdAt: now,
      updatedAt: now,
    };
    this.commitMutation(this.resources, this.recordKey(record.organizationId, record.id), record);
    return record;
  }

  update(
    orgId: string,
    id: string,
    actorUserId: string,
    patch: Partial<Pick<MarketingResourceRecord, 'name' | 'summary' | 'details' | 'status' | 'tags' | 'referenceIds' | 'campaign' | 'history'>>
  ): MarketingResourceRecord {
    const current = this.get(orgId, id);
    const now = new Date().toISOString();
    const history = current.kind === 'campaign' && Object.keys(patch).some(key=>key!=='history')
      ? [...(current.history || []), { id:'evt_'+generateSecureToken(8), action:'updated', actorUserId, createdAt:now }].slice(-100)
      : current.history;
    const next = { ...current, ...patch, history, updatedBy: actorUserId, updatedAt: now };
    this.commitMutation(this.resources, this.recordKey(orgId, id), next);
    return next;
  }

  delete(orgId: string, id: string): void {
    this.get(orgId, id);
    this.commitMutation(this.resources, this.recordKey(orgId, id), undefined);
  }

  getSettings(orgId: string): MarketingSettings {
    assertValidTenantId(orgId, 'organizationId');
    return this.settings.get(orgId) || {
      organizationId: orgId,
      enabled: false,
      defaultMode: 'assistant',
      approvalRequiredForExternalWrites: true,
      autonomyBudget: {
        currency: 'USD',
        perOperationLimitMinor: 0,
        rollingPeriodLimitMinor: 0,
        rollingPeriodDays: 30,
      },
      allowedChannels: [],
      updatedAt: new Date(0).toISOString(),
    };
  }

  saveSettings(record: MarketingSettings): MarketingSettings {
    assertValidTenantId(record.organizationId, 'organizationId');
    const next = { ...record, updatedAt: new Date().toISOString() };
    this.commitMutation(this.settings, record.organizationId, next);
    return next;
  }

  getBrand(orgId: string): MarketingBrandProfile | null {
    assertValidTenantId(orgId, 'organizationId');
    return this.brands.get(orgId) || null;
  }

  saveBrand(record: MarketingBrandProfile): MarketingBrandProfile {
    assertValidTenantId(record.organizationId, 'organizationId');
    const current = this.brands.get(record.organizationId);
    const next = {
      ...record,
      createdAt: current?.createdAt || record.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.commitMutation(this.brands, record.organizationId, next);
    return next;
  }

  clearForTesting(): void {
    if (this.persistenceEnabled) throw new Error('Test reset requires disabled persistence.');
    this.resources.clear();
    this.settings.clear();
    this.brands.clear();
  }
}

export const marketingStore = new MarketingStore();
