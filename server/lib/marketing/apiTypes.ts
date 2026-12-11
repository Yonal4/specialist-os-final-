import { z } from 'zod';

export const MARKETING_RESOURCE_KINDS = [
  'goal', 'strategy', 'campaign', 'campaign_channel', 'content_item', 'product_service', 'competitor',
  'media_asset', 'social_account', 'email_campaign', 'contact',
  'audience_segment', 'lead', 'analytics',
] as const;
export const marketingResourceKindSchema = z.enum(MARKETING_RESOURCE_KINDS);
export type MarketingResourceKind = (typeof MARKETING_RESOURCE_KINDS)[number];

export const MARKETING_RESOURCE_STATUSES = ['draft', 'active', 'paused', 'archived', 'completed'] as const;
export const marketingResourceStatusSchema = z.enum(MARKETING_RESOURCE_STATUSES);
export type MarketingResourceStatus = (typeof MARKETING_RESOURCE_STATUSES)[number];

const tenantIdSchema = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
const labelListSchema = z.array(z.string().trim().min(1).max(100)).max(20);

export const marketingResourceCreateSchema = z.object({
  organizationId: tenantIdSchema,
  kind: marketingResourceKindSchema,
  name: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(1000).default(''),
  details: z.string().trim().max(20000).default(''),
  status: marketingResourceStatusSchema.default('draft'),
  tags: labelListSchema.default([]),
  referenceIds: z.array(tenantIdSchema).max(50).default([]),
}).strict();

export const marketingResourceUpdateSchema = z.object({
  organizationId: tenantIdSchema,
  name: z.string().trim().min(1).max(160).optional(),
  summary: z.string().trim().max(1000).optional(),
  details: z.string().trim().max(20000).optional(),
  status: marketingResourceStatusSchema.optional(),
  tags: labelListSchema.optional(),
  referenceIds: z.array(tenantIdSchema).max(50).optional(),
}).strict().refine((value) => Object.keys(value).some((key) => key !== 'organizationId'), 'At least one resource field must be updated.');

export const marketingListQuerySchema = z.object({
  organizationId: tenantIdSchema,
  kind: marketingResourceKindSchema.optional(),
  status: marketingResourceStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type MarketingResourceCreate = z.infer<typeof marketingResourceCreateSchema>;
export type MarketingResourceUpdate = Omit<z.infer<typeof marketingResourceUpdateSchema>, 'organizationId'>;
export interface MarketingListFilters {
  organizationId: string;
  userId?: string;
  kind?: MarketingResourceKind;
  status?: MarketingResourceStatus;
  q?: string;
  page: number;
  pageSize: number;
}

export const marketingSettingsInputSchema = z.object({
  organizationId: tenantIdSchema,
  enabled: z.boolean(),
  defaultMode: z.enum(['assistant', 'autonomous']),
  approvalRequiredForExternalWrites: z.boolean().default(true),
  autonomyBudget: z.object({
    currency: z.string().trim().length(3).transform((value) => value.toUpperCase()),
    perOperationLimitMinor: z.number().int().min(0).max(100_000_000),
    rollingPeriodLimitMinor: z.number().int().min(0).max(1_000_000_000),
    rollingPeriodDays: z.number().int().min(1).max(365),
  }).strict(),
  allowedChannels: z.array(z.enum(['email','instagram','facebook','linkedin','tiktok','youtube','website','other'])).max(8),
}).strict();
export type MarketingSettingsInput = Omit<z.infer<typeof marketingSettingsInputSchema>, 'organizationId'>;

export const marketingBrandProfileInputSchema = z.object({
  organizationId: tenantIdSchema,
  brandName: z.string().trim().min(1).max(160),
  tagline: z.string().trim().max(300).default(''),
  websiteUrl: z.string().trim().max(300).refine((value) => !value || /^https?:\/\//i.test(value), 'Enter a valid website URL.'),
  industry: z.string().trim().max(100).default(''),
  audienceSummary: z.string().trim().max(1000).default(''),
  companyDescription: z.string().trim().max(2000).default(''),
  targetMarkets: labelListSchema.default([]),
  customerProfiles: labelListSchema.default([]),
  pricingInformation: z.string().trim().max(2000).default(''),
  uniqueSellingPropositions: labelListSchema.default([]),
  brandGuidelines: z.string().trim().max(4000).default(''),
  brandImageAssetIds: z.array(tenantIdSchema).max(30).default([]),
  voiceTraits: labelListSchema.default([]),
  prohibitedClaims: labelListSchema.default([]),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  logoAssetId: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]*$/).optional().default(''),
}).strict();
export type MarketingBrandProfileInput = Omit<z.infer<typeof marketingBrandProfileInputSchema>, 'organizationId'>;

export interface MarketingResourceRecord {
  id: string; organizationId: string; kind: MarketingResourceKind; name: string;
  summary: string; details?: string; status: MarketingResourceStatus; tags: string[]; referenceIds: string[];
  createdBy: string; updatedBy: string; createdAt: string; updatedAt: string;
}
export interface MarketingSettings {
  organizationId: string; enabled: boolean; defaultMode: 'assistant' | 'autonomous';
  approvalRequiredForExternalWrites: boolean;
  autonomyBudget: MarketingSettingsInput['autonomyBudget'];
  allowedChannels: MarketingSettingsInput['allowedChannels']; updatedAt: string;
}
export interface MarketingBrandProfile extends MarketingBrandProfileInput {
  organizationId: string;
  createdAt: string; updatedAt: string;
}
