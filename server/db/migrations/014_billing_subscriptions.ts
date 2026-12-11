import type { MigrationDefinition } from './001_initial_foundation.ts';

const REQUIRED_BILLING_PATHS = [
  '/organizations/{organizationId}/billing_subscription/{subscriptionId}',
  '/organizations/{organizationId}/billing_invoices/{invoiceId}',
  '/organizations/{organizationId}/billing_events/{eventId}',
];

export const migration014BillingSubscriptions: MigrationDefinition = {
  version: '014',
  name: 'billing_subscriptions_invoices_events',
  description:
    'Adds organization-scoped SaaS subscription records, verified invoice history, tokenized payment method summaries, and immutable billing event logs.',
  collections: REQUIRED_BILLING_PATHS,
  verify(blueprintCollections: string[]) {
    for (const requiredPath of REQUIRED_BILLING_PATHS) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Blueprint verification failed for migration 014: missing collection "${requiredPath}".`
        );
      }
    }
  },
};
