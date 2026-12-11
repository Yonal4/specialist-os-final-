import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration004AiWorkspace: MigrationDefinition = {
  version: '004',
  name: 'ai_workspace_conversations_messages_and_usage',
  description:
    'Adds organization- and user-scoped AI Workspace conversations, messages, and AI usage metering collections.',
  collections: [
    '/organizations/{organizationId}/conversations/{conversationId}',
    '/organizations/{organizationId}/conversations/{conversationId}/messages/{messageId}',
    '/organizations/{organizationId}/ai_usage/{usageId}',
    '/users/{userId}/conversations/{conversationId}',
    '/users/{userId}/conversations/{conversationId}/messages/{messageId}',
    '/users/{userId}/ai_usage/{usageId}',
  ],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration004AiWorkspace.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 004 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
