import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration011WorkflowEngine: MigrationDefinition = {
  version: '011',
  name: 'workflow_engine',
  description:
    'Adds organization-scoped workflow definitions, immutable workflow versions, stateful workflow runs, step execution records, and append-only workflow audit logs.',
  collections: [
    '/organizations/{organizationId}/workflows/{workflowId}',
    '/organizations/{organizationId}/workflows/{workflowId}/versions/{versionId}',
    '/organizations/{organizationId}/workflow_runs/{runId}',
    '/organizations/{organizationId}/workflow_runs/{runId}/step_runs/{stepRunId}',
    '/organizations/{organizationId}/workflow_runs/{runId}/audit/{auditId}',
  ],
  verify: (blueprintCollections) => {
    const requiredPaths = [
      '/organizations/{organizationId}/workflows/{workflowId}',
      '/organizations/{organizationId}/workflows/{workflowId}/versions/{versionId}',
      '/organizations/{organizationId}/workflow_runs/{runId}',
      '/organizations/{organizationId}/workflow_runs/{runId}/step_runs/{stepRunId}',
      '/organizations/{organizationId}/workflow_runs/{runId}/audit/{auditId}',
    ];
    for (const p of requiredPaths) {
      if (!blueprintCollections.includes(p)) {
        throw new Error(
          `Migration 011 verification failed: missing collection path ${p} in firebase-blueprint.json`
        );
      }
    }
  },
};
