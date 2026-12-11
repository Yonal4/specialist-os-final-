import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration006AiOrchestrator: MigrationDefinition = {
  version: '006',
  name: 'ai_orchestrator_tasks_steps_and_logs',
  description:
    'Adds organization- and user-scoped AI Orchestrator task plans, decomposed execution steps, human escalation state, and append-only execution logs.',
  collections: [
    '/organizations/{organizationId}/orchestrator_tasks/{taskId}',
    '/organizations/{organizationId}/orchestrator_tasks/{taskId}/steps/{stepId}',
    '/organizations/{organizationId}/orchestrator_tasks/{taskId}/logs/{logId}',
    '/users/{userId}/orchestrator_tasks/{taskId}',
    '/users/{userId}/orchestrator_tasks/{taskId}/steps/{stepId}',
    '/users/{userId}/orchestrator_tasks/{taskId}/logs/{logId}',
  ],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration006AiOrchestrator.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 006 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
