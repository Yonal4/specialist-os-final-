import { createHash } from 'node:crypto';
import { analyticsStore } from './analyticsStore.ts';
import { marketingStore } from './marketingStore.ts';
import { teamStore } from './teamStore.ts';
import { marketingVideoJobStore, type MarketingVideoJob } from './marketingVideoJobs.ts';
import { marketingVideoStorage } from './marketingVideoStorage.ts';
import { assertValidTenantId, type OrganizationRole } from '../lib/tenant.ts';
import { ForbiddenError, NotFoundError, QuotaExceededError, ServiceUnavailableError, ValidationError } from '../lib/errors.ts';
import { decodeValidatedBase64, sanitizeUploadFileName, validateMagicBytesForMime } from '../lib/uploads/fileSecurity.ts';
import { env } from '../config/env.ts';
import { marketingVideoRequestSchema, type MarketingVideoRequest, type MarketingVideoProviderId } from '../lib/marketing/apiTypes.ts';
import { getMarketingVideoCapabilities, getMarketingVideoProvider, getMarketingVideoProviderConfiguration, privacySafeVideoSafetyIdentifier, selectFallbackVideoCapability, validateVideoCapabilities, validateProviderVideoUrl, VideoProviderError, type VideoProviderRequest, type VideoReference, type VideoTask } from '../lib/marketing/videoProviders.ts';

const MAX_REFERENCE_BYTES=7*1024*1024,MAX_VIDEO_BYTES=250*1024*1024,MAX_ACTIVE_JOBS=2,MAX_QUEUED_JOBS=8;
interface QueuedVideoTask {job:MarketingVideoJob;input:VideoProviderRequest;role:OrganizationRole}
const queue:QueuedVideoTask[]=[];let activeJobs=0;
function requirePermission(org:string,user:string,permission:'marketing:view'|'marketing:manage'){
 assertValidTenantId(org,'organizationId');const access=teamStore.assertPermission(org,user,permission);if(access.organizationId!==org)throw new ForbiddenError('Marketing access is not available for this organization.');return access;
}
function audit(org:string,user:string,role:OrganizationRole,eventType:string,id:string,summary:string){try{analyticsStore.recordSecurityAudit({organizationId:org,category:'governance',eventType,severity:'low',actorUserId:user,actorRole:role,targetId:id,summary});}catch{/* Audit storage failure must not misreport the provider result. */}}
function prepareReference(input:MarketingVideoRequest):VideoReference|undefined{
 if(!input.referenceImage)return undefined;
 const image=input.referenceImage,bytes=decodeValidatedBase64(image.base64Data);
 if(bytes.length>MAX_REFERENCE_BYTES)throw new ValidationError('Reference image must be 7 MB or smaller.');
 validateMagicBytesForMime(image.mimeType,bytes);
 return {fileName:sanitizeUploadFileName(image.fileName),mimeType:image.mimeType,bytes};
}
function safeFailure(error:unknown):{code:string;message:string}{
 if(error instanceof VideoProviderError)return {code:error.providerCode,message:error.message};
 if(error instanceof ServiceUnavailableError)return {code:error.code,message:error.message};
 return {code:'VIDEO_GENERATION_FAILED',message:'Video generation failed. Review the selected options and try again.'};
}
function publicJob(job:MarketingVideoJob){const {requestFingerprint,idempotencyKey,providerTaskId,...result}=job;return result;}
function sleep(ms:number){return new Promise(resolve=>setTimeout(resolve,ms));}
async function pollWithSafeRetries(input:QueuedVideoTask,provider:MarketingVideoRequest['provider'],model:string,providerTaskId:string):Promise<VideoTask>{
 let last:unknown;
 for(let attempt=0;attempt<3;attempt++){
  try{return await getMarketingVideoProvider(provider).poll(providerTaskId,model);}
  catch(error){last=error;if(!(error instanceof VideoProviderError)||!error.retryable||attempt===2)throw error;
   const current=marketingVideoJobStore.get(input.job.organizationId,input.job.id);marketingVideoJobStore.update(input.job.organizationId,input.job.id,{retryCount:current.retryCount+1});await sleep(750*(attempt+1));}
 }
 throw last;
}

