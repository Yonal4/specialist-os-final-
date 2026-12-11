import { Router, type Response } from 'express';
import { ValidationError } from '../lib/errors.ts';
import {
  marketingBrandProfileInputSchema,
  marketingImageRequestSchema,
  marketingVideoRequestSchema,
  marketingListQuerySchema,
  marketingResourceCreateSchema,
  marketingResourceUpdateSchema,
  marketingSettingsInputSchema,
  type MarketingBrandProfileInput,
  type MarketingResourceCreate,
  type MarketingResourceUpdate,
  type MarketingSettingsInput,
} from '../lib/marketing/apiTypes.ts';
import { requireAuth, requireVerifiedEmail, type AuthRequest } from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  createMarketingResource,
  deleteMarketingResource,
  getMarketingBrandProfile,
  getMarketingResource,
  getMarketingSettings,
  listMarketingResources,
  saveMarketingBrandProfile,
  saveMarketingSettings,
  updateMarketingResource,
  transitionMarketingCampaign,
  duplicateMarketingCampaign,
  requestMarketingCampaignApproval,
} from '../services/marketingService.ts';
import { createMarketingImageGeneration, getMarketingImageJob, getMarketingGeneratedImage, getMarketingImageProviderConfiguration } from '../services/marketingImageService.ts';
import { createMarketingVideoGeneration, getMarketingVideoJob, getMarketingVideoProviderStatus, getMarketingGeneratedVideoStream } from '../services/marketingVideoService.ts';

export const marketingRouter = Router();
const readLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 120, keyPrefix: 'marketing-read' });
const writeLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30, keyPrefix: 'marketing-write' });
const imageGenerationLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 8, keyPrefix: 'marketing-image-generation' });
const videoGenerationLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 4, keyPrefix: 'marketing-video-generation' });
marketingRouter.use('/v1/marketing', requireAuth, requireVerifiedEmail);

function resourceId(value: string | string[] | undefined): string {
  const id = Array.isArray(value) ? value[0] : value;
  if (!id) throw new ValidationError('A marketing resource ID is required.');
  return id;
}
function organizationId(value: unknown): string {
  const parsed = marketingListQuerySchema.shape.organizationId.safeParse(value);
  if (!parsed.success) throw new ValidationError('A valid organizationId is required.');
  return parsed.data;
}

marketingRouter.get('/v1/marketing/images/providers', readLimiter, (req: AuthRequest, res: Response) => {
  const data=getMarketingImageProviderConfiguration({organizationId:organizationId(req.query.organizationId),userId:req.authUser!.uid});
  res.status(200).json({data});
});
marketingRouter.post('/v1/marketing/images/jobs', imageGenerationLimiter, validateBody(marketingImageRequestSchema), (req: AuthRequest, res: Response) => {
  const input=req.body as import('../lib/marketing/apiTypes.ts').MarketingImageRequest;
  const job=createMarketingImageGeneration({organizationId:input.organizationId,userId:req.authUser!.uid,input});
  res.status(202).json({data:job});
});
marketingRouter.get('/v1/marketing/images/jobs/:jobId', readLimiter, (req: AuthRequest, res: Response) => {
  const jobId=resourceId(req.params.jobId);
  const job=getMarketingImageJob({organizationId:organizationId(req.query.organizationId),userId:req.authUser!.uid,jobId});
  res.status(200).json({data:job});
});
marketingRouter.get('/v1/marketing/images/assets/:assetId', readLimiter, (req: AuthRequest, res: Response) => {
  const data=getMarketingGeneratedImage({organizationId:organizationId(req.query.organizationId),userId:req.authUser!.uid,assetId:resourceId(req.params.assetId)});
  res.status(200).json({data});
});

marketingRouter.get('/v1/marketing/videos/providers', readLimiter, (req: AuthRequest, res: Response) => {
  const data=getMarketingVideoProviderStatus({organizationId:organizationId(req.query.organizationId),userId:req.authUser!.uid});
  res.status(200).json({data:{providers:data}});
});
marketingRouter.post('/v1/marketing/videos/jobs', videoGenerationLimiter, validateBody(marketingVideoRequestSchema), (req: AuthRequest, res: Response) => {
  const input=req.body as import('../lib/marketing/apiTypes.ts').MarketingVideoRequest;
  const job=createMarketingVideoGeneration({organizationId:input.organizationId,userId:req.authUser!.uid,input});
  res.status(202).json({data:job});
});
marketingRouter.get('/v1/marketing/videos/jobs/:jobId', readLimiter, (req: AuthRequest, res: Response) => {
  const job=getMarketingVideoJob({organizationId:organizationId(req.query.organizationId),userId:req.authUser!.uid,jobId:resourceId(req.params.jobId)});
  res.status(200).json({data:job});
});
marketingRouter.get('/v1/marketing/videos/assets/:assetId', readLimiter, (req: AuthRequest, res: Response, next) => {
  try {
    const result=getMarketingGeneratedVideoStream({organizationId:organizationId(req.query.organizationId),userId:req.authUser!.uid,assetId:resourceId(req.params.assetId)});
    res.setHeader('Content-Type','video/mp4');res.setHeader('Content-Disposition','attachment; filename="'+result.fileName+'"');res.setHeader('Cache-Control','private, no-store');
    result.stream.on('error',next).pipe(res);
  } catch(error) { next(error); }
});

