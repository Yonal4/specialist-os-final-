import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  PageHeader,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import type {
  PermissionDefinition,
  PermissionKey,
  PrimaryOrganizationRole,
  RouteId,
  TeamInvitationStatus,
  TeamMemberDetailResponse,
  TeamMemberView,
  TeamOverviewResponse,
} from '../types';

type TeamTab = 'members' | 'invitations' | 'permissions' | 'audit';

interface TeamPageProps {
  onNavigate?: (route: RouteId) => void;
}

const OWNER_MANDATORY_PERMS = new Set<PermissionKey>([
  'workspace:view',
  'workspace:manage',
  'workspace:delete',
  'team:view',
  'team:invite',
  'team:manage_roles',
  'team:manage_permissions',
  'team:remove_member',
  'approvals:view',
  'approvals:review',
  'approvals:review_high_risk',
  'billing:view',
  'billing:manage',
  'audit:view',
]);

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function invitationTagStatus(status: TeamInvitationStatus): 'ok' | 'wa' | 'off' {
  if (status === 'accepted') return 'ok';
  if (status === 'pending') return 'wa';
  return 'off';
}

export function TeamPage({ onNavigate }: TeamPageProps) {
  const { user } = useAuth();
  const {
    activeBundle,
    activeOrganizationId,
    setCreateModalOpen,
    effectiveRole,
    isOwner,
    hasPermission,
    pendingInvitations,
    refreshPermissions,
    refreshMyInvitations,
    refreshWorkspaces,
    acceptInvitationById,
    acceptInviteCode,
  } = useWorkspace();

  const [tab, setTab] = useState<TeamTab>('members');
  const [overview, setOverview] = useState<TeamOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(
    null
  );
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  // Filters
  const [memberSearch, setMemberSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | PrimaryOrganizationRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>(
    'all'
  );
  const [invitationFilter, setInvitationFilter] = useState<
    'all' | TeamInvitationStatus
  >('all');

  // Invite modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteRole, setInviteRole] = useState<PrimaryOrganizationRole>('employee');
  const [inviteExpiryDays, setInviteExpiryDays] = useState<number>(7);
  const [inviteNote, setInviteNote] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [issuedInviteCode, setIssuedInviteCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Accept invite code modal
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [redeemCode, setRedeemCode] = useState('');
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);

  // Invitation row actions
  const [invitationActionId, setInvitationActionId] = useState<string | null>(null);
  const [lastResentCode, setLastResentCode] = useState<{
    id: string;
    email: string;
    code: string;
  } | null>(null);

  // Member profile modal state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [memberDetail, setMemberDetail] =
    useState<TeamMemberDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNotice, setDetailNotice] = useState<string | null>(null);
  const [memberRoleDraft, setMemberRoleDraft] =
    useState<PrimaryOrganizationRole>('employee');
  const [roleNoteDraft, setRoleNoteDraft] = useState('');
  const [grantedDraft, setGrantedDraft] = useState<PermissionKey[]>([]);
  const [revokedDraft, setRevokedDraft] = useState<PermissionKey[]>([]);
  const [overrideNoteDraft, setOverrideNoteDraft] = useState('');
  const [detailMutating, setDetailMutating] = useState(false);

  // Remove confirmation modal
  const [removeTarget, setRemoveTarget] = useState<TeamMemberView | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  // Ownership transfer modal
  const [transferTarget, setTransferTarget] = useState<TeamMemberView | null>(
    null
  );
  const [previousOwnerNextRole, setPreviousOwnerNextRole] = useState<
    'admin' | 'manager'
  >('admin');
  const [transferBusy, setTransferBusy] = useState(false);

  // Role Permission Matrix state
  const [matrixRole, setMatrixRole] = useState<PrimaryOrganizationRole>('manager');
  const [matrixPermsDraft, setMatrixPermsDraft] = useState<PermissionKey[]>([]);
  const [matrixDirty, setMatrixDirty] = useState(false);
  const [matrixSaving, setMatrixSaving] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!activeOrganizationId) {
      setOverview(null);
      setAccessDeniedMessage(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setPageError(null);
    setAccessDeniedMessage(null);
    try {
      const data = await apiClient.team.overview(activeOrganizationId);
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setOverview(null);
        setAccessDeniedMessage(
          err.message ||
            'You do not have permission to view this organization team directory.'
        );
      } else {
        setOverview(null);
        setPageError(
          err instanceof Error
            ? err.message
            : 'Unable to load team members and permissions.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [activeOrganizationId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Keep matrix draft synced with selected role policy from backend
  useEffect(() => {
    if (!overview) return;
    const policy = overview.rolePolicies.find((p) => p.role === matrixRole);
    const roleDef = overview.roles.find((r) => r.id === matrixRole);
    setMatrixPermsDraft(policy?.permissions || roleDef?.defaultPermissions || []);
    setMatrixDirty(false);
  }, [matrixRole, overview]);

  const activePermsSet = useMemo(() => {
    return new Set<string>(
      overview?.currentUser.effectivePermissions || []
    );
  }, [overview]);

  const canInvite = overview
    ? activePermsSet.has('team:invite')
    : hasPermission('team:invite');
  const canManageRoles = overview
    ? activePermsSet.has('team:manage_roles')
    : hasPermission('team:manage_roles');
  const canManagePermissions = overview
    ? activePermsSet.has('team:manage_permissions')
    : hasPermission('team:manage_permissions');
  const canRemoveMembers = overview
    ? activePermsSet.has('team:remove_member')
    : hasPermission('team:remove_member');
  const canViewAudit = overview
    ? activePermsSet.has('audit:view') ||
      activePermsSet.has('team:manage_permissions') ||
      activePermsSet.has('team:manage_roles')
    : hasPermission('audit:view');
  const callerIsOwner = overview ? overview.currentUser.isOwner : isOwner;

  const filteredMembers = useMemo(() => {
    if (!overview) return [];
    const q = memberSearch.trim().toLowerCase();
    return overview.members.filter((m) => {
      if (roleFilter !== 'all' && m.effectiveRole !== roleFilter) return false;
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.userId.toLowerCase().includes(q) ||
        m.roleLabel.toLowerCase().includes(q)
      );
    });
  }, [memberSearch, overview, roleFilter, statusFilter]);

  const filteredInvitations = useMemo(() => {
    if (!overview) return [];
    return overview.invitations.filter((inv) =>
      invitationFilter === 'all' ? true : inv.status === invitationFilter
    );
  }, [invitationFilter, overview]);

  const groupedCatalog = useMemo(() => {
    if (!overview) return [];
    const byCategory = new Map<string, PermissionDefinition[]>();
    for (const def of overview.permissionCatalog) {
      const existing = byCategory.get(def.category) || [];
      existing.push(def);
      byCategory.set(def.category, existing);
    }
    return overview.permissionCategories.map((cat) => ({
      category: cat,
      permissions: byCategory.get(cat.id) || [],
    }));
  }, [overview]);

  const permissionLabelMap = useMemo(() => {
    const map = new Map<PermissionKey, PermissionDefinition>();
    for (const def of overview?.permissionCatalog || []) {
      map.set(def.key, def);
    }
    return map;
  }, [overview]);

  const activeOwnerCount = useMemo(() => {
    if (!overview) return 1;
    return overview.members.filter(
      (m) => m.status === 'active' && (m.effectiveRole === 'owner' || m.isOwner)
    ).length;
  }, [overview]);

  const loadMemberDetail = useCallback(
    async (userId: string) => {
      if (!activeOrganizationId) return;
      setSelectedUserId(userId);
      setDetailLoading(true);
      setDetailError(null);
      setDetailNotice(null);
      try {
        const res = await apiClient.team.memberDetail(
          activeOrganizationId,
          userId
        );
        setMemberDetail(res);
        setMemberRoleDraft(res.member.effectiveRole);
        setGrantedDraft(res.member.grantedPermissions);
        setRevokedDraft(res.member.revokedPermissions);
        setRoleNoteDraft('');
        setOverrideNoteDraft('');
      } catch (err) {
        setMemberDetail(null);
        setDetailError(
          err instanceof Error
            ? err.message
            : 'Unable to load team member profile.'
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [activeOrganizationId]
  );

  const handleCopyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganizationId) return;
    if (!inviteEmail.trim()) {
      setInviteError('Please enter an email address.');
      return;
    }

    setInviteBusy(true);
    setInviteError(null);
    setIssuedInviteCode(null);
    try {
      const res = await apiClient.team.createInvitation({
        organizationId: activeOrganizationId,
        email: inviteEmail.trim(),
        displayName: inviteDisplayName.trim() || undefined,
        role: inviteRole,
        note: inviteNote.trim() || undefined,
        expiresInDays: inviteExpiryDays,
      });

      setIssuedInviteCode(res.invitation.inviteCode || null);
      setPageNotice(
        `Invitation sent to ${res.invitation.email} as ${res.invitation.role}.`
      );
      await loadOverview();
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'Unable to send invitation.'
      );
    } finally {
      setInviteBusy(false);
    }
  };

  const handleResendInvitation = async (invitationId: string) => {
    if (!activeOrganizationId) return;
    setInvitationActionId(invitationId);
    setPageError(null);
    setPageNotice(null);
    try {
      const res = await apiClient.team.resendInvitation(
        invitationId,
        activeOrganizationId
      );
      if (res.invitation.inviteCode) {
        setLastResentCode({
          id: res.invitation.id,
          email: res.invitation.email,
          code: res.invitation.inviteCode,
        });
      }
      setPageNotice(`Invitation resent to ${res.invitation.email}.`);
      await loadOverview();
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Failed to resend invitation.'
      );
    } finally {
      setInvitationActionId(null);
    }
  };

  const handleRevokeInvitation = async (invitationId: string, email: string) => {
    if (!activeOrganizationId) return;
    setInvitationActionId(invitationId);
    setPageError(null);
    setPageNotice(null);
    try {
      await apiClient.team.revokeInvitation(invitationId, activeOrganizationId);
      setPageNotice(`Invitation for ${email} has been revoked.`);
      await loadOverview();
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Failed to revoke invitation.'
      );
    } finally {
      setInvitationActionId(null);
    }
  };

  const handleAcceptIncomingInvitation = async (invitationId: string) => {
    setAcceptingInviteId(invitationId);
    setPageError(null);
    setPageNotice(null);
    try {
      const res = await acceptInvitationById(invitationId);
      setPageNotice(`Joined ${res.organizationName}. Workspace switched.`);
      await refreshMyInvitations();
      await loadOverview();
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Unable to accept invitation.'
      );
    } finally {
      setAcceptingInviteId(null);
    }
  };

  const handleAcceptInviteCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!redeemCode.trim()) {
      setRedeemError('Enter an invitation code to accept.');
      return;
    }
    setRedeemBusy(true);
    setRedeemError(null);
    try {
      const res = await acceptInviteCode(redeemCode.trim());
      setRedeemOpen(false);
      setRedeemCode('');
      setPageNotice(`Joined ${res.organizationName}. Workspace switched.`);
      await refreshMyInvitations();
      await loadOverview();
    } catch (err) {
      setRedeemError(
        err instanceof Error ? err.message : 'Invalid or expired invite code.'
      );
    } finally {
      setRedeemBusy(false);
    }
  };

  const handleAssignMemberRole = async () => {
    if (!activeOrganizationId || !memberDetail) return;
    setDetailMutating(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const res = await apiClient.team.assignRole(memberDetail.member.userId, {
        organizationId: activeOrganizationId,
        role: memberRoleDraft,
        note: roleNoteDraft.trim() || undefined,
      });
      setDetailNotice(
        `Updated ${res.member.displayName} role to ${res.member.roleLabel}.`
      );
      await Promise.all([
        loadMemberDetail(memberDetail.member.userId),
        loadOverview(),
        refreshWorkspaces(),
        refreshPermissions(activeOrganizationId),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to update member role.'
      );
    } finally {
      setDetailMutating(false);
    }
  };

  const handleToggleMemberStatus = async (member: TeamMemberView) => {
    if (!activeOrganizationId) return;
    const nextStatus = member.status === 'active' ? 'suspended' : 'active';
    setDetailMutating(true);
    setPageError(null);
    setDetailError(null);
    try {
      await apiClient.team.updateStatus(member.userId, {
        organizationId: activeOrganizationId,
        status: nextStatus,
      });
      setPageNotice(
        nextStatus === 'suspended'
          ? `${member.displayName} has been suspended.`
          : `${member.displayName} has been reactivated.`
      );
      await Promise.all([
        loadOverview(),
        selectedUserId === member.userId
          ? loadMemberDetail(member.userId)
          : Promise.resolve(),
      ]);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to update member status.';
      setPageError(msg);
      setDetailError(msg);
    } finally {
      setDetailMutating(false);
    }
  };

  const handleToggleOverridePermission = (key: PermissionKey) => {
    if (!memberDetail) return;
    const roleHas = memberDetail.member.rolePermissions.includes(key);
    const isCurrentlyEffective = roleHas
      ? !revokedDraft.includes(key)
      : grantedDraft.includes(key);

    if (isCurrentlyEffective) {
      // Turn OFF for this member
      setGrantedDraft((prev) => prev.filter((k) => k !== key));
      if (roleHas) {
        setRevokedDraft((prev) => (prev.includes(key) ? prev : [...prev, key]));
      }
    } else {
      // Turn ON for this member
      setRevokedDraft((prev) => prev.filter((k) => k !== key));
      if (!roleHas) {
        setGrantedDraft((prev) => (prev.includes(key) ? prev : [...prev, key]));
      }
    }
  };

  const handleSaveMemberOverrides = async () => {
    if (!activeOrganizationId || !memberDetail) return;
    setDetailMutating(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      await apiClient.team.updateMemberPermissions(memberDetail.member.userId, {
        organizationId: activeOrganizationId,
        grantedPermissions: grantedDraft,
        revokedPermissions: revokedDraft,
        note: overrideNoteDraft.trim() || undefined,
      });
      setDetailNotice('Saved per-member permission overrides.');
      await Promise.all([
        loadMemberDetail(memberDetail.member.userId),
        loadOverview(),
        refreshPermissions(activeOrganizationId),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error
          ? err.message
          : 'Unable to update member permission overrides.'
      );
    } finally {
      setDetailMutating(false);
    }
  };

  const handleClearMemberOverrides = async () => {
    if (!activeOrganizationId || !memberDetail) return;
    setDetailMutating(true);
    setDetailError(null);
    setDetailNotice(null);
    try {
      await apiClient.team.updateMemberPermissions(memberDetail.member.userId, {
        organizationId: activeOrganizationId,
        grantedPermissions: [],
        revokedPermissions: [],
        note: 'Reset per-member permission overrides to role defaults',
      });
      setDetailNotice('Cleared custom overrides; using role policy permissions.');
      await Promise.all([
        loadMemberDetail(memberDetail.member.userId),
        loadOverview(),
        refreshPermissions(activeOrganizationId),
      ]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Unable to clear overrides.'
      );
    } finally {
      setDetailMutating(false);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!activeOrganizationId || !removeTarget) return;
    setRemovingBusy(true);
    setPageError(null);
    setDetailError(null);
    try {
      await apiClient.team.removeMember(
        activeOrganizationId,
        removeTarget.userId
      );
      setPageNotice(`${removeTarget.displayName} removed from the workspace.`);
      if (selectedUserId === removeTarget.userId) {
        setSelectedUserId(null);
        setMemberDetail(null);
      }
      setRemoveTarget(null);
      await Promise.all([loadOverview(), refreshWorkspaces()]);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to remove team member.';
      setPageError(msg);
      setDetailError(msg);
      setRemoveTarget(null);
    } finally {
      setRemovingBusy(false);
    }
  };

  const handleConfirmTransferOwnership = async () => {
    if (!activeOrganizationId || !transferTarget) return;
    setTransferBusy(true);
    setPageError(null);
    setDetailError(null);
    try {
      await apiClient.team.transferOwnership({
        organizationId: activeOrganizationId,
        targetUserId: transferTarget.userId,
        previousOwnerNewRole: previousOwnerNextRole,
      });
      setPageNotice(
        `Primary ownership transferred to ${transferTarget.displayName}.`
      );
      setTransferTarget(null);
      await Promise.all([
        loadOverview(),
        refreshWorkspaces(),
        refreshPermissions(activeOrganizationId),
        selectedUserId ? loadMemberDetail(selectedUserId) : Promise.resolve(),
      ]);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to transfer ownership.';
      setPageError(msg);
      setDetailError(msg);
      setTransferTarget(null);
    } finally {
      setTransferBusy(false);
    }
  };

  const handleToggleMatrixPermission = (key: PermissionKey) => {
    if (!canManagePermissions) return;
    if (matrixRole === 'owner' && OWNER_MANDATORY_PERMS.has(key)) return;
    setMatrixPermsDraft((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
    setMatrixDirty(true);
  };

  const handleSaveMatrixPolicy = async (resetToDefault = false) => {
    if (!activeOrganizationId || !overview) return;
    setMatrixSaving(true);
    setPageError(null);
    setPageNotice(null);
    try {
      await apiClient.team.updateRolePolicy(matrixRole, {
        organizationId: activeOrganizationId,
        permissions: matrixPermsDraft,
        resetToDefault,
      });
      setPageNotice(
        resetToDefault
          ? `Reset ${matrixRole} role permissions to defaults.`
          : `Saved permission policy for ${matrixRole} role.`
      );
      await Promise.all([
        loadOverview(),
        refreshPermissions(activeOrganizationId),
      ]);
      setMatrixDirty(false);
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Unable to save role permission policy.'
      );
    } finally {
      setMatrixSaving(false);
    }
  };

  const incomingBanner =
    pendingInvitations.length > 0 ? (
      <GlassCard style={{ marginBottom: 16 }}>
        <div className="ch">
          <div>
            <h2 className="sos-h2">Pending Invitations For You</h2>
            <p className="sub" style={{ margin: '4px 0 0' }}>
              Workspaces awaiting your acceptance as {user?.email}.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setRedeemError(null);
              setRedeemOpen(true);
            }}
          >
            <KeyRound size={14} /> Enter Invite Code
          </Button>
        </div>
        <div className="stack" style={{ gap: 10 }}>
          {pendingInvitations.map((inv) => (
            <div key={inv.id} className="row">
              <div>
                <div style={{ fontWeight: 700, color: 'var(--t)' }}>
                  {inv.organizationName}
                </div>
                <small>
                  Role: {inv.role} · Invited by {inv.invitedByEmail || 'Admin'} ·
                  Expires {formatDate(inv.expiresAt)}
                </small>
              </div>
              <Button
                size="sm"
                loading={acceptingInviteId === inv.id}
                onClick={() => void handleAcceptIncomingInvitation(inv.id)}
              >
                <CheckCircle2 size={14} /> Accept Invitation
              </Button>
            </div>
          ))}
        </div>
      </GlassCard>
    ) : null;

  return (
    <div className="sos-wf-root">
      <PageHeader
        title="Team & Permissions"
        subtitle={
          activeBundle
            ? `Manage members, invitations, roles, and access control for ${activeBundle.organization.name}.`
            : 'Manage workspace membership, roles, and fine-grained permissions.'
        }
        actions={
          <div className="sos-wf-header-actions">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setRedeemError(null);
                setRedeemCode('');
                setRedeemOpen(true);
              }}
            >
              <KeyRound size={14} /> Accept Invite Code
            </Button>
            {activeOrganizationId && canInvite && !accessDeniedMessage && (
              <Button
                size="sm"
                onClick={() => {
                  setInviteEmail('');
                  setInviteDisplayName('');
                  setInviteRole('employee');
                  setInviteExpiryDays(7);
                  setInviteNote('');
                  setInviteError(null);
                  setIssuedInviteCode(null);
                  setInviteOpen(true);
                }}
              >
                <UserPlus size={14} /> Invite Member
              </Button>
            )}
          </div>
        }
      />

      {incomingBanner}

      {pageNotice && (
        <div
          className="glass"
          style={{
            padding: '10px 14px',
            borderRadius: 14,
            background: 'rgba(220, 252, 231, 0.72)',
            borderColor: 'rgba(22, 163, 74, 0.25)',
            color: '#15803d',
            fontSize: 13,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <span>{pageNotice}</span>
          <button
            type="button"
            onClick={() => setPageNotice(null)}
            style={{
              background: 'none',
              border: 0,
              color: 'inherit',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {pageError && (
        <div
          className="sos-int-warn-banner"
          style={{
            margin: 0,
            background: 'rgba(254, 226, 226, 0.72)',
            borderColor: 'rgba(220, 38, 38, 0.28)',
            color: '#b91c1c',
          }}
        >
          <ShieldAlert size={16} />
          <span style={{ flex: 1 }}>{pageError}</span>
          <Button size="sm" variant="outline" onClick={() => void loadOverview()}>
            Retry
          </Button>
        </div>
      )}

      {!activeOrganizationId ? (
        <EmptyState
          icon={<Building2 size={22} />}
          title="No Company Workspace Selected"
          description="Select or create a Company Workspace to invite members, assign roles, and configure permissions — or accept a pending invitation above."
          actionLabel="Create Company Workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      ) : loading ? (
        <div className="stack">
          <div className="sos-wf-kpi-grid">
            <SkeletonCard lines={2} />
            <SkeletonCard lines={2} />
            <SkeletonCard lines={2} />
            <SkeletonCard lines={2} />
          </div>
          <SkeletonCard lines={5} />
        </div>
      ) : accessDeniedMessage ? (
        <GlassCard>
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 16,
              padding: 8,
            }}
          >
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: 'rgba(220, 38, 38, 0.12)',
                color: '#b91c1c',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Lock size={20} />
            </div>
            <div style={{ flex: 1 }}>
              <h2 className="sos-h2">Access Denied — Team Administration</h2>
              <p className="sub" style={{ margin: '6px 0 14px' }}>
                {accessDeniedMessage} Your current workspace role is{' '}
                <strong style={{ textTransform: 'capitalize' }}>
                  {effectiveRole}
                </strong>
                . Contact a workspace Owner or Admin to request the{' '}
                <code>team:view</code> permission.
              </p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {user?.uid && (
                  <Button
                    size="sm"
                    onClick={() => void loadMemberDetail(user.uid)}
                  >
                    <UserCheck size={14} /> Inspect My Access Profile
                  </Button>
                )}
                {onNavigate && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onNavigate('company-workspace')}
                  >
                    Back to Company Workspace
                  </Button>
                )}
              </div>
            </div>
          </div>
        </GlassCard>
      ) : overview ? (
        <>
          {/* KPI Summary Strip */}
          <div className="sos-wf-kpi-grid">
            <GlassCard>
              <div className="sos-wf-kpi-label">Active Members</div>
              <div className="sos-wf-kpi-value sos-tabular">
                {overview.summary.activeMembers}
              </div>
              <div className="sos-wf-kpi-meta sos-tabular">
                {overview.summary.suspendedMembers > 0
                  ? `${overview.summary.suspendedMembers} suspended · `
                  : ''}
                {overview.summary.totalMembers} total seats
              </div>
            </GlassCard>

            <GlassCard>
              <div className="sos-wf-kpi-label">Pending Invitations</div>
              <div className="sos-wf-kpi-value sos-tabular">
                {overview.summary.pendingInvitations}
              </div>
              <div className="sos-wf-kpi-meta">Awaiting email acceptance</div>
            </GlassCard>

            <GlassCard>
              <div className="sos-wf-kpi-label">Authorized Owners</div>
              <div className="sos-wf-kpi-value sos-tabular">
                {overview.summary.ownerCount}
              </div>
              <div className="sos-wf-kpi-meta">
                Last owner removal is protected
              </div>
            </GlassCard>

            <GlassCard>
              <div className="sos-wf-kpi-label">Policy Customizations</div>
              <div className="sos-wf-kpi-value sos-tabular">
                {overview.summary.customPolicyCount +
                  overview.summary.customOverrideMemberCount}
              </div>
              <div className="sos-wf-kpi-meta sos-tabular">
                {overview.summary.customPolicyCount} role policies ·{' '}
                {overview.summary.customOverrideMemberCount} member overrides
              </div>
            </GlassCard>
          </div>

          {/* Navigation Segmented Tabs */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div className="sos-wf-seg" role="tablist" aria-label="Team sections">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'members'}
                className={`sos-wf-seg-btn ${tab === 'members' ? 'on' : ''}`}
                onClick={() => setTab('members')}
              >
                Members ({overview.members.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'invitations'}
                className={`sos-wf-seg-btn ${tab === 'invitations' ? 'on' : ''}`}
                onClick={() => setTab('invitations')}
              >
                Pending Invitations ({overview.summary.pendingInvitations})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'permissions'}
                className={`sos-wf-seg-btn ${tab === 'permissions' ? 'on' : ''}`}
                onClick={() => setTab('permissions')}
              >
                Role Permissions
              </button>
              {canViewAudit && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'audit'}
                  className={`sos-wf-seg-btn ${tab === 'audit' ? 'on' : ''}`}
                  onClick={() => setTab('audit')}
                >
                  Audit Log ({overview.auditLogs.length})
                </button>
              )}
            </div>

            <div
              style={{
                fontSize: 12.5,
                color: 'var(--t2)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <span>
                Your access:{' '}
                <strong style={{ color: 'var(--t)', textTransform: 'capitalize' }}>
                  {overview.currentUser.effectiveRole}
                </strong>{' '}
                <span className="sos-tabular">
                  ({overview.currentUser.effectivePermissions.length} permissions)
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void loadOverview()}
              >
                <RefreshCw size={13} /> Refresh
              </Button>
            </div>
          </div>

          {/* TAB 1: MEMBERS DIRECTORY */}
          {tab === 'members' && (
            <GlassCard>
              <div className="sos-wf-toolbar">
                <div style={{ flex: '1 1 260px', maxWidth: 420 }}>
                  <Input
                    aria-label="Search team members"
                    placeholder="Search members by name, email, role, or ID..."
                    leftIcon={<Search size={15} />}
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <select
                    aria-label="Filter by role"
                    className="sos-select"
                    style={{ width: 'auto', minWidth: 150 }}
                    value={roleFilter}
                    onChange={(e) =>
                      setRoleFilter(
                        e.target.value as 'all' | PrimaryOrganizationRole
                      )
                    }
                  >
                    <option value="all">All roles</option>
                    {overview.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter by member status"
                    className="sos-select"
                    style={{ width: 'auto', minWidth: 140 }}
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(
                        e.target.value as 'all' | 'active' | 'suspended'
                      )
                    }
                  >
                    <option value="all">All statuses</option>
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              </div>

              {filteredMembers.length === 0 ? (
                <EmptyState
                  icon={<Users size={22} />}
                  title="No matching team members"
                  description="Clear the search or role filter, or invite a new teammate to join this workspace."
                  actionLabel={
                    memberSearch || roleFilter !== 'all' || statusFilter !== 'all'
                      ? 'Reset Filters'
                      : canInvite
                        ? 'Invite Member'
                        : undefined
                  }
                  onAction={
                    memberSearch || roleFilter !== 'all' || statusFilter !== 'all'
                      ? () => {
                          setMemberSearch('');
                          setRoleFilter('all');
                          setStatusFilter('all');
                        }
                      : canInvite
                        ? () => setInviteOpen(true)
                        : undefined
                  }
                />
              ) : (
                <div>
                  {filteredMembers.map((member) => {
                    const isSelf = member.userId === user?.uid;
                    const isMemberOwner =
                      member.isOwner || member.effectiveRole === 'owner';
                    const isLastOwner =
                      isMemberOwner &&
                      member.status === 'active' &&
                      activeOwnerCount <= 1;

                    return (
                      <div key={member.userId} className="row">
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              flexWrap: 'wrap',
                            }}
                          >
                            <span style={{ fontWeight: 700, color: 'var(--t)' }}>
                              {member.displayName}
                              {isSelf ? ' (You)' : ''}
                            </span>
                            <StatusTag
                              status={
                                member.status === 'active' ? 'ok' : 'wa'
                              }
                              label={member.roleLabel}
                            />
                            {member.status === 'suspended' && (
                              <StatusTag status="off" label="Suspended" />
                            )}
                          </div>
                          <small className="sos-tabular">
                            {member.email || member.userId} ·{' '}
                            {member.effectivePermissions.length} effective permissions
                            {member.hasCustomOverrides
                              ? ` · +${member.grantedPermissions.length}/-${member.revokedPermissions.length} custom overrides`
                              : ''}{' '}
                            · Joined {formatDate(member.createdAt)}
                          </small>
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                            flexShrink: 0,
                          }}
                        >
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void loadMemberDetail(member.userId)}
                          >
                            <Shield size={13} /> Profile
                          </Button>

                          {canManageRoles && !isLastOwner && !isSelf && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={
                                detailMutating ||
                                (isMemberOwner && !callerIsOwner)
                              }
                              onClick={() => void handleToggleMemberStatus(member)}
                            >
                              {member.status === 'active'
                                ? 'Suspend'
                                : 'Reactivate'}
                            </Button>
                          )}

                          {canRemoveMembers && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={
                                isLastOwner ||
                                (isMemberOwner && !callerIsOwner)
                              }
                              title={
                                isLastOwner
                                  ? 'Cannot remove the last authorized Owner'
                                  : isMemberOwner && !callerIsOwner
                                    ? 'Only an Owner can remove another Owner'
                                    : 'Remove member'
                              }
                              onClick={() => setRemoveTarget(member)}
                            >
                              <UserMinus size={13} /> Remove
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          )}

          {/* TAB 2: INVITATIONS */}
          {tab === 'invitations' && (
            <GlassCard>
              <div className="sos-wf-toolbar">
                <div>
                  <h2 className="sos-h2">Workspace Invitations</h2>
                  <p className="sub" style={{ margin: '4px 0 0' }}>
                    Track pending invitations, resend invite codes, or revoke
                    access before acceptance.
                  </p>
                </div>

                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <select
                    aria-label="Filter invitations by status"
                    className="sos-select"
                    style={{ width: 'auto', minWidth: 150 }}
                    value={invitationFilter}
                    onChange={(e) =>
                      setInvitationFilter(
                        e.target.value as 'all' | TeamInvitationStatus
                      )
                    }
                  >
                    <option value="all">All statuses</option>
                    <option value="pending">Pending</option>
                    <option value="accepted">Accepted</option>
                    <option value="revoked">Revoked</option>
                    <option value="expired">Expired</option>
                  </select>

                  {canInvite && (
                    <Button size="sm" onClick={() => setInviteOpen(true)}>
                      <UserPlus size={14} /> Invite Member
                    </Button>
                  )}
                </div>
              </div>

              {lastResentCode && (
                <div
                  className="sos-appr-surface"
                  style={{
                    marginBottom: 14,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontSize: 13 }}>
                    New invite code for <strong>{lastResentCode.email}</strong>:{' '}
                    <code>{lastResentCode.code}</code>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopyText(lastResentCode.code)}
                  >
                    <Copy size={13} /> {copiedCode ? 'Copied' : 'Copy Code'}
                  </Button>
                </div>
              )}

              {filteredInvitations.length === 0 ? (
                <EmptyState
                  icon={<Mail size={22} />}
                  title="No invitations found"
                  description={
                    canInvite
                      ? 'Invite colleagues by verified email address and assign an initial workspace role.'
                      : 'No workspace invitations match the current status filter.'
                  }
                  actionLabel={canInvite ? 'Invite Member' : undefined}
                  onAction={canInvite ? () => setInviteOpen(true) : undefined}
                />
              ) : (
                <div>
                  {filteredInvitations.map((inv) => (
                    <div key={inv.id} className="row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ fontWeight: 700, color: 'var(--t)' }}>
                            {inv.displayName
                              ? `${inv.displayName} (${inv.email})`
                              : inv.email}
                          </span>
                          <StatusTag
                            status={invitationTagStatus(inv.status)}
                            label={inv.status}
                          />
                        </div>
                        <small className="sos-tabular">
                          Role: {inv.role} · Invited by {inv.invitedByEmail} ·{' '}
                          Expires {formatDateTime(inv.expiresAt)}
                          {inv.note ? ` · "${inv.note}"` : ''}
                        </small>
                      </div>

                      {canInvite && inv.status === 'pending' && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexShrink: 0,
                          }}
                        >
                          <Button
                            size="sm"
                            variant="outline"
                            loading={invitationActionId === inv.id}
                            onClick={() => void handleResendInvitation(inv.id)}
                          >
                            Resend
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            loading={invitationActionId === inv.id}
                            onClick={() =>
                              void handleRevokeInvitation(inv.id, inv.email)
                            }
                          >
                            Revoke
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}

          {/* TAB 3: DYNAMIC ROLE PERMISSION MATRIX */}
          {tab === 'permissions' && (
            <div className="stack">
              <GlassCard>
                <div className="sos-wf-toolbar">
                  <div>
                    <h2 className="sos-h2">Dynamic Role Permission Policies</h2>
                    <p className="sub" style={{ margin: '4px 0 0' }}>
                      Permission categories and toggles are loaded directly from
                      the backend authorization catalog.
                    </p>
                  </div>

                  {canManagePermissions && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={matrixSaving}
                        onClick={() => void handleSaveMatrixPolicy(true)}
                      >
                        <RotateCcw size={13} /> Reset to Default
                      </Button>
                      <Button
                        size="sm"
                        loading={matrixSaving}
                        disabled={!matrixDirty}
                        onClick={() => void handleSaveMatrixPolicy(false)}
                      >
                        Save Role Policy
                      </Button>
                    </div>
                  )}
                </div>

                {!canManagePermissions && (
                  <div
                    className="sos-int-warn-banner"
                    style={{ marginBottom: 14 }}
                  >
                    <Lock size={15} />
                    <span>
                      Read-only view. Editing role policies requires the{' '}
                      <code>team:manage_permissions</code> permission.
                    </span>
                  </div>
                )}

                {/* Role selector segmented tabs */}
                <div
                  className="sos-wf-seg"
                  style={{ flexWrap: 'wrap', marginBottom: 14 }}
                  role="tablist"
                  aria-label="Organization roles"
                >
                  {overview.roles.map((r) => {
                    const policy = overview.rolePolicies.find(
                      (p) => p.role === r.id
                    );
                    return (
                      <button
                        key={r.id}
                        type="button"
                        role="tab"
                        aria-selected={matrixRole === r.id}
                        className={`sos-wf-seg-btn ${
                          matrixRole === r.id ? 'on' : ''
                        }`}
                        onClick={() => setMatrixRole(r.id)}
                      >
                        {r.label}
                        {policy?.isCustomized ? ' *' : ''}
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const selectedDef = overview.roles.find(
                    (r) => r.id === matrixRole
                  );
                  const selectedPolicy = overview.rolePolicies.find(
                    (p) => p.role === matrixRole
                  );
                  if (!selectedDef) return null;
                  return (
                    <div
                      className="sos-appr-surface"
                      style={{
                        marginBottom: 16,
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>
                          {selectedDef.label} Role
                          {matrixRole === 'owner'
                            ? ' (Security-Protected Governance Permissions)'
                            : ''}
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--t2)' }}>
                          {selectedDef.description}
                        </div>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--t2)' }}>
                        <span className="sos-tabular">
                          {matrixPermsDraft.length} /{' '}
                          {overview.permissionCatalog.length} permissions enabled
                        </span>
                        {selectedPolicy?.isCustomized ? ' · Customized policy' : ' · Default policy'}
                      </div>
                    </div>
                  );
                })()}

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
                    gap: 14,
                  }}
                >
                  {groupedCatalog.map(({ category, permissions }) => (
                    <div key={category.id} className="sos-appr-compare-col">
                      <div className="sos-appr-col-head">
                        <div>{category.label}</div>
                        <div
                          style={{
                            fontWeight: 500,
                            fontSize: 11.5,
                            color: 'var(--t2)',
                            marginTop: 2,
                          }}
                        >
                          {category.description}
                        </div>
                      </div>

                      <div className="stack" style={{ gap: 8 }}>
                        {permissions.map((perm) => {
                          const checked = matrixPermsDraft.includes(perm.key);
                          const isOwnerLocked =
                            matrixRole === 'owner' &&
                            OWNER_MANDATORY_PERMS.has(perm.key);
                          const disabled =
                            !canManagePermissions || isOwnerLocked || matrixSaving;

                          return (
                            <label
                              key={perm.key}
                              style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: 10,
                                cursor: disabled ? 'default' : 'pointer',
                                opacity: disabled && !checked ? 0.65 : 1,
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={disabled}
                                onChange={() =>
                                  handleToggleMatrixPermission(perm.key)
                                }
                                style={{ marginTop: 3 }}
                              />
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div
                                  style={{
                                    fontSize: 13,
                                    fontWeight: 600,
                                    color: 'var(--t)',
                                  }}
                                >
                                  {perm.label}{' '}
                                  {isOwnerLocked && (
                                    <span
                                      style={{
                                        fontSize: 11,
                                        color: 'var(--t2)',
                                        fontWeight: 500,
                                      }}
                                    >
                                      (Locked for Owner)
                                    </span>
                                  )}
                                  {perm.sensitive && !isOwnerLocked && (
                                    <span
                                      style={{
                                        fontSize: 11,
                                        color: '#b45309',
                                        fontWeight: 600,
                                      }}
                                    >
                                      · Sensitive
                                    </span>
                                  )}
                                </div>
                                <div
                                  style={{
                                    fontSize: 11.5,
                                    color: 'var(--t2)',
                                    lineHeight: 1.4,
                                  }}
                                >
                                  {perm.description}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </GlassCard>
            </div>
          )}

          {/* TAB 4: PERMISSION & GOVERNANCE AUDIT LOG */}
          {tab === 'audit' && canViewAudit && (
            <GlassCard>
              <div className="ch">
                <div>
                  <h2 className="sos-h2">Team &amp; Permission Audit Log</h2>
                  <p className="sub" style={{ margin: '4px 0 0' }}>
                    Immutable record of invitations, role assignments, overrides,
                    suspensions, and ownership transfers.
                  </p>
                </div>
              </div>

              {overview.auditLogs.length === 0 ? (
                <EmptyState
                  icon={<Shield size={22} />}
                  title="No team audit events yet"
                  description="Permission changes, invitations, and role updates will appear here automatically."
                />
              ) : (
                <div>
                  {overview.auditLogs.map((log) => (
                    <div key={log.id} className="row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600, color: 'var(--t)' }}>
                          {log.summary}
                        </div>
                        <small className="sos-tabular">
                          Event: {log.eventType.replace(/_/g, ' ')} · By{' '}
                          {log.actorEmail} ({log.actorRole})
                          {log.targetEmail ? ` · Target: ${log.targetEmail}` : ''}
                        </small>
                      </div>
                      <small
                        className="sos-tabular"
                        style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                      >
                        {formatDateTime(log.createdAt)}
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </>
      ) : null}

      {/* INVITE MEMBER MODAL */}
      <Modal
        isOpen={inviteOpen}
        onClose={() => {
          if (!inviteBusy) setInviteOpen(false);
        }}
        title="Invite Team Member"
        subtitle="Only the invited user's verified email address can accept this workspace invitation."
        maxWidth={500}
      >
        <form onSubmit={handleSendInvite} className="stack" style={{ gap: 14 }}>
          {inviteError && (
            <div className="sos-field-error">{inviteError}</div>
          )}

          {issuedInviteCode && (
            <div className="sos-appr-surface">
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
                Invitation Created — Share Invite Code
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <code style={{ fontSize: 13 }}>{issuedInviteCode}</code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleCopyText(issuedInviteCode)}
                >
                  {copiedCode ? <Check size={13} /> : <Copy size={13} />}{' '}
                  {copiedCode ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
          )}

          <Input
            label="Work email address"
            type="email"
            placeholder="teammate@company.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            leftIcon={<Mail size={15} />}
            disabled={inviteBusy}
            required
          />

          <Input
            label="Display name (optional)"
            placeholder="Alex Rivera"
            value={inviteDisplayName}
            onChange={(e) => setInviteDisplayName(e.target.value)}
            disabled={inviteBusy}
          />

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 140px',
              gap: 12,
            }}
          >
            <label className="sos-field-label">
              Initial role
              <select
                className="sos-select"
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(e.target.value as PrimaryOrganizationRole)
                }
                disabled={inviteBusy}
              >
                {(overview?.roles || []).map((roleDef) => (
                  <option
                    key={roleDef.id}
                    value={roleDef.id}
                    disabled={roleDef.id === 'owner' && !callerIsOwner}
                  >
                    {roleDef.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="sos-field-label">
              Expires in (days)
              <select
                className="sos-select"
                value={inviteExpiryDays}
                onChange={(e) => setInviteExpiryDays(Number(e.target.value))}
                disabled={inviteBusy}
              >
                <option value={3}>3 days</option>
                <option value={7}>7 days</option>
                <option value={14}>14 days</option>
                <option value={30}>30 days</option>
              </select>
            </label>
          </div>

          <label className="sos-field-label">
            Invitation note (optional)
            <textarea
              className="sos-textarea"
              rows={2}
              placeholder="Role context or onboarding instructions..."
              value={inviteNote}
              onChange={(e) => setInviteNote(e.target.value)}
              disabled={inviteBusy}
            />
          </label>

          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 10,
              paddingTop: 10,
              borderTop: '1px solid rgba(119, 122, 150, 0.14)',
            }}
          >
            <Button
              variant="outline"
              onClick={() => setInviteOpen(false)}
              disabled={inviteBusy}
            >
              Close
            </Button>
            <Button type="submit" loading={inviteBusy}>
              <UserPlus size={14} /> Send Invitation
            </Button>
          </div>
        </form>
      </Modal>

      {/* ACCEPT INVITE CODE MODAL */}
      <Modal
        isOpen={redeemOpen}
        onClose={() => {
          if (!redeemBusy) setRedeemOpen(false);
        }}
        title="Accept Workspace Invitation Code"
        subtitle={`Signed in as ${user?.email || 'verified user'}. The invitation must match your verified email.`}
        maxWidth={440}
      >
        <form
          onSubmit={handleAcceptInviteCodeSubmit}
          className="stack"
          style={{ gap: 14 }}
        >
          {redeemError && <div className="sos-field-error">{redeemError}</div>}

          <Input
            label="Invitation code"
            placeholder="inv_..."
            value={redeemCode}
            onChange={(e) => setRedeemCode(e.target.value)}
            leftIcon={<KeyRound size={15} />}
            disabled={redeemBusy}
            required
          />

          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 10,
              paddingTop: 10,
              borderTop: '1px solid rgba(119, 122, 150, 0.14)',
            }}
          >
            <Button
              variant="outline"
              onClick={() => setRedeemOpen(false)}
              disabled={redeemBusy}
            >
              Cancel
            </Button>
            <Button type="submit" loading={redeemBusy}>
              Join Organization
            </Button>
          </div>
        </form>
      </Modal>

      {/* MEMBER PROFILE & PERMISSION OVERRIDES MODAL */}
      <Modal
        isOpen={Boolean(selectedUserId)}
        onClose={() => {
          if (!detailMutating) {
            setSelectedUserId(null);
            setMemberDetail(null);
          }
        }}
        title={
          memberDetail
            ? `${memberDetail.member.displayName} — Member Profile`
            : 'Member Profile'
        }
        subtitle={
          memberDetail
            ? `${memberDetail.member.email || memberDetail.member.userId} · ${memberDetail.member.roleLabel}`
            : undefined
        }
        maxWidth={820}
      >
        {detailLoading ? (
          <SkeletonCard lines={6} />
        ) : detailError && !memberDetail ? (
          <div className="sos-field-error">{detailError}</div>
        ) : memberDetail ? (
          <div className="stack" style={{ gap: 16 }}>
            {detailNotice && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 12,
                  background: 'rgba(220, 252, 231, 0.72)',
                  color: '#15803d',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                {detailNotice}
              </div>
            )}

            {detailError && <div className="sos-field-error">{detailError}</div>}

            {/* Summary metadata strip */}
            <div className="sos-appr-surface">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>
                    {memberDetail.member.displayName}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--t2)' }}>
                    {memberDetail.member.email || 'Email recorded on next sign-in'} ·
                    User ID: <code>{memberDetail.member.userId}</code> · Joined{' '}
                    {formatDate(memberDetail.member.createdAt)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <StatusTag
                    status={
                      memberDetail.member.status === 'active' ? 'ok' : 'wa'
                    }
                    label={memberDetail.member.roleLabel}
                  />
                  {memberDetail.member.status === 'suspended' && (
                    <StatusTag status="off" label="Suspended" />
                  )}
                </div>
              </div>
            </div>

            {/* Role assignment + Ownership transfer */}
            {canManageRoles && overview && (
              <div className="sos-appr-compare-col">
                <div className="sos-appr-col-head">Role &amp; Account Governance</div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '200px 1fr auto',
                    gap: 10,
                    alignItems: 'end',
                  }}
                >
                  <label className="sos-field-label">
                    Assigned role
                    <select
                      className="sos-select"
                      value={memberRoleDraft}
                      disabled={
                        detailMutating ||
                        (memberDetail.member.isOwner && !callerIsOwner) ||
                        (memberDetail.member.isOwner &&
                          memberDetail.member.status === 'active' &&
                          activeOwnerCount <= 1)
                      }
                      onChange={(e) =>
                        setMemberRoleDraft(
                          e.target.value as PrimaryOrganizationRole
                        )
                      }
                    >
                      {overview.roles.map((r) => (
                        <option
                          key={r.id}
                          value={r.id}
                          disabled={r.id === 'owner' && !callerIsOwner}
                        >
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <Input
                    label="Change reason (audit log note)"
                    placeholder="Reason for role update..."
                    value={roleNoteDraft}
                    onChange={(e) => setRoleNoteDraft(e.target.value)}
                    disabled={detailMutating}
                  />

                  <Button
                    size="sm"
                    loading={detailMutating}
                    disabled={
                      memberRoleDraft === memberDetail.member.effectiveRole ||
                      (memberDetail.member.isOwner &&
                        activeOwnerCount <= 1 &&
                        memberRoleDraft !== 'owner')
                    }
                    onClick={() => void handleAssignMemberRole()}
                  >
                    Update Role
                  </Button>
                </div>

                {memberDetail.member.isOwner && activeOwnerCount <= 1 && (
                  <div
                    style={{
                      marginTop: 8,
                      fontSize: 12,
                      color: 'var(--t2)',
                    }}
                  >
                    This member is the last authorized Owner and cannot be demoted
                    or suspended until ownership is transferred or another Owner
                    is assigned.
                  </div>
                )}

                {callerIsOwner &&
                  memberDetail.member.userId !== user?.uid &&
                  memberDetail.member.status === 'active' && (
                    <div
                      style={{
                        marginTop: 12,
                        paddingTop: 10,
                        borderTop: '1px solid rgba(119, 122, 150, 0.14)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      <span style={{ fontSize: 12.5, color: 'var(--t2)' }}>
                        Need to promote {memberDetail.member.displayName} as the
                        primary workspace Owner?
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setTransferTarget(memberDetail.member)}
                      >
                        Transfer Ownership
                      </Button>
                    </div>
                  )}
              </div>
            )}

            {/* Effective permissions + Per-member overrides */}
            <div className="sos-appr-compare-col">
              <div
                className="sos-appr-col-head"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span>
                  Effective Permissions (
                  {memberDetail.member.effectivePermissions.length})
                </span>
                {canManagePermissions && overview && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={detailMutating}
                      onClick={() => void handleClearMemberOverrides()}
                    >
                      Clear Overrides
                    </Button>
                    <Button
                      size="sm"
                      loading={detailMutating}
                      onClick={() => void handleSaveMemberOverrides()}
                    >
                      Save Overrides
                    </Button>
                  </div>
                )}
              </div>

              {canManagePermissions && overview ? (
                <div className="stack" style={{ gap: 12 }}>
                  <Input
                    label="Override audit note (optional)"
                    placeholder="Reason for granting or revoking individual permissions..."
                    value={overrideNoteDraft}
                    onChange={(e) => setOverrideNoteDraft(e.target.value)}
                    disabled={detailMutating}
                  />
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns:
                        'repeat(auto-fit, minmax(240px, 1fr))',
                      gap: 12,
                    }}
                  >
                    {groupedCatalog.map(({ category, permissions }) => (
                      <div key={category.id} className="sos-appr-surface">
                        <div
                          style={{
                            fontWeight: 700,
                            fontSize: 12.5,
                            marginBottom: 8,
                          }}
                        >
                          {category.label}
                        </div>
                        <div className="stack" style={{ gap: 6 }}>
                          {permissions.map((perm) => {
                            const roleDefault =
                              memberDetail.member.rolePermissions.includes(
                                perm.key
                              );
                            const effectiveNow = roleDefault
                              ? !revokedDraft.includes(perm.key)
                              : grantedDraft.includes(perm.key);
                            const isGranted = grantedDraft.includes(perm.key);
                            const isRevoked = revokedDraft.includes(perm.key);
                            const ownerLocked =
                              memberDetail.member.isOwner &&
                              OWNER_MANDATORY_PERMS.has(perm.key);

                            return (
                              <label
                                key={perm.key}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 8,
                                  fontSize: 12.5,
                                  cursor: ownerLocked ? 'default' : 'pointer',
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={effectiveNow}
                                  disabled={ownerLocked || detailMutating}
                                  onChange={() =>
                                    handleToggleOverridePermission(perm.key)
                                  }
                                />
                                <span>
                                  {perm.label}
                                  {isGranted && (
                                    <span style={{ color: '#15803d' }}>
                                      {' '}
                                      (+Granted)
                                    </span>
                                  )}
                                  {isRevoked && (
                                    <span style={{ color: '#b91c1c' }}>
                                      {' '}
                                      (-Revoked)
                                    </span>
                                  )}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 8,
                  }}
                >
                  {memberDetail.member.effectivePermissions.map((key) => {
                    const def = permissionLabelMap.get(key);
                    return (
                      <div
                        key={key}
                        style={{ fontSize: 12.5, color: 'var(--t)' }}
                      >
                        • {def?.label || key}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Linked Approvals & Workflow Runs */}
            <div className="sos-appr-compare-grid">
              <div className="sos-appr-compare-col">
                <div
                  className="sos-appr-col-head"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span>Recent Approvals</span>
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUserId(null);
                        onNavigate('approvals');
                      }}
                      style={{
                        background: 'none',
                        border: 0,
                        color: 'var(--p)',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Open Approvals ›
                    </button>
                  )}
                </div>
                {memberDetail.recentApprovals.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--t2)' }}>
                    No linked approval items recorded for this member.
                  </div>
                ) : (
                  memberDetail.recentApprovals.map((appr) => (
                    <div key={appr.id} className="row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{appr.title}</div>
                        <small>
                          {appr.relation} · {appr.riskLevel} risk · {appr.status}
                        </small>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="sos-appr-compare-col">
                <div
                  className="sos-appr-col-head"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span>Recent Workflow Runs</span>
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUserId(null);
                        onNavigate('workflows');
                      }}
                      style={{
                        background: 'none',
                        border: 0,
                        color: 'var(--p)',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Open Workflows ›
                    </button>
                  )}
                </div>
                {memberDetail.recentWorkflowRuns.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--t2)' }}>
                    No workflow runs triggered by this member yet.
                  </div>
                ) : (
                  memberDetail.recentWorkflowRuns.map((run) => (
                    <div key={run.id} className="row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>
                          {run.workflowName}
                        </div>
                        <small className="sos-tabular">
                          {run.status} · {formatDateTime(run.createdAt)}
                        </small>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {memberDetail.auditLogs.length > 0 && (
              <div className="sos-appr-compare-col">
                <div className="sos-appr-col-head">Member Governance History</div>
                {memberDetail.auditLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="row">
                    <div>
                      <div style={{ fontWeight: 600 }}>{log.summary}</div>
                      <small className="sos-tabular">
                        By {log.actorEmail} · {formatDateTime(log.createdAt)}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* REMOVE MEMBER CONFIRMATION MODAL */}
      <Modal
        isOpen={Boolean(removeTarget)}
        onClose={() => {
          if (!removingBusy) setRemoveTarget(null);
        }}
        title="Remove Team Member"
        subtitle={
          removeTarget
            ? `Revoke workspace access for ${removeTarget.displayName} (${removeTarget.email || removeTarget.userId}).`
            : undefined
        }
        maxWidth={460}
      >
        {removeTarget && (
          <div className="stack" style={{ gap: 14 }}>
            <p className="sub" style={{ margin: 0 }}>
              Removing <strong>{removeTarget.displayName}</strong> immediately
              revokes their access and custom permissions in this organization.
              Authorized workspace owners protect against removing the final
              owner.
            </p>
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                paddingTop: 10,
                borderTop: '1px solid rgba(119, 122, 150, 0.14)',
              }}
            >
              <Button
                variant="outline"
                onClick={() => setRemoveTarget(null)}
                disabled={removingBusy}
              >
                Cancel
              </Button>
              <Button
                loading={removingBusy}
                style={{
                  background: 'linear-gradient(135deg, #dc2626, #b91c1c)',
                  boxShadow: '0 8px 18px rgba(220, 38, 38, 0.25)',
                }}
                onClick={() => void handleConfirmRemoveMember()}
              >
                Remove Member
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* OWNERSHIP TRANSFER MODAL */}
      <Modal
        isOpen={Boolean(transferTarget)}
        onClose={() => {
          if (!transferBusy) setTransferTarget(null);
        }}
        title="Transfer Workspace Ownership"
        subtitle={
          transferTarget
            ? `Assign primary ownership of this workspace to ${transferTarget.displayName}.`
            : undefined
        }
        maxWidth={480}
      >
        {transferTarget && (
          <div className="stack" style={{ gap: 14 }}>
            <p className="sub" style={{ margin: 0 }}>
              <strong>{transferTarget.displayName}</strong> will receive full{' '}
              <code>Owner</code> authority (including workspace deletion and
              ownership management). Choose what role you retain after transfer:
            </p>

            <label className="sos-field-label">
              Your new role after transfer
              <select
                className="sos-select"
                value={previousOwnerNextRole}
                onChange={(e) =>
                  setPreviousOwnerNextRole(e.target.value as 'admin' | 'manager')
                }
                disabled={transferBusy}
              >
                <option value="admin">Admin</option>
                <option value="manager">Manager</option>
              </select>
            </label>

            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                paddingTop: 10,
                borderTop: '1px solid rgba(119, 122, 150, 0.14)',
              }}
            >
              <Button
                variant="outline"
                onClick={() => setTransferTarget(null)}
                disabled={transferBusy}
              >
                Cancel
              </Button>
              <Button
                loading={transferBusy}
                onClick={() => void handleConfirmTransferOwnership()}
              >
                Confirm Transfer
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
