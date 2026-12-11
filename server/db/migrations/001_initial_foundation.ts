export interface MigrationDefinition {
  version: string;
  name: string;
  description: string;
  collections: string[];
  verify: (blueprintCollections: string[]) => void;
}

export const migration001InitialFoundation: MigrationDefinition = {
  version: '001',
  name: 'initial_multi_tenant_foundation',
  description:
    'Establishes multi-tenant organizations, isolated memberships, user profiles, and system migration metadata.',
  collections: [
    '/organizations/{organizationId}',
    '/organizations/{organizationId}/memberships/{membershipId}',
    '/users/{userId}',
    '/_meta/{migrationId}',
  ],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration001InitialFoundation.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 001 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