marketingRouter.get('/v1/marketing/resources', readLimiter, (req: AuthRequest, res: Response) => {
  const parsed = marketingListQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new ValidationError(
    'Invalid Marketing query parameters.',
    parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
  );
  const result = listMarketingResources({ ...parsed.data, userId: req.authUser!.uid });
  res.status(200).json({ data: result.items, pagination: result.pagination });
});

marketingRouter.post(
  '/v1/marketing/resources',
  writeLimiter,
  validateBody(marketingResourceCreateSchema),
  (req: AuthRequest, res: Response) => {
    const input = req.body as MarketingResourceCreate;
    const result = createMarketingResource({ ...input, userId: req.authUser!.uid });
    res.status(201).json({ data: result });
  }
);

marketingRouter.get('/v1/marketing/resources/:resourceId', readLimiter, (req: AuthRequest, res: Response) => {
  const result = getMarketingResource({
    organizationId: organizationId(req.query.organizationId),
    userId: req.authUser!.uid,
    id: resourceId(req.params.resourceId),
  });
  res.status(200).json({ data: result });
});

marketingRouter.patch(
  '/v1/marketing/resources/:resourceId',
  writeLimiter,
  validateBody(marketingResourceUpdateSchema),
  (req: AuthRequest, res: Response) => {
    const body = req.body as MarketingResourceUpdate;
    const { organizationId: orgId, ...patch } = body;
    const result = updateMarketingResource({
      organizationId: orgId,
      userId: req.authUser!.uid,
      id: resourceId(req.params.resourceId),
      patch,
    });
    res.status(200).json({ data: result });
  }
);

marketingRouter.post('/v1/marketing/campaigns/:resourceId/transition', writeLimiter, (req: AuthRequest, res: Response) => {
  const orgId=organizationId(req.body?.organizationId);
  if(typeof req.body?.toStatus!=='string') throw new ValidationError('A target campaign status is required.');
  const result=transitionMarketingCampaign({organizationId:orgId,userId:req.authUser!.uid,id:resourceId(req.params.resourceId),toStatus:req.body.toStatus,note:typeof req.body.note==='string'?req.body.note.slice(0,500):undefined});
  res.status(200).json({data:result});
});
marketingRouter.post('/v1/marketing/campaigns/:resourceId/request-approval', writeLimiter, (req: AuthRequest, res: Response) => { const orgId=organizationId(req.body?.organizationId); const result=requestMarketingCampaignApproval({organizationId:orgId,userId:req.authUser!.uid,userEmail:req.authUser!.email,id:resourceId(req.params.resourceId)}); res.status(201).json({data:result}); });
marketingRouter.post('/v1/marketing/campaigns/:resourceId/duplicate', writeLimiter, (req: AuthRequest, res: Response) => {
  const orgId=organizationId(req.body?.organizationId);
  const result=duplicateMarketingCampaign({organizationId:orgId,userId:req.authUser!.uid,id:resourceId(req.params.resourceId)});
  res.status(201).json({data:result});
});

marketingRouter.delete('/v1/marketing/resources/:resourceId', writeLimiter, (req: AuthRequest, res: Response) => {
  deleteMarketingResource({
    organizationId: organizationId(req.query.organizationId),
    userId: req.authUser!.uid,
    id: resourceId(req.params.resourceId),
  });
  res.status(204).end();
});

marketingRouter.get('/v1/marketing/settings', readLimiter, (req: AuthRequest, res: Response) => {
  const data = getMarketingSettings({ organizationId: organizationId(req.query.organizationId), userId: req.authUser!.uid });
  res.status(200).json({ data });
});
marketingRouter.put(
  '/v1/marketing/settings',
  writeLimiter,
  validateBody(marketingSettingsInputSchema),
  (req: AuthRequest, res: Response) => {
    const body = req.body as MarketingSettingsInput & { organizationId: string };
    const { organizationId: orgId, ...value } = body;
    const data = saveMarketingSettings({ organizationId: orgId, userId: req.authUser!.uid, value });
    res.status(200).json({ data });
  }
);

marketingRouter.get('/v1/marketing/brand-profile', readLimiter, (req: AuthRequest, res: Response) => {
  const data = getMarketingBrandProfile({ organizationId: organizationId(req.query.organizationId), userId: req.authUser!.uid });
  res.status(200).json({ data });
});
marketingRouter.put(
  '/v1/marketing/brand-profile',
  writeLimiter,
  validateBody(marketingBrandProfileInputSchema),
  (req: AuthRequest, res: Response) => {
    const body = req.body as MarketingBrandProfileInput & { organizationId: string };
    const { organizationId: orgId, ...value } = body;
    const data = saveMarketingBrandProfile({ organizationId: orgId, userId: req.authUser!.uid, value });
    res.status(200).json({ data });
  }
);
