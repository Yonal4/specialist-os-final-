import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TenantIsolationError,
  ValidationError,
} from '../lib/errors.ts';
import {
  assertOrganizationAccess,
  assertValidTenantId,
  type OrganizationRole,
  type TenantContext,
} from '../lib/tenant.ts';

export type OrganizationPlan = 'starter' | 'business' | 'enterprise';
export type OrganizationStatus = 'active' | 'archived';
export type CompanySize = '1-10' | '11-50' | '51-200' | '201-500' | '500+';
export type MembershipStatus = 'active' | 'invited' | 'suspended';

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  plan: OrganizationPlan;
  industry: string;
  companySize: CompanySize;
  brandColor: string;
  logoUrl: string;
  status: OrganizationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationProfileRecord {
  id: 'main';
  organizationId: string;
  legalName: string;
  tagline: string;
  description: string;
  industry: string;
  subIndustry: string;
  companySize: CompanySize;
  foundedYear: string;
  websiteUrl: string;
  taxId: string;
  registrationNumber: string;
  logoUrl: string;
  brandColor: string;
  brandSecondaryColor: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  stateProvince: string;
  postalCode: string;
  country: string;
  businessEmail: string;
  businessPhone: string;
  supportEmail: string;
  timezone: string;
  currency: string;
  fiscalYearStart: string;
  defaultLocale: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMembershipRecord {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  status: MembershipStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationBundle {
  organization: OrganizationRecord;
  profile: OrganizationProfileRecord;
  membership: OrganizationMembershipRecord;
}

export interface CreateOrganizationInput {
  name: string;
  slug?: string;
  plan?: OrganizationPlan;
  industry: string;
  companySize: CompanySize;
  brandColor?: string;
  brandSecondaryColor?: string;
  logoUrl?: string;
  legalName?: string;
  tagline?: string;
  description?: string;
  websiteUrl?: string;
  businessEmail?: string;
  businessPhone?: string;
  country?: string;
  city?: string;
  timezone?: string;
  currency?: string;
}

export interface UpdateOrganizationInput {
  name?: string;
  slug?: string;
  plan?: OrganizationPlan;
  industry?: string;
  companySize?: CompanySize;
  brandColor?: string;
  logoUrl?: string;
  status?: OrganizationStatus;
}

export interface UpdateOrganizationProfileInput {
  legalName?: string;
  tagline?: string;
  description?: string;
  industry?: string;
  subIndustry?: string;
  companySize?: CompanySize;
  foundedYear?: string;
  websiteUrl?: string;
  taxId?: string;
  registrationNumber?: string;
  logoUrl?: string;
  brandColor?: string;
  brandSecondaryColor?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  stateProvince?: string;
  postalCode?: string;
  country?: string;
  businessEmail?: string;
  businessPhone?: string;
  supportEmail?: string;
  timezone?: string;
  currency?: string;
  fiscalYearStart?: string;
  defaultLocale?: string;
}

interface PersistedOrganizationSnapshot {
  organizations: OrganizationRecord[];
  profiles: OrganizationProfileRecord[];
  memberships: OrganizationMembershipRecord[];
  activeOrgByUser: Record<string, string>;
}

const SLUG_REGEX = /^[a-z0-9-]{2,64}$/;

export function normalizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned;
}

class OrganizationStore {
  private readonly organizations = new Map<string, OrganizationRecord>();
  private readonly profiles = new Map<string, OrganizationProfileRecord>();
  private readonly membershipsByOrg = new Map<
    string,
    Map<string, OrganizationMembershipRecord>
  >();
  private readonly activeOrgByUser = new Map<string, string>();
  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'organizations.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedOrganizationSnapshot;
      for (const org of parsed.organizations || []) {
        this.organizations.set(org.id, org);
      }
      for (const profile of parsed.profiles || []) {
        this.profiles.set(profile.organizationId, profile);
      }
      for (const member of parsed.memberships || []) {
        let orgMembers = this.membershipsByOrg.get(member.organizationId);
        if (!orgMembers) {
          orgMembers = new Map();
          this.membershipsByOrg.set(member.organizationId, orgMembers);
        }
        orgMembers.set(member.userId, member);
      }
      for (const [uid, orgId] of Object.entries(parsed.activeOrgByUser || {})) {
        this.activeOrgByUser.set(uid, orgId);
      }
    } catch {
      // Ignore corrupt/empty store on boot; starts clean
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allMemberships: OrganizationMembershipRecord[] = [];
      for (const orgMap of this.membershipsByOrg.values()) {
        for (const membership of orgMap.values()) {
          allMemberships.push(membership);
        }
      }
      const snapshot: PersistedOrganizationSnapshot = {
        organizations: Array.from(this.organizations.values()),
        profiles: Array.from(this.profiles.values()),
        memberships: allMemberships,
        activeOrgByUser: Object.fromEntries(this.activeOrgByUser.entries()),
      };
      const tmpPath = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistencePath);
    } catch {
      // Non-fatal in read-only filesystem edge cases
    }
  }

  private isSlugTaken(slug: string, excludeOrgId?: string): boolean {
    for (const org of this.organizations.values()) {
      if (org.id !== excludeOrgId && org.slug === slug) {
        return true;
      }
    }
    return false;
  }

  private buildUniqueSlug(name: string, explicitSlug?: string): string {
    if (explicitSlug !== undefined) {
      const candidate = normalizeSlug(explicitSlug);
      if (!SLUG_REGEX.test(candidate)) {
        throw new ValidationError(
          'Organization URL slug must be 2–64 lowercase letters, numbers, or hyphens'
        );
      }
      if (this.isSlugTaken(candidate)) {
        throw new ConflictError('An organization with this URL slug already exists');
      }
      return candidate;
    }

    const base = normalizeSlug(name) || 'company';
    const trimmedBase = base.length < 2 ? `${base}-co` : base;
    let candidate = trimmedBase;
    let suffix = 2;
    while (this.isSlugTaken(candidate)) {
      const suffixStr = `-${suffix}`;
      candidate = `${trimmedBase.slice(0, 64 - suffixStr.length)}${suffixStr}`;
      suffix += 1;
    }
    return candidate;
  }

  requireMemberContext(organizationId: string, userId: string): TenantContext {
    assertValidTenantId(organizationId, 'organizationId');
    assertValidTenantId(userId, 'userId');

    const org = this.organizations.get(organizationId);
    if (!org) {
      throw new NotFoundError('Organization not found');
    }

    const orgMembers = this.membershipsByOrg.get(organizationId);
    const membership = orgMembers?.get(userId);
    if (!membership || membership.status !== 'active') {
      throw new TenantIsolationError(
        'Access denied: you are not an active member of this organization'
      );
    }

    const context: TenantContext = {
      organizationId: org.id,
      userId,
      role: membership.role,
    };
    assertOrganizationAccess(context, organizationId);
    return context;
  }

  requireAdminContext(organizationId: string, userId: string): TenantContext {
    const context = this.requireMemberContext(organizationId, userId);
    const org = this.organizations.get(organizationId)!;
    if (
      context.role !== 'admin' &&
      context.role !== 'owner' &&
      org.ownerId !== userId
    ) {
      throw new ForbiddenError(
        'Only organization administrators can modify company settings'
      );
    }
    return context;
  }

  getOrganizationRaw(organizationId: string): OrganizationRecord | null {
    return this.organizations.get(organizationId) || null;
  }

  getMembershipRaw(
    organizationId: string,
    userId: string
  ): OrganizationMembershipRecord | null {
    return this.membershipsByOrg.get(organizationId)?.get(userId) || null;
  }

  listAllMembershipsInternal(
    organizationId: string
  ): OrganizationMembershipRecord[] {
    const orgMembers = this.membershipsByOrg.get(organizationId);
    if (!orgMembers) return [];
    return Array.from(orgMembers.values());
  }

  isAuthorizedOwner(
    organizationId: string,
    userId: string
  ): boolean {
    const org = this.organizations.get(organizationId);
    if (!org) return false;
    const membership = this.membershipsByOrg.get(organizationId)?.get(userId);
    if (!membership || membership.status !== 'active') return false;
    return org.ownerId === userId || membership.role === 'owner';
  }

  countActiveAuthorizedOwners(organizationId: string): number {
    const org = this.organizations.get(organizationId);
    if (!org) return 0;
    const members = this.membershipsByOrg.get(organizationId);
    if (!members) return 0;
    let count = 0;
    for (const m of members.values()) {
      if (m.status !== 'active') continue;
      if (m.userId === org.ownerId || m.role === 'owner') {
        count += 1;
      }
    }
    return count;
  }

  private assertNotLastOwnerLockout(
    organizationId: string,
    targetUserId: string
  ): OrganizationRecord {
    const org = this.organizations.get(organizationId);
    if (!org) {
      throw new NotFoundError('Organization not found');
    }
    const members = this.membershipsByOrg.get(organizationId);
    const target = members?.get(targetUserId);
    if (!target) {
      throw new NotFoundError('Team member not found in this organization');
    }
    const targetIsOwner =
      target.status === 'active' &&
      (target.userId === org.ownerId || target.role === 'owner');
    if (targetIsOwner) {
      const otherActiveOwners = Array.from(members!.values()).filter(
        (m) =>
          m.userId !== targetUserId &&
          m.status === 'active' &&
          (m.userId === org.ownerId || m.role === 'owner')
      );
      if (otherActiveOwners.length === 0) {
        throw new ConflictError(
          'Cannot remove, suspend, or demote the last authorized Owner. Assign another active Owner or transfer ownership first.'
        );
      }
      // If removing/demoting the primary ownerId while another active owner exists,
      // promote that remaining owner to primary ownerId so the workspace always has a valid ownerId.
      const successor = otherActiveOwners[0]!;
      this.organizations.set(organizationId, {
        ...org,
        ownerId: successor.userId,
        updatedAt: new Date().toISOString(),
      });
    }
    return this.organizations.get(organizationId)!;
  }

  addInvitedMember(params: {
    organizationId: string;
    userId: string;
    role: OrganizationRole;
  }): OrganizationBundle {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.userId, 'userId');

    const org = this.organizations.get(params.organizationId);
    const profile = this.profiles.get(params.organizationId);
    if (!org || !profile) {
      throw new NotFoundError('Organization not found');
    }

    let orgMembers = this.membershipsByOrg.get(params.organizationId);
    if (!orgMembers) {
      orgMembers = new Map();
      this.membershipsByOrg.set(params.organizationId, orgMembers);
    }

    const existing = orgMembers.get(params.userId);
    if (existing && existing.status === 'active') {
      throw new ConflictError('You are already an active member of this organization.');
    }

    const now = new Date().toISOString();
    const membership: OrganizationMembershipRecord = {
      id: params.userId,
      organizationId: params.organizationId,
      userId: params.userId,
      role: params.role,
      status: 'active',
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    orgMembers.set(params.userId, membership);
    if (!this.activeOrgByUser.has(params.userId)) {
      this.activeOrgByUser.set(params.userId, params.organizationId);
    }
    this.saveToDisk();

    return {
      organization: org,
      profile,
      membership,
    };
  }

  updateMemberRole(params: {
    organizationId: string;
    targetUserId: string;
    nextRole: OrganizationRole;
  }): { organization: OrganizationRecord; membership: OrganizationMembershipRecord; previousRole: OrganizationRole } {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.targetUserId, 'targetUserId');

    const org = this.organizations.get(params.organizationId);
    if (!org) {
      throw new NotFoundError('Organization not found');
    }
    const orgMembers = this.membershipsByOrg.get(params.organizationId);
    const existing = orgMembers?.get(params.targetUserId);
    if (!existing) {
      throw new NotFoundError('Team member not found in this organization');
    }

    const previousRole = existing.role;
    if (params.nextRole !== 'owner') {
      this.assertNotLastOwnerLockout(params.organizationId, params.targetUserId);
    }

    const now = new Date().toISOString();
    const updated: OrganizationMembershipRecord = {
      ...existing,
      role: params.nextRole,
      updatedAt: now,
    };
    orgMembers!.set(params.targetUserId, updated);
    this.saveToDisk();

    return {
      organization: this.organizations.get(params.organizationId)!,
      membership: updated,
      previousRole,
    };
  }

  updateMemberStatus(params: {
    organizationId: string;
    targetUserId: string;
    nextStatus: 'active' | 'suspended';
  }): { membership: OrganizationMembershipRecord; previousStatus: MembershipStatus } {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.targetUserId, 'targetUserId');

    const org = this.organizations.get(params.organizationId);
    if (!org) {
      throw new NotFoundError('Organization not found');
    }
    const orgMembers = this.membershipsByOrg.get(params.organizationId);
    const existing = orgMembers?.get(params.targetUserId);
    if (!existing) {
      throw new NotFoundError('Team member not found in this organization');
    }

    const previousStatus = existing.status;
    if (params.nextStatus === 'suspended') {
      this.assertNotLastOwnerLockout(params.organizationId, params.targetUserId);
      if (this.activeOrgByUser.get(params.targetUserId) === params.organizationId) {
        this.activeOrgByUser.delete(params.targetUserId);
      }
    }

    const now = new Date().toISOString();
    const updated: OrganizationMembershipRecord = {
      ...existing,
      status: params.nextStatus,
      updatedAt: now,
    };
    orgMembers!.set(params.targetUserId, updated);
    this.saveToDisk();

    return {
      membership: updated,
      previousStatus,
    };
  }

  removeMember(params: {
    organizationId: string;
    targetUserId: string;
  }): { removed: true; organizationId: string; userId: string; removedMembership: OrganizationMembershipRecord } {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.targetUserId, 'targetUserId');

    const org = this.organizations.get(params.organizationId);
    if (!org) {
      throw new NotFoundError('Organization not found');
    }
    const orgMembers = this.membershipsByOrg.get(params.organizationId);
    const existing = orgMembers?.get(params.targetUserId);
    if (!existing) {
      throw new NotFoundError('Team member not found in this organization');
    }

    this.assertNotLastOwnerLockout(params.organizationId, params.targetUserId);
    orgMembers!.delete(params.targetUserId);

    if (this.activeOrgByUser.get(params.targetUserId) === params.organizationId) {
      this.activeOrgByUser.delete(params.targetUserId);
      this.listOrganizationsForUser(params.targetUserId);
    }

    this.saveToDisk();

    return {
      removed: true,
      organizationId: params.organizationId,
      userId: params.targetUserId,
      removedMembership: existing,
    };
  }

  transferOwnership(params: {
    organizationId: string;
    fromUserId: string;
    toUserId: string;
    previousOwnerNewRole: 'admin' | 'manager';
  }): {
    organization: OrganizationRecord;
    newOwnerMembership: OrganizationMembershipRecord;
    previousOwnerMembership: OrganizationMembershipRecord;
  } {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.fromUserId, 'fromUserId');
    assertValidTenantId(params.toUserId, 'toUserId');

    if (params.fromUserId === params.toUserId) {
      throw new ValidationError('Select a different active member to transfer ownership.');
    }

    const org = this.organizations.get(params.organizationId);
    if (!org) {
      throw new NotFoundError('Organization not found');
    }
    if (!this.isAuthorizedOwner(params.organizationId, params.fromUserId)) {
      throw new ForbiddenError('Only an authorized Owner can transfer workspace ownership.');
    }

    const orgMembers = this.membershipsByOrg.get(params.organizationId);
    const fromMem = orgMembers?.get(params.fromUserId);
    const toMem = orgMembers?.get(params.toUserId);
    if (!fromMem || fromMem.status !== 'active') {
      throw new ForbiddenError('Active owner membership is required.');
    }
    if (!toMem || toMem.status !== 'active') {
      throw new ValidationError('Target user must be an active member of this organization.');
    }

    const now = new Date().toISOString();
    const updatedOrg: OrganizationRecord = {
      ...org,
      ownerId: params.toUserId,
      updatedAt: now,
    };
    const newOwnerMembership: OrganizationMembershipRecord = {
      ...toMem,
      role: 'owner',
      updatedAt: now,
    };
    const previousOwnerMembership: OrganizationMembershipRecord = {
      ...fromMem,
      role: params.previousOwnerNewRole,
      updatedAt: now,
    };

    this.organizations.set(params.organizationId, updatedOrg);
    orgMembers!.set(params.toUserId, newOwnerMembership);
    orgMembers!.set(params.fromUserId, previousOwnerMembership);
    this.saveToDisk();

    return {
      organization: updatedOrg,
      newOwnerMembership,
      previousOwnerMembership,
    };
  }

  createOrganization(
    userId: string,
    input: CreateOrganizationInput
  ): OrganizationBundle {
    assertValidTenantId(userId, 'userId');

    const now = new Date().toISOString();
    const id = `org_${generateSecureToken(10)}`;
    const slug = this.buildUniqueSlug(input.name, input.slug);
    const brandColor = input.brandColor || '#7047F5';
    const brandSecondaryColor = input.brandSecondaryColor || '#438BFF';
    const logoUrl = input.logoUrl || '';

    const organization: OrganizationRecord = {
      id,
      name: input.name.trim(),
      slug,
      ownerId: userId,
      plan: 'starter',
      industry: input.industry.trim(),
      companySize: input.companySize,
      brandColor,
      logoUrl,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    const profile: OrganizationProfileRecord = {
      id: 'main',
      organizationId: id,
      legalName: (input.legalName || input.name).trim(),
      tagline: (input.tagline || '').trim(),
      description: (input.description || '').trim(),
      industry: input.industry.trim(),
      subIndustry: '',
      companySize: input.companySize,
      foundedYear: '',
      websiteUrl: (input.websiteUrl || '').trim(),
      taxId: '',
      registrationNumber: '',
      logoUrl,
      brandColor,
      brandSecondaryColor,
      addressLine1: '',
      addressLine2: '',
      city: (input.city || '').trim(),
      stateProvince: '',
      postalCode: '',
      country: (input.country || '').trim(),
      businessEmail: (input.businessEmail || '').trim(),
      businessPhone: (input.businessPhone || '').trim(),
      supportEmail: '',
      timezone: input.timezone || 'UTC',
      currency: input.currency || 'USD',
      fiscalYearStart: 'January',
      defaultLocale: 'en-US',
      createdAt: now,
      updatedAt: now,
    };

    const membership: OrganizationMembershipRecord = {
      id: userId,
      organizationId: id,
      userId,
      role: 'admin',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    this.organizations.set(id, organization);
    this.profiles.set(id, profile);
    const orgMembers = new Map<string, OrganizationMembershipRecord>();
    orgMembers.set(userId, membership);
    this.membershipsByOrg.set(id, orgMembers);
    this.activeOrgByUser.set(userId, id);

    this.saveToDisk();

    return { organization, profile, membership };
  }

  listOrganizationsForUser(userId: string): {
    organizations: OrganizationBundle[];
    activeOrganizationId: string | null;
  } {
    assertValidTenantId(userId, 'userId');
    const bundles: OrganizationBundle[] = [];

    for (const [orgId, org] of this.organizations.entries()) {
      const membership = this.membershipsByOrg.get(orgId)?.get(userId);
      if (!membership || membership.status !== 'active') continue;
      const profile = this.profiles.get(orgId);
      if (!profile) continue;
      bundles.push({ organization: org, profile, membership });
    }

    bundles.sort(
      (a, b) =>
        new Date(b.organization.updatedAt).getTime() -
        new Date(a.organization.updatedAt).getTime()
    );

    const savedActive = this.activeOrgByUser.get(userId);
    const activeStillValid = savedActive
      ? bundles.some((b) => b.organization.id === savedActive)
      : false;
    const activeOrganizationId = activeStillValid
      ? savedActive!
      : bundles[0]?.organization.id ?? null;

    if (activeOrganizationId && activeOrganizationId !== savedActive) {
      this.activeOrgByUser.set(userId, activeOrganizationId);
      this.saveToDisk();
    }

    return { organizations: bundles, activeOrganizationId };
  }

  getOrganizationBundle(organizationId: string, userId: string): OrganizationBundle {
    this.requireMemberContext(organizationId, userId);
    const organization = this.organizations.get(organizationId)!;
    const profile = this.profiles.get(organizationId)!;
    const membership = this.membershipsByOrg.get(organizationId)!.get(userId)!;
    return { organization, profile, membership };
  }

  switchActiveWorkspace(organizationId: string, userId: string): OrganizationBundle {
    const bundle = this.getOrganizationBundle(organizationId, userId);
    this.activeOrgByUser.set(userId, organizationId);
    this.saveToDisk();
    return bundle;
  }

  upsertVerifiedBundleFromFirestore(
    userId: string,
    bundle: OrganizationBundle,
    options?: { setActive?: boolean }
  ): OrganizationBundle {
    assertValidTenantId(userId, 'userId');
    assertValidTenantId(bundle.organization.id, 'organizationId');
    if (bundle.membership.userId !== userId || bundle.membership.status !== 'active') {
      throw new TenantIsolationError(
        'Cannot hydrate organization without an active user membership'
      );
    }

    const orgId = bundle.organization.id;
    this.organizations.set(orgId, bundle.organization);
    this.profiles.set(orgId, bundle.profile);

    let orgMembers = this.membershipsByOrg.get(orgId);
    if (!orgMembers) {
      orgMembers = new Map<string, OrganizationMembershipRecord>();
      this.membershipsByOrg.set(orgId, orgMembers);
    }
    orgMembers.set(userId, bundle.membership);

    if (options?.setActive || !this.activeOrgByUser.has(userId)) {
      this.activeOrgByUser.set(userId, orgId);
    }

    this.saveToDisk();
    return bundle;
  }

  updateOrganization(
    organizationId: string,
    userId: string,
    updates: UpdateOrganizationInput
  ): OrganizationBundle {
    this.requireAdminContext(organizationId, userId);

    const existingOrg = this.organizations.get(organizationId)!;
    const existingProfile = this.profiles.get(organizationId)!;
    const membership = this.membershipsByOrg.get(organizationId)!.get(userId)!;
    const now = new Date().toISOString();

    let nextSlug = existingOrg.slug;
    if (updates.slug !== undefined && updates.slug !== existingOrg.slug) {
      const normalized = normalizeSlug(updates.slug);
      if (!SLUG_REGEX.test(normalized)) {
        throw new ValidationError(
          'Organization URL slug must be 2–64 lowercase letters, numbers, or hyphens'
        );
      }
      if (this.isSlugTaken(normalized, organizationId)) {
        throw new ConflictError('An organization with this URL slug already exists');
      }
      nextSlug = normalized;
    }

    if (updates.plan !== undefined && updates.plan !== existingOrg.plan) {
      throw new ForbiddenError(
        'Subscription tier changes cannot be applied through organization settings. Manage plans via Billing & Checkout.'
      );
    }

    const updatedOrg: OrganizationRecord = {
      ...existingOrg,
      name: updates.name !== undefined ? updates.name.trim() : existingOrg.name,
      slug: nextSlug,
      plan: existingOrg.plan,
      industry:
        updates.industry !== undefined ? updates.industry.trim() : existingOrg.industry,
      companySize: updates.companySize ?? existingOrg.companySize,
      brandColor: updates.brandColor ?? existingOrg.brandColor,
      logoUrl: updates.logoUrl !== undefined ? updates.logoUrl : existingOrg.logoUrl,
      status: updates.status ?? existingOrg.status,
      updatedAt: now,
    };

    const updatedProfile: OrganizationProfileRecord = {
      ...existingProfile,
      industry: updatedOrg.industry,
      companySize: updatedOrg.companySize,
      brandColor: updatedOrg.brandColor,
      logoUrl: updatedOrg.logoUrl,
      updatedAt: now,
    };

    this.organizations.set(organizationId, updatedOrg);
    this.profiles.set(organizationId, updatedProfile);
    this.saveToDisk();

    return {
      organization: updatedOrg,
      profile: updatedProfile,
      membership,
    };
  }

  syncOrganizationPlanFromBilling(
    organizationId: string,
    plan: OrganizationPlan
  ): OrganizationRecord | null {
    assertValidTenantId(organizationId, 'organizationId');
    const existingOrg = this.organizations.get(organizationId);
    if (!existingOrg) return null;
    if (existingOrg.plan === plan) return existingOrg;
    const updatedOrg: OrganizationRecord = {
      ...existingOrg,
      plan,
      updatedAt: new Date().toISOString(),
    };
    this.organizations.set(organizationId, updatedOrg);
    this.saveToDisk();
    return updatedOrg;
  }

  updateOrganizationProfile(
    organizationId: string,
    userId: string,
    updates: UpdateOrganizationProfileInput
  ): OrganizationBundle {
    this.requireAdminContext(organizationId, userId);

    const existingOrg = this.organizations.get(organizationId)!;
    const existingProfile = this.profiles.get(organizationId)!;
    const membership = this.membershipsByOrg.get(organizationId)!.get(userId)!;
    const now = new Date().toISOString();

    const updatedProfile: OrganizationProfileRecord = {
      ...existingProfile,
      legalName:
        updates.legalName !== undefined
          ? updates.legalName.trim()
          : existingProfile.legalName,
      tagline:
        updates.tagline !== undefined ? updates.tagline.trim() : existingProfile.tagline,
      description:
        updates.description !== undefined
          ? updates.description.trim()
          : existingProfile.description,
      industry:
        updates.industry !== undefined
          ? updates.industry.trim()
          : existingProfile.industry,
      subIndustry:
        updates.subIndustry !== undefined
          ? updates.subIndustry.trim()
          : existingProfile.subIndustry,
      companySize: updates.companySize ?? existingProfile.companySize,
      foundedYear:
        updates.foundedYear !== undefined
          ? updates.foundedYear.trim()
          : existingProfile.foundedYear,
      websiteUrl:
        updates.websiteUrl !== undefined
          ? updates.websiteUrl.trim()
          : existingProfile.websiteUrl,
      taxId: updates.taxId !== undefined ? updates.taxId.trim() : existingProfile.taxId,
      registrationNumber:
        updates.registrationNumber !== undefined
          ? updates.registrationNumber.trim()
          : existingProfile.registrationNumber,
      logoUrl:
        updates.logoUrl !== undefined ? updates.logoUrl.trim() : existingProfile.logoUrl,
      brandColor: updates.brandColor ?? existingProfile.brandColor,
      brandSecondaryColor:
        updates.brandSecondaryColor ?? existingProfile.brandSecondaryColor,
      addressLine1:
        updates.addressLine1 !== undefined
          ? updates.addressLine1.trim()
          : existingProfile.addressLine1,
      addressLine2:
        updates.addressLine2 !== undefined
          ? updates.addressLine2.trim()
          : existingProfile.addressLine2,
      city: updates.city !== undefined ? updates.city.trim() : existingProfile.city,
      stateProvince:
        updates.stateProvince !== undefined
          ? updates.stateProvince.trim()
          : existingProfile.stateProvince,
      postalCode:
        updates.postalCode !== undefined
          ? updates.postalCode.trim()
          : existingProfile.postalCode,
      country:
        updates.country !== undefined ? updates.country.trim() : existingProfile.country,
      businessEmail:
        updates.businessEmail !== undefined
          ? updates.businessEmail.trim()
          : existingProfile.businessEmail,
      businessPhone:
        updates.businessPhone !== undefined
          ? updates.businessPhone.trim()
          : existingProfile.businessPhone,
      supportEmail:
        updates.supportEmail !== undefined
          ? updates.supportEmail.trim()
          : existingProfile.supportEmail,
      timezone:
        updates.timezone !== undefined
          ? updates.timezone.trim()
          : existingProfile.timezone,
      currency:
        updates.currency !== undefined
          ? updates.currency.trim().toUpperCase()
          : existingProfile.currency,
      fiscalYearStart:
        updates.fiscalYearStart !== undefined
          ? updates.fiscalYearStart.trim()
          : existingProfile.fiscalYearStart,
      defaultLocale:
        updates.defaultLocale !== undefined
          ? updates.defaultLocale.trim()
          : existingProfile.defaultLocale,
      updatedAt: now,
    };

    const updatedOrg: OrganizationRecord = {
      ...existingOrg,
      industry: updatedProfile.industry,
      companySize: updatedProfile.companySize,
      brandColor: updatedProfile.brandColor,
      logoUrl: updatedProfile.logoUrl,
      updatedAt: now,
    };

    this.organizations.set(organizationId, updatedOrg);
    this.profiles.set(organizationId, updatedProfile);
    this.saveToDisk();

    return {
      organization: updatedOrg,
      profile: updatedProfile,
      membership,
    };
  }

  listMemberships(
    organizationId: string,
    userId: string
  ): OrganizationMembershipRecord[] {
    this.requireMemberContext(organizationId, userId);
    const orgMembers = this.membershipsByOrg.get(organizationId);
    if (!orgMembers) return [];
    return Array.from(orgMembers.values());
  }

  deleteOrganization(
    organizationId: string,
    userId: string,
    confirmation: {
      confirmText: string;
      acknowledgeMemberRemoval?: boolean;
    }
  ): { deleted: true; organizationId: string; nextActiveOrganizationId: string | null } {
    this.requireMemberContext(organizationId, userId);
    const org = this.organizations.get(organizationId)!;

    if (org.ownerId !== userId) {
      throw new ForbiddenError(
        'Only the organization owner can permanently delete this workspace'
      );
    }

    const trimmedConfirm = confirmation.confirmText.trim();
    if (trimmedConfirm !== org.slug && trimmedConfirm !== org.name) {
      throw new ValidationError(
        'Deletion confirmation must match the exact company name or URL slug'
      );
    }

    const orgMembers = this.membershipsByOrg.get(organizationId);
    const activeOtherMembers = orgMembers
      ? Array.from(orgMembers.values()).filter(
          (m) => m.status === 'active' && m.userId !== userId
        )
      : [];

    if (activeOtherMembers.length > 0 && !confirmation.acknowledgeMemberRemoval) {
      throw new ConflictError(
        `Organization still has ${activeOtherMembers.length} other active member(s). Confirm member removal to proceed.`
      );
    }

    this.organizations.delete(organizationId);
    this.profiles.delete(organizationId);
    this.membershipsByOrg.delete(organizationId);

    for (const [uid, activeId] of this.activeOrgByUser.entries()) {
      if (activeId === organizationId) {
        this.activeOrgByUser.delete(uid);
      }
    }

    const remaining = this.listOrganizationsForUser(userId);
    this.saveToDisk();

    return {
      deleted: true,
      organizationId,
      nextActiveOrganizationId: remaining.activeOrganizationId,
    };
  }

  // Test helper strictly for verifying multi-tenant role & deletion safeguards
  addMembershipForTesting(params: {
    organizationId: string;
    userId: string;
    role: OrganizationRole;
    status?: MembershipStatus;
  }): OrganizationMembershipRecord {
    const orgMembers = this.membershipsByOrg.get(params.organizationId);
    if (!orgMembers) {
      throw new NotFoundError('Organization not found');
    }
    const now = new Date().toISOString();
    const membership: OrganizationMembershipRecord = {
      id: params.userId,
      organizationId: params.organizationId,
      userId: params.userId,
      role: params.role,
      status: params.status || 'active',
      createdAt: now,
      updatedAt: now,
    };
    orgMembers.set(params.userId, membership);
    return membership;
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.organizations.clear();
    this.profiles.clear();
    this.membershipsByOrg.clear();
    this.activeOrgByUser.clear();
  }
}

export const organizationStore = new OrganizationStore();
