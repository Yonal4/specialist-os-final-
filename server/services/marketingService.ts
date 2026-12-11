import { analyticsStore } from './analyticsStore.ts';
import { ForbiddenError } from '../lib/errors.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import type {
  MarketingBrandProfile,
  MarketingListFilters,
  MarketingResourceCreate,
  MarketingResourceRecord,
  MarketingSettings,
} from '../lib/marketing/apiTypes.ts';
import { marketingStore } from './marketingStore.ts';
import { teamStore } from './teamStore.ts';

function requireMarketingPermission(
  organizationId: string,
  userId: string,
  permission: 'marketing:view' | 'marketing:manage'
): { role: OrganizationRole } {
  assertValidTenantId(organizationId, 'organizationId');
  const access = teamStore.assertPermission(organizationId, userId, permission);
  if (access.organizationId !== organizationId) {
    throw new ForbiddenError('Marketing access is not available for this organization.');
  }
  return { role: access.effectiveRole };
}

function auditChange(params: {
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  eventType: string;
  targetId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
}): void {
  analyticsStore.recordSecurityAudit({
    organizationId: params.organizationId,
    category: 'governance',
    eventType: params.eventType,
    severity: 'low',
    actorUserId: params.userId,
    actorRole: params.role,
    targetId: params.targetId,
    summary: params.summary,
    metadata: params.metadata,
  });
}

export function listMarketingResources(params: MarketingListFilters & { userId: string }) {
  requireMarketingPermission(params.organizationId, params.userId, 'marketing:view');
  return marketingStore.list(params);
}
export function getMarketingResource(params: { organizationId: string; userId: string; id: string }) {
  requireMarketingPermission(params.organizationId, params.userId, 'marketing:view');
  return marketingStore.get(params.organizationId, params.id);
}
export function createMarketingResource(input: MarketingResourceCreate & { userId: string }) {
  const access = requireMarketingPermission(input.organizationId, input.userId, 'marketing:manage');
  const { userId, ...record } = input;
  const created = marketingStore.create({ ...record, actorUserId: userId });
  auditChange({
    organizationId: input.organizationId, userId, role: access.role,
    eventType: 'marketing_resource_created', targetId: created.id,
    summary: 'Created Marketing ' + created.kind + ': ' + created.name,
    metadata: { resourceKind: created.kind },
  });
  return created;
}
export function updateMarketingResource(params: {
  organizationId: string;
  userId: string;
  id: string;
  patch: Partial<Pick<MarketingResourceRecord, 'name' | 'summary' | 'status' | 'tags' | 'referenceIds'>>;
}) {
  const access = requireMarketingPermission(params.organizationId, params.userId, 'marketing:manage');
  const updated = marketingStore.update(params.organizationId, params.id, params.userId, params.patch);
  auditChange({
    organizationId: params.organizationId, userId: params.userId, role: access.role,
    eventType: 'marketing_resource_updated', targetId: updated.id,
    summary: 'Updated Marketing ' + updated.kind + ': ' + updated.name,
    metadata: { resourceKind: updated.kind },
  });
  return updated;
}
export function deleteMarketingResource(params: { organizationId: string; userId: string; id: string }) {
  const access = requireMarketingPermission(params.organizationId, params.userId, 'marketing:manage');
  const existing = marketingStore.get(params.organizationId, params.id);
  marketingStore.delete(params.organizationId, params.id);
  auditChange({
    organizationId: params.organizationId, userId: params.userId, role: access.role,
    eventType: 'marketing_resource_deleted', targetId: existing.id,
    summary: 'Deleted Marketing ' + existing.kind + ': ' + existing.name,
    metadata: { resourceKind: existing.kind },
  });
}
export function getMarketingSettings(params: { organizationId: string; userId: string }) {
  requireMarketingPermission(params.organizationId, params.userId, 'marketing:view');
  return marketingStore.getSettings(params.organizationId);
}
export function saveMarketingSettings(params: {
  organizationId: string;
  userId: string;
  value: Omit<MarketingSettings, 'organizationId' | 'updatedAt'>;
}) {
  const access = requireMarketingPermission(params.organizationId, params.userId, 'marketing:manage');
  const result = marketingStore.saveSettings({
    organizationId: params.organizationId,
    ...params.value,
    updatedAt: new Date().toISOString(),
  });
  auditChange({
    organizationId: params.organizationId, userId: params.userId, role: access.role,
    eventType: 'marketing_settings_updated', targetId: params.organizationId,
    summary: 'Updated Marketing settings',
  });
  return result;
}
export function getMarketingBrandProfile(params: { organizationId: string; userId: string }) {
  requireMarketingPermission(params.organizationId, params.userId, 'marketing:view');
  return marketingStore.getBrand(params.organizationId);
}
export function saveMarketingBrandProfile(params: {
  organizationId: string;
  userId: string;
  value: Omit<MarketingBrandProfile, 'organizationId' | 'createdAt' | 'updatedAt'>;
}) {
  const access = requireMarketingPermission(params.organizationId, params.userId, 'marketing:manage');
  const previous = marketingStore.getBrand(params.organizationId);
  const result = marketingStore.saveBrand({
    organizationId: params.organizationId,
    ...params.value,
    createdAt: previous?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  auditChange({
    organizationId: params.organizationId, userId: params.userId, role: access.role,
    eventType: 'marketing_brand_profile_updated', targetId: params.organizationId,
    summary: 'Updated Marketing brand profile',
  });
  return result;
}
