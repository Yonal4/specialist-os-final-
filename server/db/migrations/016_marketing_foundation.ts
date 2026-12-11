import type { MigrationDefinition } from './001_initial_foundation.ts';

export const MARKETING_COLLECTION_PATHS = [
  '/organizations/{organizationId}/marketing_settings/{settingsId}',
  '/organizations/{organizationId}/marketing_brand_profiles/{profileId}',
  '/organizations/{organizationId}/marketing_goals/{goalId}',
  '/organizations/{organizationId}/marketing_strategies/{strategyId}',
  '/organizations/{organizationId}/marketing_campaigns/{campaignId}',
  '/organizations/{organizationId}/marketing_campaigns/{campaignId}/channels/{channelId}',
  '/organizations/{organizationId}/marketing_content_items/{contentId}',
  '/organizations/{organizationId}/marketing_media_assets/{assetId}',
  '/organizations/{organizationId}/marketing_social_accounts/{accountId}',
  '/organizations/{organizationId}/marketing_email_campaigns/{emailCampaignId}',
  '/organizations/{organizationId}/marketing_contacts/{contactId}',
  '/organizations/{organizationId}/marketing_audience_segments/{segmentId}',
  '/organizations/{organizationId}/marketing_leads/{leadId}',
  '/organizations/{organizationId}/marketing_analytics/{snapshotId}',
] as const;

export const MARKETING_ROLLBACK_PLAN = {
  removesCollectionPaths: [...MARKETING_COLLECTION_PATHS],
  removesEntities: ['MarketingResource', 'MarketingSettings', 'MarketingBrandProfile'],
  requiresEmptyCollections: true,
} as const;

export const migration016MarketingFoundation: MigrationDefinition = {
  version: '016',
  name: 'marketing_database_api_foundation',
  description:
    'Adds organization-scoped Marketing Automation paths. Workflow, orchestrator task, approval, integration, and audit records remain owned by their existing modules.',
  collections: [...MARKETING_COLLECTION_PATHS],
  verify(blueprintCollections) {
    for (const requiredPath of MARKETING_COLLECTION_PATHS) {
      if (!blueprintCollections.includes(requiredPath)) {
        throw new Error(
          `Blueprint verification failed for migration 016: missing collection "${requiredPath}".`
        );
      }
    }
  },
};
