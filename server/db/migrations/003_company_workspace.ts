import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration003CompanyWorkspace: MigrationDefinition = {
  version: '003',
  name: 'company_workspace_profiles_and_org_refs',
  description:
    'Adds organization profile documents, branding/industry metadata, and user-to-organization workspace switching references.',
  collections: [
    '/organizations/{organizationId}',
    '/organizations/{organizationId}/profile/{profileId}',
    '/organizations/{organizationId}/memberships/{membershipId}',
    '/users/{userId}/organizations/{organizationId}',
  ],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration003CompanyWorkspace.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 003 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
