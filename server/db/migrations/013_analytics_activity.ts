import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration013AnalyticsActivity: MigrationDefinition = {
  version: '013',
  name: 'analytics_and_activity',
  description:
    'Adds organization-scoped AI usage telemetry events, operational activity timeline events, and separated immutable security audit logs.',
  collections: [
    '/organizations/{organizationId}/usage_events/{eventId}',
    '/organizations/{organizationId}/activity_events/{eventId}',
    '/organizations/{organizationId}/security_audit_logs/{logId}',
  ],
  verify: (blueprintCollections) => {
    const requiredPaths = [
      '/organizations/{organizationId}/usage_events/{eventId}',
      '/organizations/{organizationId}/activity_events/{eventId}',
      '/organizations/{organizationId}/security_audit_logs/{logId}',
    ];
    for (const p of requiredPaths) {
      if (!blueprintCollections.includes(p)) {
        throw new Error(
          `Migration 013 verification failed: missing collection path ${p} in firebase-blueprint.json`
        );
      }
    }
  },
};
