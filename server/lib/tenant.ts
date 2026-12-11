import { TenantIsolationError, ValidationError } from './errors.ts';

export const PRIMARY_ORGANIZATION_ROLES = [
  'owner',
  'admin',
  'manager',
  'employee',
  'reviewer',
] as const;

export const LEGACY_ORGANIZATION_ROLES = ['specialist', 'member'] as const;

export const ALL_ORGANIZATION_ROLES = [
  ...PRIMARY_ORGANIZATION_ROLES,
  ...LEGACY_ORGANIZATION_ROLES,
] as const;

export type PrimaryOrganizationRole = (typeof PRIMARY_ORGANIZATION_ROLES)[number];
export type OrganizationRole = (typeof ALL_ORGANIZATION_ROLES)[number];

export interface TenantContext {
  organizationId: string;
  userId: string;
  role: OrganizationRole;
}

const VALID_TENANT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidOrganizationRole(value: unknown): value is OrganizationRole {
  return (
    typeof value === 'string' &&
    (ALL_ORGANIZATION_ROLES as readonly string[]).includes(value)
  );
}

export function isValidPrimaryRole(value: unknown): value is PrimaryOrganizationRole {
  return (
    typeof value === 'string' &&
    (PRIMARY_ORGANIZATION_ROLES as readonly string[]).includes(value)
  );
}

export function normalizeCanonicalRole(role: OrganizationRole): PrimaryOrganizationRole {
  if (role === 'specialist') return 'manager';
  if (role === 'member') return 'employee';
  return role;
}

export function assertValidTenantId(id: string, fieldName = 'organizationId'): string {
  if (!id || !VALID_TENANT_ID_REGEX.test(id)) {
    throw new ValidationError(`Invalid ${fieldName} format`);
  }
  return id;
}

export function assertOrganizationAccess(
  context: TenantContext,
  targetOrganizationId: string
): void {
  assertValidTenantId(context.organizationId, 'context.organizationId');
  assertValidTenantId(targetOrganizationId, 'targetOrganizationId');

  if (context.organizationId !== targetOrganizationId) {
    throw new TenantIsolationError(
      'Access denied: resource belongs to a different organization'
    );
  }
}

export function scopeRecordToOrganization<T extends Record<string, unknown>>(
  context: TenantContext,
  record: T
): T & { organizationId: string } {
  assertValidTenantId(context.organizationId);
  return {
    ...record,
    organizationId: context.organizationId,
  };
}
