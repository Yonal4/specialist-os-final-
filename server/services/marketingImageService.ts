import { analyticsStore } from './analyticsStore.ts';
import { marketingStore } from './marketingStore.ts';
import { teamStore } from './teamStore.ts';
import { marketingImageJobStore, type MarketingImageJob } from './marketingImageJobs.ts';
import { marketingImageStorage } from './marketingImageStorage.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import { ForbiddenError, NotFoundError, QuotaExceededError, ServiceUnavailableError, ValidationError } from '../lib/errors.ts';
import { decodeValidatedBase64, sanitizeUploadFileName, validateMagicBytesForMime } from '../lib/uploads/fileSecurity.ts';
import { env } from '../config/env.ts';
import { marketingImageRequestSchema, type MarketingImageRequest } from '../lib/marketing/apiTypes.ts';
import { generateWithImageProvider, imageModelCapabilities, imageProviderAvailability, ImageProviderError, privacySafeSafetyIdentifier, type ImageProviderRequest, type ImageReference } from '../lib/marketing/imageProviders.ts';

const MAX_REFERENCE_BYTES=7*1024*1024;
const MAX_RESULT_BYTES=20*1024*1024;
const MAX_ACTIVE_JOBS=3;
const MAX_QUEUED_JOBS=16;
interface QueuedImageTask {job:MarketingImageJob;input:MarketingImageRequest;userId:string;references:ImageReference[];role:OrganizationRole}
const queue:QueuedImageTask[]=[];let activeJobs=0;
function requirePermission(org:string,user:string,permission:'marketing:view'|'marketing:manage'){
  assertValidTenantId(org,'organizationId');const access=teamStore.assertPermission(org,user,permission);
  if(access.organizationId!==org)throw new ForbiddenError('Marketing access is not available for this organization.');return access;
}
function audit(org:string,user:string,role:OrganizationRole,eventType:string,targetId:string,summary:string){
  analyticsStore.recordSecurityAudit({organizationId:org,category:'governance',eventType,severity:'low',actorUserId:user,actorRole:role,targetId,summary});
}
function validateCapabilities(input:MarketingImageRequest){
  const capability=imageModelCapabilities().find(item=>item.provider===input.provider&&item.model===input.model);
  if(!capability)throw new ValidationError('The selected image model is not supported by this provider.');
  if(!capability.aspectRatios.includes(input.aspectRatio)||!capability.resolutions.includes(input.resolution)||!capability.outputFormats.includes(input.outputFormat))throw new ValidationError('The selected image options are not supported by this model.');
  if(input.referenceImages.length>capability.maxReferenceImages)throw new ValidationError('Too many reference images for the selected model.');
}
function prepareReferences(input:MarketingImageRequest):ImageReference[]{
  let total=0;
  return input.referenceImages.map(image=>{
    const fileName=sanitizeUploadFileName(image.fileName),bytes=decodeValidatedBase64(image.base64Data);total+=bytes.length;
    if(total>MAX_REFERENCE_BYTES)throw new ValidationError('Combined reference images must be 7 MB or smaller.');
    validateMagicBytesForMime(image.mimeType,bytes);return {fileName,mimeType:image.mimeType,bytes};
  });
}
function isConfigured(provider:'openai'|'gemini'){return Boolean(provider==='openai'?env.OPENAI_API_KEY?.trim():env.GEMINI_API_KEY?.trim());}
function safeFailure(error:unknown):{code:string;message:string}{
  if(error instanceof ImageProviderError)return {code:error.providerCode,message:error.message};
  if(error instanceof ServiceUnavailableError)return {code:error.code,message:error.message};
  return {code:'IMAGE_GENERATION_FAILED',message:'Image generation failed. Review the selected options and try again.'};
}
function imageExtension(mime:string){if(mime==='image/png')return 'png';if(mime==='image/jpeg')return 'jpg';if(mime==='image/webp')return 'webp';throw new ValidationError('Unsupported generated image format.');}
async function processTask(task:QueuedImageTask):Promise<void>{
  const {job,input,userId}=task;marketingImageJobStore.update(job.organizationId,job.id,{status:'running'});
  try{
    const request:ImageProviderRequest={provider:input.provider,model:input.model,operation:input.operation,prompt:input.prompt,aspectRatio:input.aspectRatio,resolution:input.resolution,outputFormat:input.outputFormat,variationCount:input.variationCount,referenceImages:task.references,safetyIdentifier:privacySafeSafetyIdentifier(userId)};
    const result=await generateWithImageProvider(request),assetIds:string[]=[];
    for(const [index,image] of result.images.slice(0,input.variationCount).entries()){
      if(!image.bytes.length||image.bytes.length>MAX_RESULT_BYTES)continue;validateMagicBytesForMime(image.mimeType,image.bytes);
      const extension=imageExtension(image.mimeType),created=marketingStore.create({
        organizationId:job.organizationId,kind:'media_asset',name:'AI image '+(index+1)+' · '+new Date().toISOString().slice(0,10),
        summary:input.prompt.slice(0,1000),details:JSON.stringify({assetType:'generated_image',provider:input.provider,model:input.model,operation:input.operation,prompt:input.prompt,aspectRatio:input.aspectRatio,resolution:input.resolution,outputFormat:input.outputFormat,mimeType:image.mimeType,bytes:image.bytes.length,variationIndex:index+1,jobId:job.id,usage:result.usage,estimatedCostUsd:null,costStatus:'provider_did_not_report_cost',createdAt:new Date().toISOString()}),
        status:'active',tags:['generated-image','provider:'+input.provider,'model:'+input.model],referenceIds:[],actorUserId:userId,
      });
      try{marketingImageStorage.write(job.organizationId,created.id,extension,image.bytes);assetIds.push(created.id);}catch(error){marketingStore.delete(job.organizationId,created.id);throw error;}
    }
    if(!assetIds.length)throw new ImageProviderError('PROVIDER_NO_IMAGE','Image provider returned no valid image files.');
    marketingImageJobStore.update(job.organizationId,job.id,{status:'succeeded',completedCount:assetIds.length,assetIds,usage:result.usage,estimatedCostUsd:null,costStatus:'provider_did_not_report_cost',completedAt:new Date().toISOString()});
    audit(job.organizationId,userId,task.role,'marketing_image_generation_succeeded',job.id,'Generated '+assetIds.length+' Marketing image asset(s).');
  }catch(error){
    const safe=safeFailure(error);marketingImageJobStore.update(job.organizationId,job.id,{status:'failed',errorCode:safe.code,errorMessage:safe.message,completedAt:new Date().toISOString()});
    audit(job.organizationId,userId,task.role,'marketing_image_generation_failed',job.id,'Marketing image generation failed: '+safe.code);
  }
}
function runQueue(){while(activeJobs<MAX_ACTIVE_JOBS&&queue.length){const task=queue.shift()!;activeJobs++;void processTask(task).finally(()=>{activeJobs--;runQueue();});}}
export function getMarketingImageProviderConfiguration(params:{organizationId:string;userId:string}){
  requirePermission(params.organizationId,params.userId,'marketing:view');const availability=imageProviderAvailability();
  return {providers:Object.entries(availability).map(([id,value])=>({id,configured:value.configured,models:imageModelCapabilities().filter(model=>model.provider===id)}))};
}
export function createMarketingImageGeneration(params:{organizationId:string;userId:string;input:MarketingImageRequest}):MarketingImageJob{
  const access=requirePermission(params.organizationId,params.userId,'marketing:manage');
  const parsed=marketingImageRequestSchema.safeParse(params.input);
  if(!parsed.success)throw new ValidationError('Invalid image generation request.',parsed.error.issues.map(issue=>({path:issue.path.join('.'),message:issue.message})));
  const input=parsed.data;validateCapabilities(input);
  if(!isConfigured(input.provider))throw new ServiceUnavailableError(input.provider==='openai'?'OpenAI image generation is not configured on this server.':'Gemini image generation is not configured on this server.','IMAGE_PROVIDER_NOT_CONFIGURED');
  if(activeJobs>=MAX_ACTIVE_JOBS&&queue.length>=MAX_QUEUED_JOBS)throw new QuotaExceededError('The image generation queue is full. Try again shortly.');
  const references=prepareReferences(input);
  const job=marketingImageJobStore.create({organizationId:params.organizationId,createdBy:params.userId,provider:input.provider,model:input.model,operation:input.operation,aspectRatio:input.aspectRatio,resolution:input.resolution,outputFormat:input.outputFormat,requestedCount:input.variationCount});
  queue.push({job,input,userId:params.userId,references,role:access.effectiveRole});
  audit(params.organizationId,params.userId,access.effectiveRole,'marketing_image_generation_queued',job.id,'Queued a Marketing image generation job.');
  queueMicrotask(runQueue);return job;
}
export function getMarketingImageJob(params:{organizationId:string;userId:string;jobId:string}){
  requirePermission(params.organizationId,params.userId,'marketing:view');return marketingImageJobStore.get(params.organizationId,params.jobId);
}
function imageMetadata(details:string|undefined):{mimeType:string}|null{
  try{const value=JSON.parse(details||'{}');if(value.assetType!=='generated_image'||typeof value.mimeType!=='string')return null;return {mimeType:value.mimeType};}catch{return null;}
}
export function getMarketingGeneratedImage(params:{organizationId:string;userId:string;assetId:string}){
  requirePermission(params.organizationId,params.userId,'marketing:view');const asset=marketingStore.get(params.organizationId,params.assetId);
  if(asset.kind!=='media_asset'||!asset.tags.includes('generated-image'))throw new NotFoundError('Generated image asset was not found.');
  const metadata=imageMetadata(asset.details);if(!metadata)throw new NotFoundError('Generated image asset was not found.');
  const bytes=marketingImageStorage.read(params.organizationId,asset.id,imageExtension(metadata.mimeType));
  return {assetId:asset.id,mimeType:metadata.mimeType,base64Data:bytes.toString('base64')};
}
export function deleteMarketingGeneratedImage(orgId:string,assetId:string,details:string|undefined):void{
  const metadata=imageMetadata(details);if(metadata)marketingImageStorage.delete(orgId,assetId,imageExtension(metadata.mimeType));
}
