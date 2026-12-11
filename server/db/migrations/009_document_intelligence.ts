import type { MigrationDefinition } from './001_initial_foundation.ts';

export const migration009DocumentIntelligence: MigrationDefinition = {
  version: '009',
  name: 'document_intelligence_pipeline_and_validation',
  description:
    'Adds organization-scoped DocumentRecord and DocumentProcessingJob collections for Document Intelligence extraction, AI analysis, Knowledge Hub validation, and processing audit history.',
  collections: [
    '/organizations/{organizationId}/documents/{documentId}',
    '/organizations/{organizationId}/document_jobs/{jobId}',
  ],
  verify(blueprintCollections: string[]) {
    const requiredPaths = [
      '/organizations/{organizationId}/documents/{documentId}',
      '/organizations/{organizationId}/document_jobs/{jobId}',
    ];

    for (const path of requiredPaths) {
      if (!blueprintCollections.includes(path)) {
        throw new Error(
          `Migration 009 verification failed: missing collection ${path} in firebase-blueprint.json`
        );
      }
    }
  },
};
