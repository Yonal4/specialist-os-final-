import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration010HumanApprovalCenter: MigrationDefinition = {
  version: '010',
  name: 'human_approval_center',
  description:
    'Human Approval Center: organization-scoped approval requests, comments, immutable audit history, and notifications.',
  collections: [
    '/organizations/{organizationId}/approval_requests/{approvalId}',
    '/organizations/{organizationId}/approval_requests/{approvalId}/comments/{commentId}',
    '/organizations/{organizationId}/approval_requests/{approvalId}/audit/{auditId}',
    '/organizations/{organizationId}/approval_notifications/{notificationId}',
  ],
  verify: (blueprintCollections) => {
    const required = [
      '/organizations/{organizationId}/approval_requests/{approvalId}',
      '/organizations/{organizationId}/approval_requests/{approvalId}/comments/{commentId}',
      '/organizations/{organizationId}/approval_requests/{approvalId}/audit/{auditId}',
      '/organizations/{organizationId}/approval_notifications/{notificationId}',
    ];
    for (const col of required) {
      if (!blueprintCollections.includes(col)) {
        throw new Error(
          `Migration 010 failed: blueprint missing collection ${col}`
        );
      }
    }
  },
};
