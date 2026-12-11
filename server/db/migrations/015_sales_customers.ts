import type { MigrationDefinition } from './001_initial_foundation.ts';

const REQUIRED_SALES_PATHS = [
  '/organizations/{organizationId}/sales_customers/{customerId}',
  '/organizations/{organizationId}/sales_leads/{leadId}',
  '/organizations/{organizationId}/sales_pipeline_stages/{stageId}',
  '/organizations/{organizationId}/sales_deals/{dealId}',
  '/organizations/{organizationId}/sales_message_threads/{threadId}',
  '/organizations/{organizationId}/sales_message_threads/{threadId}/messages/{messageId}',
  '/organizations/{organizationId}/sales_followups/{followUpId}',
];

export const migration015SalesCustomers: MigrationDefinition = {
  version: '015',
  name: 'sales_customers_foundation',
  description:
    'Adds organization-scoped Sales & Customer Management foundation collections for customers, leads, pipeline stages, deals, message threads, and follow-ups.',
  collections: REQUIRED_SALES_PATHS,
  verify(blueprintCollections: string[]) {
    for (const requiredPath of REQUIRED_SALES_PATHS) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Blueprint verification failed for migration 015: missing collection "${requiredPath}".`
        );
      }
    }
  },
};
