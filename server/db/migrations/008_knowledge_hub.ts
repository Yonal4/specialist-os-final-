import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration008KnowledgeHub: MigrationDefinition = {
  version: '008',
  name: 'knowledge_hub_collections_sources_and_indexing',
  description:
    'Adds organization-scoped Knowledge Hub collections, knowledge sources, processing pipeline records, and searchable text chunks.',
  collections: [
    '/organizations/{organizationId}/knowledge_collections/{collectionId}',
    '/organizations/{organizationId}/knowledge_sources/{sourceId}',
    '/organizations/{organizationId}/knowledge_processing_jobs/{jobId}',
    '/organizations/{organizationId}/knowledge_chunks/{chunkId}',
  ],
  verify: (blueprintCollections: string[]) => {
    for (const requiredPath of migration008KnowledgeHub.collections) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Migration 008 failed verification: missing collection path "${requiredPath}" in firebase-blueprint.json`
        );
      }
    }
  },
};
