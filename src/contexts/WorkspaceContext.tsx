import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ApiClientError, apiClient } from '../lib/api';
import {
  auth,
  createOrganizationInFirestore,
  deleteOrganizationInFirestore,
  listOrganizationsFromFirestore,
  updateDefaultOrganizationInFirestore,
  updateOrganizationInFirestore,
} from '../lib/firebase';
import type {
  CreateOrganizationPayload,
  EffectiveMemberPermissions,
  OrganizationBundle,
  OrganizationMembership,
  OrganizationRole,
  PermissionKey,
  PrimaryOrganizationRole,
  TeamInvitationPublicView,
  UpdateOrganizationPayload,
  UpdateOrganizationProfilePayload,
} from '../types';
import { useAuth } from './AuthContext';

function normalizeClientRole(
  role?: OrganizationRole | null,
  ownerMatch?: boolean
): PrimaryOrganizationRole {
  if (ownerMatch || role === 'owner') return 'owner';
  if (role === 'admin') return 'admin';
  if (role === 'manager' || role === 'specialist') return 'manager';
  if (role === 'reviewer') return 'reviewer';
  return 'employee';
}

interface WorkspaceContextValue {
  organizations: OrganizationBundle[];
  activeOrganizationId: string | null;
  activeBundle: OrganizationBundle | null;
  memberships: OrganizationMembership[];
  currentPermissions: EffectiveMemberPermissions | null;
  effectiveRole: PrimaryOrganizationRole;
  isOwner: boolean;
  hasPermission: (key: PermissionKey | string) => boolean;
  pendingInvitations: TeamInvitationPublicView[];
  loading: boolean;
  mutating: boolean;
  error: string | null;
  createModalOpen: boolean;
  setCreateModalOpen: (open: boolean) => void;
  clearError: () => void;
  refreshWorkspaces: () => Promise<void>;
  refreshPermissions: (organizationId?: string | null) => Promise<void>;
  refreshMyInvitations: () => Promise<void>;
  acceptInvitationById: (
    invitationId: string,
    inviteToken?: string
  ) => Promise<{ organizationId: string; organizationName: string }>;
  acceptInviteCode: (
    inviteToken: string
  ) => Promise<{ organizationId: string; organizationName: string }>;
  createOrganization: (
    payload: CreateOrganizationPayload
  ) => Promise<OrganizationBundle>;
  switchOrganization: (organizationId: string) => Promise<void>;
  updateOrganizationSettings: (
    organizationId: string,
    payload: UpdateOrganizationPayload
  ) => Promise<OrganizationBundle>;
  updateOrganizationProfile: (
    organizationId: string,
    payload: UpdateOrganizationProfilePayload
  ) => Promise<OrganizationBundle>;
  deleteOrganization: (
    organizationId: string,
    confirmation: { confirmText: string; acknowledgeMemberRemoval?: boolean }
  ) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user, authStatus } = useAuth();
  const [organizations, setOrganizations] = useState<OrganizationBundle[]>([]);
  const [activeOrganizationId, setActiveOrganizationId] = useState<string | null>(
    null
  );
  const [memberships, setMemberships] = useState<OrganizationMembership[]>([]);
  const [currentPermissions, setCurrentPermissions] =
    useState<EffectiveMemberPermissions | null>(null);
  const [pendingInvitations, setPendingInvitations] = useState<
    TeamInvitationPublicView[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const clearError = useCallback(() => setError(null), []);

  const refreshPermissions = useCallback(
    async (orgIdOverride?: string | null) => {
      const targetOrgId =
        orgIdOverride !== undefined ? orgIdOverride : activeOrganizationId;
      if (!targetOrgId || authStatus !== 'authenticated') {
        setCurrentPermissions(null);
        return;
      }
      try {
        const resolved = await apiClient.team.myPermissions(targetOrgId);
        setCurrentPermissions(resolved);
      } catch {
        setCurrentPermissions(null);
      }
    },
    [activeOrganizationId, authStatus]
  );

  const refreshMyInvitations = useCallback(async () => {
    if (!user?.uid || authStatus !== 'authenticated') {
      setPendingInvitations([]);
      return;
    }
    try {
      const res = await apiClient.team.myInvitations();
      setPendingInvitations(res.invitations || []);
    } catch {
      setPendingInvitations([]);
    }
  }, [authStatus, user?.uid]);

  const loadMemberships = useCallback(async (bundle: OrganizationBundle | null) => {
    if (!bundle) {
      setMemberships([]);
      return;
    }
    try {
      const res = await apiClient.organizations.listMemberships(
        bundle.organization.id
      );
      setMemberships(res.memberships);
    } catch {
      setMemberships([bundle.membership]);
    }
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    if (!user?.uid || authStatus !== 'authenticated') {
      setOrganizations([]);
      setActiveOrganizationId(null);
      setMemberships([]);
      setCurrentPermissions(null);
      setPendingInvitations([]);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [apiResult, firestoreResult] = await Promise.allSettled([
        apiClient.organizations.list(),
        listOrganizationsFromFirestore(user.uid),
      ]);

      let apiBundles =
        apiResult.status === 'fulfilled' ? apiResult.value.organizations : [];
      let apiActiveId =
        apiResult.status === 'fulfilled' ? apiResult.value.activeOrganizationId : null;
      const fsBundles =
        firestoreResult.status === 'fulfilled'
          ? firestoreResult.value.organizations
          : [];
      const fsActiveId =
        firestoreResult.status === 'fulfilled'
          ? firestoreResult.value.activeOrganizationId
          : null;

      const missingOnServer = fsBundles.filter(
        (fsItem) =>
          !apiBundles.some(
            (apiItem) => apiItem.organization.id === fsItem.organization.id
          )
      );

      if (missingOnServer.length > 0 && auth.currentUser) {
        try {
          const idToken = await auth.currentUser.getIdToken();
          const synced = await apiClient.organizations.syncFromFirestore(idToken, {
            organizationIds: missingOnServer.map((b) => b.organization.id),
            activeOrganizationId: apiActiveId || fsActiveId || undefined,
          });
          apiBundles = synced.organizations;
          apiActiveId = synced.activeOrganizationId;
        } catch {
          // Non-fatal; per-request 404 recovery will retry if needed
        }
      }

      const merged = new Map<string, OrganizationBundle>();
      for (const b of fsBundles) merged.set(b.organization.id, b);
      for (const b of apiBundles) merged.set(b.organization.id, b);

      const list = Array.from(merged.values()).sort(
        (a, b) =>
          new Date(b.organization.updatedAt).getTime() -
          new Date(a.organization.updatedAt).getTime()
      );

      const preferredActive =
        apiActiveId ||
        fsActiveId ||
        list[0]?.organization.id ||
        null;

      const resolvedActiveId =
        preferredActive && list.some((b) => b.organization.id === preferredActive)
          ? preferredActive
          : list[0]?.organization.id ?? null;

      setOrganizations(list);
      setActiveOrganizationId(resolvedActiveId);

      const active =
        list.find((b) => b.organization.id === resolvedActiveId) || null;
      await Promise.all([
        loadMemberships(active),
        refreshPermissions(resolvedActiveId),
        refreshMyInvitations(),
      ]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load company workspaces.'
      );
    } finally {
      setLoading(false);
    }
  }, [
    authStatus,
    loadMemberships,
    refreshMyInvitations,
    refreshPermissions,
    user?.uid,
  ]);

  useEffect(() => {
    void refreshWorkspaces();
  }, [refreshWorkspaces]);

  const activeBundle = useMemo(
    () =>
      organizations.find((b) => b.organization.id === activeOrganizationId) || null,
    [activeOrganizationId, organizations]
  );

  const createOrganization = useCallback(
    async (payload: CreateOrganizationPayload): Promise<OrganizationBundle> => {
      if (!user?.uid) {
        throw new Error('You must be signed in to create a company workspace.');
      }

      setMutating(true);
      setError(null);
      try {
        const created = await apiClient.organizations.create(payload);
        try {
          await createOrganizationInFirestore(user.uid, created);
        } catch (fsErr) {
          // Roll back backend creation if Firestore write fails to prevent split state
          await apiClient.organizations
            .delete(created.organization.id, {
              confirmText: created.organization.slug,
              acknowledgeMemberRemoval: true,
            })
            .catch(() => {});
          throw fsErr;
        }

        setOrganizations((prev) => [created, ...prev]);
        setActiveOrganizationId(created.organization.id);
        setMemberships([created.membership]);
        setCreateModalOpen(false);
        void refreshPermissions(created.organization.id);
        return created;
      } catch (err) {
        const message =
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : 'Failed to create company workspace.';
        setError(message);
        throw new Error(message);
      } finally {
        setMutating(false);
      }
    },
    [refreshPermissions, user?.uid]
  );

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      if (!user?.uid) return;
      setMutating(true);
      setError(null);
      try {
        try {
          await apiClient.organizations.switchActive(organizationId);
        } catch (err) {
          if (err instanceof ApiClientError && err.statusCode === 404 && auth.currentUser) {
            const idToken = await auth.currentUser.getIdToken();
            await apiClient.organizations.syncFromFirestore(idToken, {
              organizationIds: [organizationId],
              activeOrganizationId: organizationId,
            });
            await apiClient.organizations.switchActive(organizationId);
          } else if (!(err instanceof ApiClientError && err.statusCode === 404)) {
            throw err;
          }
        }
        await updateDefaultOrganizationInFirestore(user.uid, organizationId).catch(
          () => undefined
        );
        setActiveOrganizationId(organizationId);
        const target =
          organizations.find((b) => b.organization.id === organizationId) || null;
        await Promise.all([
          loadMemberships(target),
          refreshPermissions(organizationId),
        ]);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to switch workspace.';
        setError(message);
        throw new Error(message);
      } finally {
        setMutating(false);
      }
    },
    [loadMemberships, organizations, refreshPermissions, user?.uid]
  );

  const updateOrganizationSettings = useCallback(
    async (
      organizationId: string,
      payload: UpdateOrganizationPayload
    ): Promise<OrganizationBundle> => {
      if (!user?.uid) {
        throw new Error('Authentication required.');
      }
      setMutating(true);
      setError(null);
      try {
        const updated = await apiClient.organizations.update(
          organizationId,
          payload
        );
        await updateOrganizationInFirestore(user.uid, updated);
        setOrganizations((prev) =>
          prev.map((item) =>
            item.organization.id === organizationId ? updated : item
          )
        );
        return updated;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to update company settings.';
        setError(message);
        throw new Error(message);
      } finally {
        setMutating(false);
      }
    },
    [user?.uid]
  );

  const updateOrganizationProfile = useCallback(
    async (
      organizationId: string,
      payload: UpdateOrganizationProfilePayload
    ): Promise<OrganizationBundle> => {
      if (!user?.uid) {
        throw new Error('Authentication required.');
      }
      setMutating(true);
      setError(null);
      try {
        const updated = await apiClient.organizations.updateProfile(
          organizationId,
          payload
        );
        await updateOrganizationInFirestore(user.uid, updated);
        setOrganizations((prev) =>
          prev.map((item) =>
            item.organization.id === organizationId ? updated : item
          )
        );
        return updated;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to save company profile.';
        setError(message);
        throw new Error(message);
      } finally {
        setMutating(false);
      }
    },
    [user?.uid]
  );

  const deleteOrganization = useCallback(
    async (
      organizationId: string,
      confirmation: { confirmText: string; acknowledgeMemberRemoval?: boolean }
    ) => {
      if (!user?.uid) {
        throw new Error('Authentication required.');
      }
      setMutating(true);
      setError(null);
      try {
        const remainingLocal = organizations.filter(
          (b) => b.organization.id !== organizationId
        );
        let nextActiveId: string | null =
          remainingLocal[0]?.organization.id ?? null;

        try {
          const res = await apiClient.organizations.delete(
            organizationId,
            confirmation
          );
          nextActiveId = res.nextActiveOrganizationId;
        } catch (err) {
          if (!(err instanceof ApiClientError && err.statusCode === 404)) {
            throw err;
          }
        }

        await deleteOrganizationInFirestore(
          user.uid,
          organizationId,
          nextActiveId
        );

        setOrganizations(remainingLocal);
        setActiveOrganizationId(nextActiveId);
        const nextBundle =
          remainingLocal.find((b) => b.organization.id === nextActiveId) || null;
        await Promise.all([
          loadMemberships(nextBundle),
          refreshPermissions(nextActiveId),
        ]);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Failed to delete company workspace.';
        setError(message);
        throw new Error(message);
      } finally {
        setMutating(false);
      }
    },
    [loadMemberships, organizations, refreshPermissions, user?.uid]
  );

  const acceptInvitationById = useCallback(
    async (invitationId: string, inviteToken?: string) => {
      setMutating(true);
      setError(null);
      try {
        const res = await apiClient.team.acceptInvitation(
          invitationId,
          inviteToken
        );
        const orgId = res.bundle.organization.id;
        await apiClient.organizations
          .switchActive(orgId)
          .catch(() => undefined);
        await refreshWorkspaces();
        return {
          organizationId: orgId,
          organizationName: res.bundle.organization.name,
        };
      } finally {
        setMutating(false);
      }
    },
    [refreshWorkspaces]
  );

  const acceptInviteCode = useCallback(
    async (inviteToken: string) => {
      setMutating(true);
      setError(null);
      try {
        const res = await apiClient.team.acceptInviteCode(inviteToken);
        const orgId = res.bundle.organization.id;
        await apiClient.organizations
          .switchActive(orgId)
          .catch(() => undefined);
        await refreshWorkspaces();
        return {
          organizationId: orgId,
          organizationName: res.bundle.organization.name,
        };
      } finally {
        setMutating(false);
      }
    },
    [refreshWorkspaces]
  );

  const isOwner = Boolean(
    currentPermissions?.isOwner ||
      (activeBundle && activeBundle.organization.ownerId === user?.uid) ||
      activeBundle?.membership.role === 'owner'
  );

  const effectiveRole: PrimaryOrganizationRole = useMemo(() => {
    if (currentPermissions?.effectiveRole) {
      return currentPermissions.effectiveRole;
    }
    return normalizeClientRole(activeBundle?.membership.role, isOwner);
  }, [activeBundle?.membership.role, currentPermissions?.effectiveRole, isOwner]);

  const hasPermission = useCallback(
    (key: PermissionKey | string): boolean => {
      if (currentPermissions) {
        return currentPermissions.effectivePermissions.includes(
          key as PermissionKey
        );
      }
      if (!activeBundle) return false;
      if (isOwner || effectiveRole === 'owner') return true;
      if (effectiveRole === 'admin') {
        return key !== 'workspace:delete';
      }
      return false;
    },
    [activeBundle, currentPermissions, effectiveRole, isOwner]
  );

  return (
    <WorkspaceContext.Provider
      value={{
        organizations,
        activeOrganizationId,
        activeBundle,
        memberships,
        currentPermissions,
        effectiveRole,
        isOwner,
        hasPermission,
        pendingInvitations,
        loading,
        mutating,
        error,
        createModalOpen,
        setCreateModalOpen,
        clearError,
        refreshWorkspaces,
        refreshPermissions,
        refreshMyInvitations,
        acceptInvitationById,
        acceptInviteCode,
        createOrganization,
        switchOrganization,
        updateOrganizationSettings,
        updateOrganizationProfile,
        deleteOrganization,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
