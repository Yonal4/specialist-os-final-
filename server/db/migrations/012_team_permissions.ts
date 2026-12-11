import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration012TeamPermissions: MigrationDefinition = {
  version: '012',
  name: 'team_permissions_rbac',
  description:
    'Adds organization-scoped team invitations, dynamic role permission policies, per-member permission overrides, and immutable team governance audit logs.',
  collections: [
    '/organizations/{organizationId}/team_invitations/{invitationId}',
    '/organizations/{organizationId}/role_policies/{role}',
    '/organizations/{organizationId}/member_permissions/{userId}',
    '/organizations/{organizationId}/team_audit/{logId}',
  ],
  verify: (blueprintCollections) => {
    const requiredPaths = [
      '/organizations/{organizationId}/team_invitations/{invitationId}',
      '/organizations/{organizationId}/role_policies/{role}',
      '/organizations/{organizationId}/member_permissions/{userId}',
      '/organizations/{organizationId}/team_audit/{logId}',
    ];
    for (const p of requiredPaths) {
      if (!blueprintCollections.includes(p)) {
        throw new Error(
          `Migration 012 verification failed: missing collection path ${p} in firebase-blueprint.json`
        );
      }
    }
  },
};
