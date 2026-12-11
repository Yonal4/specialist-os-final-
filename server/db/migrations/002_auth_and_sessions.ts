import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration002AuthAndSessions: MigrationDefinition = {
  version: '002',
  name: 'user_auth_and_sessions',
  description:
    'Adds verified user profile metadata and per-user session tracking subcollections.',
  collections: ['/users/{userId}', '/users/{userId}/sessions/{sessionId}'],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration002AuthAndSessions.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 002 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
