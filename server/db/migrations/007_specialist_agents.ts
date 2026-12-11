import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration007SpecialistAgents: MigrationDefinition = {
  version: '007',
  name: 'specialist_agents_config_versions_and_executions',
  description:
    'Adds organization-scoped Specialist Agent configurations, immutable instruction versions, and append-only execution logs.',
  collections: [
    '/organizations/{organizationId}/specialist_agents/{agentId}',
    '/organizations/{organizationId}/specialist_agents/{agentId}/versions/{versionId}',
    '/organizations/{organizationId}/agent_executions/{executionId}',
  ],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration007SpecialistAgents.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 007 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
