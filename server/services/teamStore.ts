import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken, hashToken } from '../lib/crypto.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TenantIsolationError,
  ValidationError,
} from '../lib/errors.ts';
import {
  ALL_PERMISSION_SET,
  DEFAULT_ROLE_PERMISSIONS,
  OWNER_LOCKED_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_CATEGORIES,
  PERMISSION_KEYS,
  ROLE_DEFINITIONS,
  getRoleDefinition,
  type PermissionCategoryMeta,
  type PermissionDefinition,
  type PermissionKey,
  type RoleDefinition,
  type TeamAuditEventType,
  type TeamInvitationStatus,
} from '../lib/rbac.ts';
import {
  assertValidTenantId,
  normalizeCanonicalRole,
  type OrganizationRole,
  type PrimaryOrganizationRole,
} from '../lib/tenant.ts';
import { analyticsStore } from './analyticsStore.ts';
import { assertWithinUsageLimit } from './billingUsageService.ts';
import {
  organizationStore,
  type MembershipStatus,
  type OrganizationBundle,
} from './organizationStore.ts';
import { sessionStore } from './sessionStore.ts';

export interface TeamInvitationRecord {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  displayName: string;
  role: PrimaryOrganizationRole;
  status: TeamInvitationStatus;
  inviteCode: string;
  tokenHash: string;
  invitedBy: string;
  invitedByEmail: string;
  acceptedByUserId: string;
  note: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamInvitationPublicView {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  displayName: string;
  role: PrimaryOrganizationRole;
  status: TeamInvitationStatus;
  inviteCode?: string;
  invitedBy: string;
  invitedByEmail: string;
  acceptedByUserId: string;
  note: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrgRolePolicyRecord {
  organizationId: string;
  role: PrimaryOrganizationRole;
  permissions: PermissionKey[];
  isCustomized: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface MemberPermissionOverrideRecord {
  organizationId: string;
  userId: string;
  grantedPermissions: PermissionKey[];
  revokedPermissions: PermissionKey[];
  updatedBy: string;
  updatedAt: string;
}

export interface TeamMemberProfileIdentity {
  userId: string;
  email: string;
  displayName: string;
  updatedAt: string;
}

export interface TeamMemberView {
  id: string;
  organizationId: string;
  userId: string;
  email: string;
  displayName: string;
  rawRole: OrganizationRole;
  effectiveRole: PrimaryOrganizationRole;
  roleLabel: string;
  isOwner: boolean;
  status: MembershipStatus;
  rolePermissions: PermissionKey[];
  grantedPermissions: PermissionKey[];
  revokedPermissions: PermissionKey[];
  effectivePermissions: PermissionKey[];
  hasCustomOverrides: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TeamAuditLogRecord {
  id: string;
  organizationId: string;
  actorUserId: string;
  actorEmail: string;
  actorRole: OrganizationRole;
  eventType: TeamAuditEventType;
  targetUserId: string;
  targetEmail: string;
  summary: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface EffectiveMemberPermissions {
  organizationId: string;
  userId: string;
  rawRole: OrganizationRole;
  effectiveRole: PrimaryOrganizationRole;
  isOwner: boolean;
  rolePermissions: PermissionKey[];
  grantedPermissions: PermissionKey[];
  revokedPermissions: PermissionKey[];
  effectivePermissions: PermissionKey[];
}

export interface TeamDashboardSummary {
  totalMembers: number;
  activeMembers: number;
  suspendedMembers: number;
  pendingInvitations: number;
  ownerCount: number;
  customPolicyCount: number;
  customOverrideMemberCount: number;
}

export interface TeamOverviewResponse {
  organizationId: string;
  organizationName: string;
  currentUser: {
    userId: string;
    rawRole: OrganizationRole;
    effectiveRole: PrimaryOrganizationRole;
    isOwner: boolean;
    effectivePermissions: PermissionKey[];
  };
  summary: TeamDashboardSummary;
  members: TeamMemberView[];
  invitations: TeamInvitationPublicView[];
  rolePolicies: OrgRolePolicyRecord[];
  roles: RoleDefinition[];
  permissionCatalog: PermissionDefinition[];
  permissionCategories: PermissionCategoryMeta[];
  auditLogs: TeamAuditLogRecord[];
}

interface PersistedTeamSnapshot {
  invitations: TeamInvitationRecord[];
  rolePolicies: OrgRolePolicyRecord[];
  memberOverrides: MemberPermissionOverrideRecord[];
  memberIdentities: TeamMemberProfileIdentity[];
  auditLogs: TeamAuditLogRecord[];
}

const MAX_AUDIT_LOGS_PER_ORG = 400;

function policyKey(organizationId: string, role: PrimaryOrganizationRole): string {
  return `${organizationId}::${role}`;
}

function memberKey(organizationId: string, userId: string): string {
  return `${organizationId}::${userId}`;
}

function sanitizePermissionsList(raw: PermissionKey[]): PermissionKey[] {
  const seen = new Set<PermissionKey>();
  const out: PermissionKey[] = [];
  for (const key of raw) {
    if (ALL_PERMISSION_SET.has(key) && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

function toPublicInvitation(
  inv: TeamInvitationRecord,
  includeCode: boolean
): TeamInvitationPublicView {
  return {
    id: inv.id,
    organizationId: inv.organizationId,
    organizationName: inv.organizationName,
    email: inv.email,
    displayName: inv.displayName,
    role: inv.role,
    status: inv.status,
    inviteCode: includeCode ? inv.inviteCode : undefined,
    invitedBy: inv.invitedBy,
    invitedByEmail: inv.invitedByEmail,
    acceptedByUserId: inv.acceptedByUserId,
    note: inv.note,
    expiresAt: inv.expiresAt,
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt,
  };
}

class TeamStore {
  private readonly invitations = new Map<string, TeamInvitationRecord>();
  private readonly rolePolicies = new Map<string, OrgRolePolicyRecord>();
  private readonly memberOverrides = new Map<string, MemberPermissionOverrideRecord>();
  private readonly memberIdentities = new Map<string, TeamMemberProfileIdentity>();
  private readonly auditLogsByOrg = new Map<string, TeamAuditLogRecord[]>();

  private readonly persistencePath: string;
  private persistenceEnabled: boolean;

  constructor() {
    this.persistenceEnabled = process.env.NODE_ENV !== 'test';
    this.persistencePath = path.resolve(process.cwd(), '.data', 'team_rbac.json');
    if (this.persistenceEnabled) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedTeamSnapshot;
      for (const inv of parsed.invitations || []) {
        this.invitations.set(inv.id, inv);
      }
      for (const pol of parsed.rolePolicies || []) {
        this.rolePolicies.set(policyKey(pol.organizationId, pol.role), pol);
      }
      for (const ov of parsed.memberOverrides || []) {
        this.memberOverrides.set(memberKey(ov.organizationId, ov.userId), ov);
      }
      for (const ident of parsed.memberIdentities || []) {
        this.memberIdentities.set(ident.userId, ident);
      }
      for (const log of parsed.auditLogs || []) {
        const list = this.auditLogsByOrg.get(log.organizationId) || [];
        list.push(log);
        this.auditLogsByOrg.set(log.organizationId, list);
      }
      for (const list of this.auditLogsByOrg.values()) {
        list.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      }
    } catch {
      // Ignore corrupt store file on startup
    }
  }

  private saveToDisk(): void {
    if (!this.persistenceEnabled) return;
    try {
      const dir = path.dirname(this.persistencePath);
      fs.mkdirSync(dir, { recursive: true });
      const allLogs: TeamAuditLogRecord[] = [];
      for (const list of this.auditLogsByOrg.values()) {
        allLogs.push(...list.slice(0, MAX_AUDIT_LOGS_PER_ORG));
      }
      const snapshot: PersistedTeamSnapshot = {
        invitations: Array.from(this.invitations.values()),
        rolePolicies: Array.from(this.rolePolicies.values()),
        memberOverrides: Array.from(this.memberOverrides.values()),
        memberIdentities: Array.from(this.memberIdentities.values()),
        auditLogs: allLogs,
      };
      const tmp = `${this.persistencePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmp, this.persistencePath);
    } catch {
      // Non-fatal in read-only edge cases
    }
  }

  recordUserIdentity(params: {
    userId: string;
    email?: string;
    displayName?: string;
  }): void {
    if (!params.userId) return;
    const email = (params.email || '').trim().toLowerCase();
    const displayName = (params.displayName || '').trim();
    if (!email && !displayName) return;

    const existing = this.memberIdentities.get(params.userId);
    const nextEmail = email || existing?.email || '';
    const nextDisplayName =
      displayName || existing?.displayName || nextEmail.split('@')[0] || '';

    if (
      existing &&
      existing.email === nextEmail &&
      existing.displayName === nextDisplayName
    ) {
      return;
    }

    this.memberIdentities.set(params.userId, {
      userId: params.userId,
      email: nextEmail,
      displayName: nextDisplayName,
      updatedAt: new Date().toISOString(),
    });
    this.saveToDisk();
  }

  resolveUserIdentity(userId: string): { email: string; displayName: string } {
    const stored = this.memberIdentities.get(userId);
    const session = sessionStore.getKnownUserIdentity(userId);
    const email = stored?.email || session?.email || '';
    const displayName =
      stored?.displayName ||
      session?.displayName ||
      (email ? email.split('@')[0]! : `User ${userId.slice(0, 8)}`);
    return { email, displayName };
  }

  private appendAuditLog(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    actorRole: OrganizationRole;
    eventType: TeamAuditEventType;
    targetUserId?: string;
    targetEmail?: string;
    summary: string;
    details?: Record<string, unknown>;
  }): TeamAuditLogRecord {
    const record: TeamAuditLogRecord = {
      id: `tlog_${generateSecureToken(8)}`,
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      eventType: params.eventType,
      targetUserId: params.targetUserId || '',
      targetEmail: params.targetEmail || '',
      summary: params.summary,
      details: params.details || {},
      createdAt: new Date().toISOString(),
    };
    const existing = this.auditLogsByOrg.get(params.organizationId) || [];
    const updated = [record, ...existing].slice(0, MAX_AUDIT_LOGS_PER_ORG);
    this.auditLogsByOrg.set(params.organizationId, updated);

    const severity =
      record.eventType === 'ownership_transferred' ||
      record.eventType === 'role_policy_updated' ||
      record.eventType === 'member_removed'
        ? 'high'
        : record.eventType === 'permissions_updated' ||
            record.eventType === 'role_assigned' ||
            record.eventType === 'member_suspended'
          ? 'medium'
          : 'low';

    analyticsStore.recordSecurityAudit({
      organizationId: record.organizationId,
      dedupeKey: `team_audit:${record.id}`,
      category: 'rbac',
      eventType: record.eventType,
      severity,
      actorUserId: record.actorUserId,
      actorEmail: record.actorEmail,
      actorRole: record.actorRole,
      targetId: record.targetUserId || record.id,
      summary: record.summary,
      createdAt: record.createdAt,
    });

    return record;
  }

  private expireStaleInvitations(organizationId?: string): boolean {
    const nowMs = Date.now();
    let changed = false;
    for (const inv of this.invitations.values()) {
      if (organizationId && inv.organizationId !== organizationId) continue;
      if (inv.status === 'pending' && new Date(inv.expiresAt).getTime() <= nowMs) {
        inv.status = 'expired';
        inv.updatedAt = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) {
      this.saveToDisk();
    }
    return changed;
  }

  getRolePolicy(
    organizationId: string,
    role: PrimaryOrganizationRole
  ): OrgRolePolicyRecord {
    const existing = this.rolePolicies.get(policyKey(organizationId, role));
    if (existing) {
      if (role === 'owner') {
        const merged = sanitizePermissionsList([
          ...existing.permissions,
          ...OWNER_LOCKED_PERMISSIONS,
        ]);
        return { ...existing, permissions: merged };
      }
      return existing;
    }
    return {
      organizationId,
      role,
      permissions: [...DEFAULT_ROLE_PERMISSIONS[role]],
      isCustomized: false,
      updatedBy: 'system',
      updatedAt: new Date(0).toISOString(),
    };
  }

  listRolePolicies(organizationId: string): OrgRolePolicyRecord[] {
    return ROLE_DEFINITIONS.map((def) =>
      this.getRolePolicy(organizationId, def.id)
    );
  }

  private computeEffectivePermissionsForMembership(params: {
    organizationId: string;
    userId: string;
    rawRole: OrganizationRole;
    ownerId: string;
  }): EffectiveMemberPermissions {
    const isOwner =
      params.ownerId === params.userId || params.rawRole === 'owner';
    const effectiveRole: PrimaryOrganizationRole = isOwner
      ? 'owner'
      : normalizeCanonicalRole(params.rawRole);

    const policy = this.getRolePolicy(params.organizationId, effectiveRole);
    const override = this.memberOverrides.get(
      memberKey(params.organizationId, params.userId)
    );

    const granted = override ? sanitizePermissionsList(override.grantedPermissions) : [];
    const revoked = override ? sanitizePermissionsList(override.revokedPermissions) : [];

    const set = new Set<PermissionKey>(policy.permissions);
    for (const p of granted) {
      set.add(p);
    }
    for (const p of revoked) {
      set.delete(p);
    }
    if (isOwner) {
      for (const locked of OWNER_LOCKED_PERMISSIONS) {
        set.add(locked);
      }
    }

    const effectivePermissions = PERMISSION_KEYS.filter((p) => set.has(p));

    return {
      organizationId: params.organizationId,
      userId: params.userId,
      rawRole: params.rawRole,
      effectiveRole,
      isOwner,
      rolePermissions: [...policy.permissions],
      grantedPermissions: granted,
      revokedPermissions: isOwner
        ? revoked.filter((p) => !OWNER_LOCKED_PERMISSIONS.includes(p))
        : revoked,
      effectivePermissions,
    };
  }

  resolveMemberPermissions(
    organizationId: string,
    userId: string
  ): EffectiveMemberPermissions {
    const ctx = organizationStore.requireMemberContext(organizationId, userId);
    const org = organizationStore.getOrganizationRaw(organizationId)!;
    return this.computeEffectivePermissionsForMembership({
      organizationId,
      userId,
      rawRole: ctx.role,
      ownerId: org.ownerId,
    });
  }

  hasPermission(
    organizationId: string,
    userId: string,
    permission: PermissionKey
  ): boolean {
    const resolved = this.resolveMemberPermissions(organizationId, userId);
    return resolved.effectivePermissions.includes(permission);
  }

  hasAnyPermission(
    organizationId: string,
    userId: string,
    permissions: PermissionKey[]
  ): boolean {
    const resolved = this.resolveMemberPermissions(organizationId, userId);
    return permissions.some((p) => resolved.effectivePermissions.includes(p));
  }

  assertPermission(
    organizationId: string,
    userId: string,
    permission: PermissionKey,
    customMessage?: string
  ): EffectiveMemberPermissions {
    const resolved = this.resolveMemberPermissions(organizationId, userId);
    if (!resolved.effectivePermissions.includes(permission)) {
      const ident = this.resolveUserIdentity(userId);
      analyticsStore.recordSecurityAudit({
        organizationId,
        category: 'access_control',
        eventType: 'permission_denied',
        severity: 'medium',
        actorUserId: userId,
        actorEmail: ident.email,
        actorRole: resolved.effectiveRole,
        targetId: permission,
        summary: `Blocked unauthorized attempt by ${ident.email || userId} (${resolved.effectiveRole}) missing "${permission}".`,
      });
      throw new ForbiddenError(
        customMessage ||
          `Access denied: missing "${permission}" permission in this organization.`
      );
    }
    return resolved;
  }

  assertAnyPermission(
    organizationId: string,
    userId: string,
    permissions: PermissionKey[],
    customMessage?: string
  ): EffectiveMemberPermissions {
    const resolved = this.resolveMemberPermissions(organizationId, userId);
    if (!permissions.some((p) => resolved.effectivePermissions.includes(p))) {
      const ident = this.resolveUserIdentity(userId);
      analyticsStore.recordSecurityAudit({
        organizationId,
        category: 'access_control',
        eventType: 'permission_denied',
        severity: 'medium',
        actorUserId: userId,
        actorEmail: ident.email,
        actorRole: resolved.effectiveRole,
        targetId: permissions[0] || '',
        summary: `Blocked unauthorized attempt by ${ident.email || userId} (${resolved.effectiveRole}) requiring [${permissions.join(', ')}].`,
      });
      throw new ForbiddenError(
        customMessage ||
          `Access denied: requires one of [${permissions.join(', ')}] in this organization.`
      );
    }
    return resolved;
  }

  private buildTeamMemberView(
    organizationId: string,
    ownerId: string,
    membership: {
      id: string;
      organizationId: string;
      userId: string;
      role: OrganizationRole;
      status: MembershipStatus;
      createdAt: string;
      updatedAt: string;
    }
  ): TeamMemberView {
    const resolved = this.computeEffectivePermissionsForMembership({
      organizationId,
      userId: membership.userId,
      rawRole: membership.role,
      ownerId,
    });
    const identity = this.resolveUserIdentity(membership.userId);
    const roleDef = getRoleDefinition(resolved.effectiveRole);
    return {
      id: membership.id,
      organizationId: membership.organizationId,
      userId: membership.userId,
      email: identity.email,
      displayName: identity.displayName,
      rawRole: membership.role,
      effectiveRole: resolved.effectiveRole,
      roleLabel: roleDef.label,
      isOwner: resolved.isOwner,
      status: membership.status,
      rolePermissions: resolved.rolePermissions,
      grantedPermissions: resolved.grantedPermissions,
      revokedPermissions: resolved.revokedPermissions,
      effectivePermissions: resolved.effectivePermissions,
      hasCustomOverrides:
        resolved.grantedPermissions.length > 0 ||
        resolved.revokedPermissions.length > 0,
      createdAt: membership.createdAt,
      updatedAt: membership.updatedAt,
    };
  }

  getTeamOverview(params: {
    organizationId: string;
    userId: string;
    userEmail?: string;
    userDisplayName?: string;
  }): TeamOverviewResponse {
    assertValidTenantId(params.organizationId, 'organizationId');
    assertValidTenantId(params.userId, 'userId');

    if (params.userEmail || params.userDisplayName) {
      this.recordUserIdentity({
        userId: params.userId,
        email: params.userEmail,
        displayName: params.userDisplayName,
      });
    }

    const callerPerms = this.assertPermission(
      params.organizationId,
      params.userId,
      'team:view',
      'You do not have permission to view Team & Permissions for this organization.'
    );
    const org = organizationStore.getOrganizationRaw(params.organizationId)!;
    this.expireStaleInvitations(params.organizationId);

    const rawMemberships = organizationStore.listAllMembershipsInternal(
      params.organizationId
    );
    const members = rawMemberships
      .map((m) => this.buildTeamMemberView(params.organizationId, org.ownerId, m))
      .sort((a, b) => {
        const rankDiff =
          getRoleDefinition(b.effectiveRole).hierarchyRank -
          getRoleDefinition(a.effectiveRole).hierarchyRank;
        if (rankDiff !== 0) return rankDiff;
        return a.displayName.localeCompare(b.displayName);
      });

    const canSeeInviteCodes = callerPerms.effectivePermissions.includes('team:invite');
    const invitations = Array.from(this.invitations.values())
      .filter((inv) => inv.organizationId === params.organizationId)
      .sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .map((inv) => toPublicInvitation(inv, canSeeInviteCodes));

    const rolePolicies = this.listRolePolicies(params.organizationId);
    const canViewAudit =
      callerPerms.effectivePermissions.includes('audit:view') ||
      callerPerms.effectivePermissions.includes('team:manage_roles') ||
      callerPerms.effectivePermissions.includes('team:manage_permissions');

    const auditLogs = canViewAudit
      ? [...(this.auditLogsByOrg.get(params.organizationId) || [])]
      : [];

    const summary: TeamDashboardSummary = {
      totalMembers: members.length,
      activeMembers: members.filter((m) => m.status === 'active').length,
      suspendedMembers: members.filter((m) => m.status === 'suspended').length,
      pendingInvitations: invitations.filter((i) => i.status === 'pending').length,
      ownerCount: members.filter((m) => m.status === 'active' && m.isOwner).length,
      customPolicyCount: rolePolicies.filter((p) => p.isCustomized).length,
      customOverrideMemberCount: members.filter((m) => m.hasCustomOverrides).length,
    };

    return {
      organizationId: params.organizationId,
      organizationName: org.name,
      currentUser: {
        userId: params.userId,
        rawRole: callerPerms.rawRole,
        effectiveRole: callerPerms.effectiveRole,
        isOwner: callerPerms.isOwner,
        effectivePermissions: callerPerms.effectivePermissions,
      },
      summary,
      members,
      invitations,
      rolePolicies,
      roles: ROLE_DEFINITIONS,
      permissionCatalog: PERMISSION_CATALOG,
      permissionCategories: PERMISSION_CATEGORIES,
      auditLogs,
    };
  }

  getMemberDetail(params: {
    organizationId: string;
    actorUserId: string;
    targetUserId: string;
  }): TeamMemberView {
    if (params.actorUserId !== params.targetUserId) {
      this.assertPermission(
        params.organizationId,
        params.actorUserId,
        'team:view',
        'You do not have permission to view member profiles.'
      );
    } else {
      organizationStore.requireMemberContext(
        params.organizationId,
        params.actorUserId
      );
    }
    const org = organizationStore.getOrganizationRaw(params.organizationId)!;
    const membership = organizationStore.getMembershipRaw(
      params.organizationId,
      params.targetUserId
    );
    if (!membership) {
      throw new NotFoundError('Team member not found in this organization.');
    }
    return this.buildTeamMemberView(params.organizationId, org.ownerId, membership);
  }

  listAuditLogs(params: {
    organizationId: string;
    actorUserId: string;
    limit?: number;
  }): TeamAuditLogRecord[] {
    this.assertAnyPermission(
      params.organizationId,
      params.actorUserId,
      ['audit:view', 'team:manage_permissions', 'team:manage_roles'],
      'You do not have permission to view the Team & Permissions audit log.'
    );
    const maxItems = Math.min(400, Math.max(1, params.limit ?? 200));
    return [...(this.auditLogsByOrg.get(params.organizationId) || [])].slice(
      0,
      maxItems
    );
  }

  createInvitation(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    email: string;
    displayName?: string;
    role: PrimaryOrganizationRole;
    note?: string;
    expiresInDays?: number;
  }): { invitation: TeamInvitationPublicView; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:invite',
      'You do not have permission to invite members to this organization.'
    );
    const org = organizationStore.getOrganizationRaw(params.organizationId)!;

    // Privilege escalation guard: non-owners cannot invite an Owner;
    // non-admins cannot invite an Admin.
    if (params.role === 'owner' && !callerPerms.isOwner) {
      throw new ForbiddenError(
        'Only an authorized Owner can invite another Owner.'
      );
    }
    if (
      params.role === 'admin' &&
      !callerPerms.isOwner &&
      callerPerms.effectiveRole !== 'admin'
    ) {
      throw new ForbiddenError(
        'Only an Owner or Admin can invite an Administrator.'
      );
    }

    const normalizedEmail = params.email.trim().toLowerCase();
    if (!normalizedEmail) {
      throw new ValidationError('Invitee email address is required.');
    }

    this.expireStaleInvitations(params.organizationId);

    // Check if an active member already uses this email
    const existingMembers = organizationStore.listAllMembershipsInternal(
      params.organizationId
    );
    for (const mem of existingMembers) {
      const ident = this.resolveUserIdentity(mem.userId);
      if (
        mem.status === 'active' &&
        ident.email &&
        ident.email.toLowerCase() === normalizedEmail
      ) {
        throw new ConflictError(
          `${normalizedEmail} is already an active member of this organization.`
        );
      }
    }

    // Check for duplicate pending invitation
    for (const inv of this.invitations.values()) {
      if (
        inv.organizationId === params.organizationId &&
        inv.email === normalizedEmail &&
        inv.status === 'pending'
      ) {
        throw new ConflictError(
          `A pending invitation already exists for ${normalizedEmail}. Use Resend or Revoke instead.`
        );
      }
    }

    assertWithinUsageLimit(params.organizationId, 'teamMembers', {
      actorUserId: params.actorUserId,
    });

    const now = new Date();
    const ttlDays = Math.min(30, Math.max(1, params.expiresInDays || 7));
    const expiresAt = new Date(
      now.getTime() + ttlDays * 24 * 60 * 60 * 1000
    ).toISOString();
    const rawCode = `inv_${generateSecureToken(12)}`;

    const record: TeamInvitationRecord = {
      id: `tinv_${generateSecureToken(10)}`,
      organizationId: params.organizationId,
      organizationName: org.name,
      email: normalizedEmail,
      displayName: (params.displayName || '').trim(),
      role: params.role,
      status: 'pending',
      inviteCode: rawCode,
      tokenHash: hashToken(rawCode),
      invitedBy: params.actorUserId,
      invitedByEmail: params.actorEmail,
      acceptedByUserId: '',
      note: (params.note || '').trim(),
      expiresAt,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    this.invitations.set(record.id, record);
    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType: 'member_invited',
      targetEmail: normalizedEmail,
      summary: `Invited ${normalizedEmail} as ${getRoleDefinition(params.role).label}.`,
      details: {
        invitationId: record.id,
        role: params.role,
        expiresAt,
      },
    });
    this.saveToDisk();

    return {
      invitation: toPublicInvitation(record, true),
      auditLog,
    };
  }

  resendInvitation(params: {
    organizationId: string;
    invitationId: string;
    actorUserId: string;
    actorEmail: string;
  }): { invitation: TeamInvitationPublicView; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:invite',
      'You do not have permission to resend invitations.'
    );
    const inv = this.invitations.get(params.invitationId);
    if (!inv) {
      throw new NotFoundError('Invitation not found.');
    }
    if (inv.organizationId !== params.organizationId) {
      throw new TenantIsolationError(
        'Access denied: invitation belongs to a different organization.'
      );
    }
    if (inv.status === 'accepted') {
      throw new ConflictError('This invitation has already been accepted.');
    }
    if (inv.status === 'revoked') {
      throw new ConflictError('Revoked invitations cannot be resent. Send a new invite instead.');
    }

    const now = new Date();
    const newCode = `inv_${generateSecureToken(12)}`;
    inv.inviteCode = newCode;
    inv.tokenHash = hashToken(newCode);
    inv.status = 'pending';
    inv.expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    inv.updatedAt = now.toISOString();

    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType: 'invitation_resent',
      targetEmail: inv.email,
      summary: `Resent invitation to ${inv.email} (expires ${new Date(inv.expiresAt).toLocaleDateString()}).`,
      details: { invitationId: inv.id, role: inv.role },
    });
    this.saveToDisk();

    return {
      invitation: toPublicInvitation(inv, true),
      auditLog,
    };
  }

  revokeInvitation(params: {
    organizationId: string;
    invitationId: string;
    actorUserId: string;
    actorEmail: string;
  }): { invitation: TeamInvitationPublicView; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:invite',
      'You do not have permission to revoke invitations.'
    );
    const inv = this.invitations.get(params.invitationId);
    if (!inv) {
      throw new NotFoundError('Invitation not found.');
    }
    if (inv.organizationId !== params.organizationId) {
      throw new TenantIsolationError(
        'Access denied: invitation belongs to a different organization.'
      );
    }
    if (inv.status === 'accepted') {
      throw new ConflictError('Cannot revoke an invitation that was already accepted.');
    }
    if (inv.status === 'revoked') {
      throw new ConflictError('This invitation is already revoked.');
    }

    inv.status = 'revoked';
    inv.updatedAt = new Date().toISOString();

    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType: 'invitation_revoked',
      targetEmail: inv.email,
      summary: `Revoked pending invitation for ${inv.email}.`,
      details: { invitationId: inv.id, role: inv.role },
    });
    this.saveToDisk();

    return {
      invitation: toPublicInvitation(inv, true),
      auditLog,
    };
  }

  listPendingInvitationsForEmail(email: string): TeamInvitationPublicView[] {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return [];
    this.expireStaleInvitations();
    return Array.from(this.invitations.values())
      .filter((inv) => inv.email === normalized && inv.status === 'pending')
      .sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .map((inv) => toPublicInvitation(inv, false));
  }

  acceptInvitation(params: {
    invitationId?: string;
    inviteToken?: string;
    userId: string;
    userEmail: string;
    userDisplayName?: string;
  }): {
    invitation: TeamInvitationPublicView;
    bundle: OrganizationBundle;
    member: TeamMemberView;
    auditLog: TeamAuditLogRecord;
  } {
    assertValidTenantId(params.userId, 'userId');
    const normalizedEmail = params.userEmail.trim().toLowerCase();
    if (!normalizedEmail) {
      throw new ForbiddenError('A verified email address is required to accept an invitation.');
    }

    let inv: TeamInvitationRecord | undefined;
    if (params.invitationId) {
      inv = this.invitations.get(params.invitationId);
    } else if (params.inviteToken) {
      const candidateHash = hashToken(params.inviteToken.trim());
      for (const item of this.invitations.values()) {
        const a = Buffer.from(item.tokenHash, 'hex');
        const b = Buffer.from(candidateHash, 'hex');
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          inv = item;
          break;
        }
      }
    }

    if (!inv) {
      throw new NotFoundError('Invitation not found or invalid invite code.');
    }

    if (params.inviteToken && params.invitationId) {
      const suppliedHash = hashToken(params.inviteToken.trim());
      const storedBuf = Buffer.from(inv.tokenHash, 'hex');
      const suppliedBuf = Buffer.from(suppliedHash, 'hex');
      if (
        storedBuf.length !== suppliedBuf.length ||
        !crypto.timingSafeEqual(storedBuf, suppliedBuf)
      ) {
        throw new ForbiddenError('Invalid invitation verification token.');
      }
    }

    if (inv.email !== normalizedEmail) {
      throw new ForbiddenError(
        `This invitation was issued to ${inv.email}. Sign in with that verified email to accept it.`
      );
    }

    this.expireStaleInvitations(inv.organizationId);
    if (inv.status === 'expired') {
      throw new ConflictError('This invitation has expired. Ask a workspace admin to resend it.');
    }
    if (inv.status === 'revoked') {
      throw new ConflictError('This invitation has been revoked.');
    }
    if (inv.status === 'accepted') {
      throw new ConflictError('This invitation has already been accepted.');
    }

    assertWithinUsageLimit(inv.organizationId, 'teamMembers', {
      actorUserId: params.userId,
      activeMembersOnly: true,
    });

    const bundle = organizationStore.addInvitedMember({
      organizationId: inv.organizationId,
      userId: params.userId,
      role: inv.role,
    });

    this.recordUserIdentity({
      userId: params.userId,
      email: normalizedEmail,
      displayName: params.userDisplayName || inv.displayName,
    });

    const now = new Date().toISOString();
    inv.status = 'accepted';
    inv.acceptedByUserId = params.userId;
    inv.updatedAt = now;

    const auditLog = this.appendAuditLog({
      organizationId: inv.organizationId,
      actorUserId: params.userId,
      actorEmail: normalizedEmail,
      actorRole: inv.role,
      eventType: 'invitation_accepted',
      targetUserId: params.userId,
      targetEmail: normalizedEmail,
      summary: `${normalizedEmail} accepted invitation and joined as ${getRoleDefinition(inv.role).label}.`,
      details: { invitationId: inv.id, role: inv.role },
    });
    this.saveToDisk();

    const member = this.buildTeamMemberView(
      inv.organizationId,
      bundle.organization.ownerId,
      bundle.membership
    );

    return {
      invitation: toPublicInvitation(inv, false),
      bundle,
      member,
      auditLog,
    };
  }

  assignMemberRole(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    targetUserId: string;
    nextRole: OrganizationRole;
    note?: string;
  }): { member: TeamMemberView; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:manage_roles',
      'You do not have permission to assign member roles.'
    );
    const org = organizationStore.getOrganizationRaw(params.organizationId)!;
    const existingTarget = organizationStore.getMembershipRaw(
      params.organizationId,
      params.targetUserId
    );
    if (!existingTarget) {
      throw new NotFoundError('Team member not found in this organization.');
    }

    const targetCurrentlyOwner =
      org.ownerId === params.targetUserId || existingTarget.role === 'owner';

    // Non-owners cannot promote anyone to Owner or alter an existing Owner's role
    if (
      (params.nextRole === 'owner' || targetCurrentlyOwner) &&
      !callerPerms.isOwner
    ) {
      throw new ForbiddenError(
        'Only an authorized Owner can assign or modify an Owner role.'
      );
    }

    const { organization, membership, previousRole } =
      organizationStore.updateMemberRole({
        organizationId: params.organizationId,
        targetUserId: params.targetUserId,
        nextRole: params.nextRole,
      });

    const targetIdentity = this.resolveUserIdentity(params.targetUserId);
    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType: 'role_assigned',
      targetUserId: params.targetUserId,
      targetEmail: targetIdentity.email,
      summary: `Changed role for ${targetIdentity.email || params.targetUserId} from ${previousRole} to ${params.nextRole}.`,
      details: {
        previousRole,
        nextRole: params.nextRole,
        note: params.note || '',
      },
    });
    this.saveToDisk();

    return {
      member: this.buildTeamMemberView(
        params.organizationId,
        organization.ownerId,
        membership
      ),
      auditLog,
    };
  }

  updateMemberStatus(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    targetUserId: string;
    nextStatus: 'active' | 'suspended';
    reason?: string;
  }): { member: TeamMemberView; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:remove_member',
      'You do not have permission to suspend or reactivate team members.'
    );
    const org = organizationStore.getOrganizationRaw(params.organizationId)!;
    const target = organizationStore.getMembershipRaw(
      params.organizationId,
      params.targetUserId
    );
    if (!target) {
      throw new NotFoundError('Team member not found in this organization.');
    }
    const targetIsOwner =
      org.ownerId === params.targetUserId || target.role === 'owner';
    if (targetIsOwner && !callerPerms.isOwner) {
      throw new ForbiddenError(
        'Only an authorized Owner can suspend or reactivate another Owner.'
      );
    }

    const { membership, previousStatus } = organizationStore.updateMemberStatus({
      organizationId: params.organizationId,
      targetUserId: params.targetUserId,
      nextStatus: params.nextStatus,
    });

    const targetIdentity = this.resolveUserIdentity(params.targetUserId);
    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType:
        params.nextStatus === 'suspended' ? 'member_suspended' : 'member_reactivated',
      targetUserId: params.targetUserId,
      targetEmail: targetIdentity.email,
      summary:
        params.nextStatus === 'suspended'
          ? `Suspended access for ${targetIdentity.email || params.targetUserId}.`
          : `Reactivated access for ${targetIdentity.email || params.targetUserId}.`,
      details: {
        previousStatus,
        nextStatus: params.nextStatus,
        reason: params.reason || '',
      },
    });
    this.saveToDisk();

    return {
      member: this.buildTeamMemberView(
        params.organizationId,
        org.ownerId,
        membership
      ),
      auditLog,
    };
  }

  removeMember(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    targetUserId: string;
  }): { removed: true; userId: string; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:remove_member',
      'You do not have permission to remove team members.'
    );
    const org = organizationStore.getOrganizationRaw(params.organizationId)!;
    const target = organizationStore.getMembershipRaw(
      params.organizationId,
      params.targetUserId
    );
    if (!target) {
      throw new NotFoundError('Team member not found in this organization.');
    }
    const targetIsOwner =
      org.ownerId === params.targetUserId || target.role === 'owner';
    if (targetIsOwner && !callerPerms.isOwner) {
      throw new ForbiddenError(
        'Only an authorized Owner can remove another Owner.'
      );
    }

    const res = organizationStore.removeMember({
      organizationId: params.organizationId,
      targetUserId: params.targetUserId,
    });

    this.memberOverrides.delete(
      memberKey(params.organizationId, params.targetUserId)
    );

    const targetIdentity = this.resolveUserIdentity(params.targetUserId);
    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType: 'member_removed',
      targetUserId: params.targetUserId,
      targetEmail: targetIdentity.email,
      summary: `Removed ${targetIdentity.email || params.targetUserId} (${res.removedMembership.role}) from the organization.`,
      details: { previousRole: res.removedMembership.role },
    });
    this.saveToDisk();

    return {
      removed: true,
      userId: params.targetUserId,
      auditLog,
    };
  }

  updateMemberPermissions(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    targetUserId: string;
    grantedPermissions: PermissionKey[];
    revokedPermissions: PermissionKey[];
    note?: string;
  }): { member: TeamMemberView; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:manage_permissions',
      'You do not have permission to edit member permission overrides.'
    );
    const org = organizationStore.getOrganizationRaw(params.organizationId)!;
    const target = organizationStore.getMembershipRaw(
      params.organizationId,
      params.targetUserId
    );
    if (!target) {
      throw new NotFoundError('Team member not found in this organization.');
    }
    const targetIsOwner =
      org.ownerId === params.targetUserId || target.role === 'owner';
    if (targetIsOwner && !callerPerms.isOwner) {
      throw new ForbiddenError(
        'Only an authorized Owner can modify permissions for an Owner.'
      );
    }

    const cleanGranted = sanitizePermissionsList(params.grantedPermissions);
    const cleanRevoked = sanitizePermissionsList(params.revokedPermissions).filter(
      (p) => !cleanGranted.includes(p)
    );

    const finalRevoked = targetIsOwner
      ? cleanRevoked.filter((p) => !OWNER_LOCKED_PERMISSIONS.includes(p))
      : cleanRevoked;

    const now = new Date().toISOString();
    const key = memberKey(params.organizationId, params.targetUserId);
    if (cleanGranted.length === 0 && finalRevoked.length === 0) {
      this.memberOverrides.delete(key);
    } else {
      this.memberOverrides.set(key, {
        organizationId: params.organizationId,
        userId: params.targetUserId,
        grantedPermissions: cleanGranted,
        revokedPermissions: finalRevoked,
        updatedBy: params.actorUserId,
        updatedAt: now,
      });
    }

    const targetIdentity = this.resolveUserIdentity(params.targetUserId);
    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType: 'permissions_updated',
      targetUserId: params.targetUserId,
      targetEmail: targetIdentity.email,
      summary: `Updated custom permissions for ${targetIdentity.email || params.targetUserId} (+${cleanGranted.length} / -${finalRevoked.length}).`,
      details: {
        grantedPermissions: cleanGranted,
        revokedPermissions: finalRevoked,
        note: params.note || '',
      },
    });
    this.saveToDisk();

    return {
      member: this.buildTeamMemberView(
        params.organizationId,
        org.ownerId,
        target
      ),
      auditLog,
    };
  }

  updateRolePolicy(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    role: PrimaryOrganizationRole;
    permissions: PermissionKey[];
    resetToDefault?: boolean;
  }): { policy: OrgRolePolicyRecord; auditLog: TeamAuditLogRecord } {
    const callerPerms = this.assertPermission(
      params.organizationId,
      params.actorUserId,
      'team:manage_permissions',
      'You do not have permission to edit role permission policies.'
    );
    if (params.role === 'owner' && !callerPerms.isOwner) {
      throw new ForbiddenError(
        'Only an authorized Owner can view or update the Owner policy.'
      );
    }

    const now = new Date().toISOString();
    let finalPermissions = params.resetToDefault
      ? [...DEFAULT_ROLE_PERMISSIONS[params.role]]
      : sanitizePermissionsList(params.permissions);

    if (params.role === 'owner') {
      finalPermissions = sanitizePermissionsList([
        ...finalPermissions,
        ...OWNER_LOCKED_PERMISSIONS,
      ]);
    }

    const isCustomized = !params.resetToDefault;
    const key = policyKey(params.organizationId, params.role);
    const policy: OrgRolePolicyRecord = {
      organizationId: params.organizationId,
      role: params.role,
      permissions: finalPermissions,
      isCustomized,
      updatedBy: params.actorUserId,
      updatedAt: now,
    };

    if (params.resetToDefault) {
      this.rolePolicies.delete(key);
    } else {
      this.rolePolicies.set(key, policy);
    }

    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: callerPerms.effectiveRole,
      eventType: 'role_policy_updated',
      summary: params.resetToDefault
        ? `Reset ${getRoleDefinition(params.role).label} role permissions to defaults.`
        : `Updated ${getRoleDefinition(params.role).label} role permissions (${finalPermissions.length} enabled).`,
      details: {
        role: params.role,
        permissionCount: finalPermissions.length,
        resetToDefault: Boolean(params.resetToDefault),
      },
    });
    this.saveToDisk();

    return {
      policy,
      auditLog,
    };
  }

  transferOwnership(params: {
    organizationId: string;
    actorUserId: string;
    actorEmail: string;
    targetUserId: string;
    previousOwnerNewRole: 'admin' | 'manager';
  }): {
    newOwner: TeamMemberView;
    previousOwner: TeamMemberView;
    auditLog: TeamAuditLogRecord;
  } {
    const res = organizationStore.transferOwnership({
      organizationId: params.organizationId,
      fromUserId: params.actorUserId,
      toUserId: params.targetUserId,
      previousOwnerNewRole: params.previousOwnerNewRole,
    });

    const targetIdent = this.resolveUserIdentity(params.targetUserId);
    const auditLog = this.appendAuditLog({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      actorRole: 'owner',
      eventType: 'ownership_transferred',
      targetUserId: params.targetUserId,
      targetEmail: targetIdent.email,
      summary: `Transferred workspace ownership to ${targetIdent.email || params.targetUserId} (previous owner set to ${params.previousOwnerNewRole}).`,
      details: {
        fromUserId: params.actorUserId,
        toUserId: params.targetUserId,
        previousOwnerNewRole: params.previousOwnerNewRole,
      },
    });
    this.saveToDisk();

    return {
      newOwner: this.buildTeamMemberView(
        params.organizationId,
        res.organization.ownerId,
        res.newOwnerMembership
      ),
      previousOwner: this.buildTeamMemberView(
        params.organizationId,
        res.organization.ownerId,
        res.previousOwnerMembership
      ),
      auditLog,
    };
  }

  countPendingInvitations(organizationId: string): number {
    assertValidTenantId(organizationId, 'organizationId');
    this.expireStaleInvitations(organizationId);
    let count = 0;
    for (const inv of this.invitations.values()) {
      if (inv.organizationId === organizationId && inv.status === 'pending') {
        count += 1;
      }
    }
    return count;
  }

  clearAllForTesting(): void {
    this.persistenceEnabled = false;
    this.invitations.clear();
    this.rolePolicies.clear();
    this.memberOverrides.clear();
    this.memberIdentities.clear();
    this.auditLogsByOrg.clear();
  }
}

export const teamStore = new TeamStore();
