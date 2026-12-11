import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration005Integrations: MigrationDefinition = {
  version: '005',
  name: 'integrations_connections_approvals_and_logs',
  description:
    'Adds organization-scoped non-secret integration connection records, sensitive action human approvals, and append-only integration activity logs.',
  collections: [
    '/organizations/{organizationId}/integrations/{providerId}',
    '/organizations/{organizationId}/integration_approvals/{approvalId}',
    '/organizations/{organizationId}/integration_logs/{logId}',
  ],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration005Integrations.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 005 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
