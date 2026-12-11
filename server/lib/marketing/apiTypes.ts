import { z } from 'zod';

export const MARKETING_RESOURCE_KINDS = [
  'goal', 'strategy', 'campaign', 'campaign_channel', 'content_item', 'product_service', 'competitor',
  'media_asset', 'social_account', 'email_campaign', 'contact',
  'audience_segment', 'lead', 'analytics',
] as const;
export const marketingResourceKindSchema = z.enum(MARKETING_RESOURCE_KINDS);
export type MarketingResourceKind = (typeof MARKETING_RESOURCE_KINDS)[number];

export const MARKETING_RESOURCE_STATUSES = ['draft', 'planning', 'pending_approval', 'approved', 'scheduled', 'active', 'paused', 'completed', 'cancelled', 'failed', 'archived'] as const;
export const marketingResourceStatusSchema = z.enum(MARKETING_RESOURCE_STATUSES);
export type MarketingResourceStatus = (typeof MARKETING_RESOURCE_STATUSES)[number];

const tenantIdSchema = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
const labelListSchema = z.array(z.string().trim().min(1).max(100)).max(20);
export const MARKETING_CAMPAIGN_CHANNELS = ['facebook','instagram','linkedin','tiktok','youtube','email','website_blog','google_ads'] as const;
export const marketingCampaignSchema = z.object({
  objective: z.string().trim().max(1000).default(''), targetAudience: z.string().trim().max(1000).default(''),
  channels: z.array(z.enum(MARKETING_CAMPAIGN_CHANNELS)).min(1).max(8).default([]),
  budget: z.object({ currency: z.string().trim().length(3).transform(v=>v.toUpperCase()), amountMinor: z.number().int().min(0).max(100_000_000_000) }).strict(),
  startsAt: z.string().datetime().optional(), endsAt: z.string().datetime().optional(),
  approvalId: z.string().trim().max(128).optional(), workflowId: z.string().trim().max(128).optional(),
  activities: z.array(z.object({ id:z.string().trim().max(128).optional(), channel:z.enum(MARKETING_CAMPAIGN_CHANNELS), title:z.string().trim().min(1).max(160), description:z.string().trim().max(1000).default(''), status:z.enum(['planned','in_progress','completed','cancelled']).default('planned') }).strict()).max(50).default([]),
}).strict().refine(v=>!v.startsAt||!v.endsAt||Date.parse(v.startsAt)<Date.parse(v.endsAt),{message:'Campaign end must be after its start.',path:['endsAt']});
export type MarketingCampaign = z.infer<typeof marketingCampaignSchema>;
export interface MarketingCampaignHistory { id:string; action:string; actorUserId:string; note?:string; createdAt:string; }

export const MARKETING_IMAGE_PROVIDERS = ['openai','gemini'] as const;
export type MarketingImageProviderId = (typeof MARKETING_IMAGE_PROVIDERS)[number];
export const MARKETING_IMAGE_MODELS = {
  openai: ['gpt-image-2.6-sunburst','gpt-image-2.6-flare'],
  gemini: ['gemini-nano-banana-3','gemini-3.1-flash-image'],
} as const;
export const marketingImageRequestSchema = z.object({
  organizationId: tenantIdSchema,
  provider: z.enum(MARKETING_IMAGE_PROVIDERS),
  model: z.string().trim().min(1).max(100),
  operation: z.enum(['generate','edit']),
  prompt: z.string().trim().min(3).max(4000),
  aspectRatio: z.enum(['1:1','16:9','9:16','4:3','3:4','3:2','2:3','4:5','5:4']),
  resolution: z.enum(['1K','2K','4K']),
  outputFormat: z.enum(['png','jpeg','webp']),
  variationCount: z.number().int().min(1).max(4).default(1),
  referenceImages: z.array(z.object({
    fileName:z.string().trim().min(1).max(200),
    mimeType:z.enum(['image/png','image/jpeg','image/webp']),
    base64Data:z.string().min(1).max(9_500_000),
  }).strict()).max(4).default([]),
}).strict().superRefine((value,ctx)=>{
  if(value.operation==='edit'&&!value.referenceImages.length)ctx.addIssue({code:'custom',path:['referenceImages'],message:'Image editing requires a reference image.'});
  if(value.provider==='gemini'&&value.outputFormat==='webp')ctx.addIssue({code:'custom',path:['outputFormat'],message:'Gemini image generation supports PNG or JPEG output in this module.'});
});
export type MarketingImageRequest = Omit<z.infer<typeof marketingImageRequestSchema>,'organizationId'> & { organizationId:string };

export const marketingResourceCreateSchema = z.object({
  organizationId: tenantIdSchema,
  kind: marketingResourceKindSchema,
  name: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(1000).default(''),
  details: z.string().trim().max(100000).default(''),
  status: marketingResourceStatusSchema.default('draft'),
  tags: labelListSchema.default([]),
  referenceIds: z.array(tenantIdSchema).max(50).default([]),
  campaign: marketingCampaignSchema.optional(),
}).strict();

export const marketingResourceUpdateSchema = z.object({
  organizationId: tenantIdSchema,
  name: z.string().trim().min(1).max(160).optional(),
  summary: z.string().trim().max(1000).optional(),
  details: z.string().trim().max(100000).optional(),
  status: marketingResourceStatusSchema.optional(),
  tags: labelListSchema.optional(),
  referenceIds: z.array(tenantIdSchema).max(50).optional(),
  campaign: marketingCampaignSchema.optional(),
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
  organizationId: string; userId?: string; kind?: MarketingResourceKind; status?: MarketingResourceStatus; q?: string; page: number; pageSize: number;
}

export const marketingSettingsInputSchema = z.object({
  organizationId: tenantIdSchema,
  enabled: z.boolean(), defaultMode: z.enum(['assistant', 'autonomous']),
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
  campaign?: MarketingCampaign; history?: MarketingCampaignHistory[];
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

export const MARKETING_VIDEO_PROVIDERS=['byteplus_seedance','google_veo'] as const;
export type MarketingVideoProviderId=(typeof MARKETING_VIDEO_PROVIDERS)[number];
export const marketingVideoRequestSchema=z.object({
  organizationId:tenantIdSchema,
  provider:z.enum(MARKETING_VIDEO_PROVIDERS),
  model:z.string().trim().min(1).max(100),
  idempotencyKey:z.string().uuid(),
  allowFallback:z.boolean().default(false),
  prompt:z.string().trim().min(3).max(4000),
  aspectRatio:z.enum(['16:9','9:16','4:3','3:4','1:1','21:9']),
  durationSeconds:z.number().int().min(4).max(30),
  resolution:z.enum(['480p','720p','1080p','4k']),
  referenceImage:z.object({
    fileName:z.string().trim().min(1).max(200),
    mimeType:z.enum(['image/png','image/jpeg','image/webp']),
    base64Data:z.string().min(1).max(9_500_000),
  }).strict().optional(),
}).strict();
export type MarketingVideoRequest=z.infer<typeof marketingVideoRequestSchema>;