async function downloadWithSafeRetries(provider:MarketingVideoRequest['provider'],videoUrl:string,job:MarketingVideoJob):Promise<Buffer>{
 let last:unknown;
 for(let attempt=0;attempt<3;attempt++){
  try{return await getMarketingVideoProvider(provider).download(videoUrl,MAX_VIDEO_BYTES);}
  catch(error){last=error;if(!(error instanceof VideoProviderError)||!error.retryable||attempt===2)throw error;
   const current=marketingVideoJobStore.get(job.organizationId,job.id);marketingVideoJobStore.update(job.organizationId,job.id,{retryCount:current.retryCount+1});await sleep(1000*(attempt+1));}
 }
 throw last;
}
async function processTask(task:QueuedVideoTask):Promise<void>{
 const {job,input,role}=task;marketingVideoJobStore.update(job.organizationId,job.id,{status:'running'});
 try{
  let selectedProvider=job.provider,selectedModel=job.model,selectedInput=input;
  let submitted:VideoTask;
  // Never retry a submission whose outcome is uncertain; a timed-out POST may already be accepted.
  try{submitted=await getMarketingVideoProvider(selectedProvider).submit(selectedInput);}
  catch(error){
   if(!(input.allowFallback&&error instanceof VideoProviderError&&error.providerCode==='PROVIDER_REJECTED'))throw error;
   const alternative=selectFallbackVideoCapability(input);
   if(!alternative)throw error;
   selectedProvider=alternative.provider;selectedModel=alternative.model;selectedInput={...input,provider:selectedProvider,model:selectedModel};
   validateVideoCapabilities(selectedInput);
   marketingVideoJobStore.update(job.organizationId,job.id,{provider:selectedProvider,model:selectedModel,fallbackFrom:job.provider});
   submitted=await getMarketingVideoProvider(selectedProvider).submit(selectedInput);
  }
  marketingVideoJobStore.update(job.organizationId,job.id,{provider:selectedProvider,model:selectedModel,providerTaskId:submitted.providerTaskId});
  const deadline=Date.now()+env.MARKETING_VIDEO_TIMEOUT_MS;let interval=4000;let result:VideoTask;
  for(;;){
   if(Date.now()>=deadline)throw new VideoProviderError('PROVIDER_POLL_TIMEOUT','The provider task did not finish before the configured timeout.');
   await sleep(interval);result=await pollWithSafeRetries(task,selectedProvider,selectedModel,submitted.providerTaskId);
   if(result.status==='succeeded')break;
   if(result.status==='failed')throw new VideoProviderError(result.errorCode||'PROVIDER_FAILED',(selectedProvider==='google_veo'?'Google Cloud Veo':'Seedance')+' could not generate the requested video.');
   interval=Math.min(12000,Math.round(interval*1.35));
  }
  if(!result!.videoUrl||!validateProviderVideoUrl(selectedProvider,result!.videoUrl))throw new VideoProviderError('PROVIDER_INVALID_OUTPUT','Seedance returned an invalid video URL.');
  const bytes=await downloadWithSafeRetries(selectedProvider,result!.videoUrl,job);
  const created=marketingStore.create({organizationId:job.organizationId,kind:'media_asset',name:'AI video '+new Date().toISOString().slice(0,10),summary:input.prompt.slice(0,1000),details:JSON.stringify({assetType:'generated_video',provider:selectedProvider,model:selectedModel,fallbackFrom:selectedProvider!==job.provider?job.provider:undefined,prompt:input.prompt,aspectRatio:job.aspectRatio,durationSeconds:job.durationSeconds,resolution:job.resolution,mimeType:'video/mp4',bytes:bytes.length,providerTaskId:submitted.providerTaskId,usage:result!.usage,estimatedCostUsd:null,costStatus:'provider_did_not_report_cost',createdAt:new Date().toISOString()}),status:'active',tags:['generated-video','provider:'+selectedProvider,'model:'+selectedModel],referenceIds:[],actorUserId:job.createdBy});
  try{marketingVideoStorage.write(job.organizationId,created.id,bytes);}catch(error){marketingStore.delete(job.organizationId,created.id);throw error;}
  marketingVideoJobStore.update(job.organizationId,job.id,{status:'succeeded',assetId:created.id,usage:result!.usage||{},estimatedCostUsd:null,costStatus:'provider_did_not_report_cost',completedAt:new Date().toISOString()});
  audit(job.organizationId,job.createdBy,role,'marketing_video_generation_succeeded',job.id,'Generated a Marketing video asset.');
 }catch(error){const failure=safeFailure(error);marketingVideoJobStore.update(job.organizationId,job.id,{status:'failed',errorCode:failure.code,errorMessage:failure.message,completedAt:new Date().toISOString()});audit(job.organizationId,job.createdBy,role,'marketing_video_generation_failed',job.id,'Marketing video generation failed: '+failure.code);}
}
function runQueue(){while(activeJobs<MAX_ACTIVE_JOBS&&queue.length){const task=queue.shift()!;activeJobs++;void processTask(task).finally(()=>{activeJobs--;runQueue();});}}
export function createMarketingVideoGeneration(params:{organizationId:string;userId:string;input:MarketingVideoRequest}){
 const access=requirePermission(params.organizationId,params.userId,'marketing:manage');
 const parsed=marketingVideoRequestSchema.safeParse(params.input);
 if(!parsed.success)throw new ValidationError('Invalid video generation request.',parsed.error.issues.map(issue=>({path:issue.path.join('.'),message:issue.message})));
 const input=parsed.data;
 if(input.organizationId!==params.organizationId)throw new ForbiddenError('Marketing access is not available for this organization.');
 const referenceImage=prepareReference(input);
 const providerInput:VideoProviderRequest={organizationId:input.organizationId,provider:input.provider,model:input.model,prompt:input.prompt,aspectRatio:input.aspectRatio,durationSeconds:input.durationSeconds,resolution:input.resolution,referenceImage,safetyIdentifier:privacySafeVideoSafetyIdentifier(params.userId),idempotencyKey:input.idempotencyKey,allowFallback:input.allowFallback};
 validateVideoCapabilities(providerInput);
 const requestFingerprint=createHash('sha256').update(JSON.stringify({...input,referenceImage:referenceImage?{mimeType:referenceImage.mimeType,bytes:referenceImage.bytes.toString('base64')}:undefined})).digest('hex');
 const existing=marketingVideoJobStore.findByIdempotency(input.organizationId,params.userId,input.idempotencyKey);
 if(existing){if(existing.requestFingerprint!==requestFingerprint)throw new ValidationError('This idempotency key was already used with different video settings.');return publicJob(existing);}
 let plannedInput=providerInput,plannedProvider=input.provider,plannedModel=input.model,fallbackFrom:MarketingVideoProviderId|undefined;
 const configured=getMarketingVideoProviderConfiguration().find(provider=>provider.id===plannedProvider)?.configured;
 if(!configured){
  const alternative=input.allowFallback?selectFallbackVideoCapability(providerInput):undefined;
  if(!alternative)throw new ServiceUnavailableError('The selected video provider is not configured on this server.','VIDEO_PROVIDER_NOT_CONFIGURED');
  plannedProvider=alternative.provider;plannedModel=alternative.model;fallbackFrom=input.provider;plannedInput={...providerInput,provider:plannedProvider,model:plannedModel};
  validateVideoCapabilities(plannedInput);
 }
 if(activeJobs>=MAX_ACTIVE_JOBS&&queue.length>=MAX_QUEUED_JOBS)throw new QuotaExceededError('The video generation queue is full. Try again shortly.');
 const {job,created}=marketingVideoJobStore.createOrGet({organizationId:input.organizationId,createdBy:params.userId,provider:plannedProvider,model:plannedModel,idempotencyKey:input.idempotencyKey,requestFingerprint,allowFallback:input.allowFallback,...(fallbackFrom?{fallbackFrom}:{}),aspectRatio:input.aspectRatio,durationSeconds:input.durationSeconds,resolution:input.resolution});
 if(created){queue.push({job,input:plannedInput,role:access.effectiveRole});audit(input.organizationId,params.userId,access.effectiveRole,'marketing_video_generation_queued',job.id,'Queued a Marketing video generation job.');queueMicrotask(runQueue);}
 return publicJob(job);
}
export function getMarketingVideoProviderStatus(params:{organizationId:string;userId:string}){requirePermission(params.organizationId,params.userId,'marketing:view');return getMarketingVideoProviderConfiguration();}
export function getMarketingVideoJob(params:{organizationId:string;userId:string;jobId:string}){requirePermission(params.organizationId,params.userId,'marketing:view');return publicJob(marketingVideoJobStore.get(params.organizationId,params.jobId));}
function isVideoAsset(asset:{kind:string;tags:string[];details?:string}):boolean{if(asset.kind!=='media_asset'||!asset.tags.includes('generated-video'))return false;try{return JSON.parse(asset.details||'{}').assetType==='generated_video';}catch{return false;}}
export function getMarketingGeneratedVideoStream(params:{organizationId:string;userId:string;assetId:string}){
 requirePermission(params.organizationId,params.userId,'marketing:view');const asset=marketingStore.get(params.organizationId,params.assetId);if(!isVideoAsset(asset))throw new NotFoundError('Generated video asset was not found.');
 return {stream:marketingVideoStorage.readStream(params.organizationId,asset.id),fileName:asset.id+'.mp4'};
}
export function deleteMarketingGeneratedVideo(orgId:string,assetId:string,details:string|undefined){
 let metadata:unknown;try{metadata=JSON.parse(details||'{}');}catch{return;}
 if(typeof metadata==='object'&&metadata!==null&&(metadata as {assetType?:unknown}).assetType==='generated_video')marketingVideoStorage.delete(orgId,assetId);
}
export function getSupportedMarketingVideoModels(){return getMarketingVideoCapabilities();}
