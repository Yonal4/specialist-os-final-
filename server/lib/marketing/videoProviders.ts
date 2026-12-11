import { createHash, createSign } from 'node:crypto';
import { env } from '../../config/env.ts';
import { ServiceUnavailableError, ValidationError } from '../errors.ts';
import type { MarketingVideoProviderId, MarketingVideoRequest } from './apiTypes.ts';

export interface VideoCapabilities {
 provider:MarketingVideoProviderId;model:string;aspectRatios:string[];durations:number[];resolutions:string[];referenceMimeTypes:string[];
 textToVideo:boolean;imageToVideo:boolean;maxVariations:number;
}
export interface VideoReference {fileName:string;mimeType:string;bytes:Buffer}
export interface VideoProviderRequest extends Omit<MarketingVideoRequest,'referenceImage'> {
 referenceImage?:VideoReference;safetyIdentifier:string;
}
export interface VideoTask {providerTaskId:string;status:'queued'|'running'|'succeeded'|'failed';videoUrl?:string;usage?:{inputTokens?:number;outputTokens?:number;totalTokens?:number};errorCode?:string}
export class VideoProviderError extends Error {
 constructor(public readonly providerCode:string,message:string,public readonly retryable=false){super(message);this.name='VideoProviderError';}
}
const MODELS:VideoCapabilities[]=[
 {provider:'byteplus_seedance',model:'dreamina-seedance-2-5-260628',aspectRatios:['16:9','4:3','1:1','3:4','9:16','21:9'],durations:Array.from({length:27},(_,i)=>i+4),resolutions:['480p','720p','1080p','4k'],referenceMimeTypes:['image/png','image/jpeg','image/webp'],textToVideo:true,imageToVideo:true,maxVariations:1},
 {provider:'byteplus_seedance',model:'dreamina-seedance-2-5-flash-261115',aspectRatios:['16:9','4:3','1:1','3:4','9:16','21:9'],durations:Array.from({length:12},(_,i)=>i+4),resolutions:['480p','720p'],referenceMimeTypes:['image/png','image/jpeg','image/webp'],textToVideo:true,imageToVideo:true,maxVariations:1},
 {provider:'google_veo',model:'veo-3.1-generate-001',aspectRatios:['16:9','9:16'],durations:[4,6,8],resolutions:['720p','1080p','4k'],referenceMimeTypes:['image/png','image/jpeg'],textToVideo:true,imageToVideo:true,maxVariations:1},
 {provider:'google_veo',model:'veo-3.1-fast-generate-001',aspectRatios:['16:9','9:16'],durations:[4,6,8],resolutions:['720p','1080p'],referenceMimeTypes:['image/png','image/jpeg'],textToVideo:true,imageToVideo:true,maxVariations:1},
];
const BYTEPLUS_BASE='https://ark.ap-southeast.bytepluses.com/api/v3';
function isRecord(value:unknown):value is Record<string,unknown>{return typeof value==='object'&&value!==null&&!Array.isArray(value);}
async function jsonResponse(response:Response,provider:string):Promise<Record<string,unknown>>{
 if(!response.ok){
  const retryable=response.status===408||response.status===429||response.status>=500;
  if(retryable)throw new VideoProviderError('PROVIDER_TEMPORARY',provider+' is temporarily unavailable.',true);
  throw new VideoProviderError('PROVIDER_REJECTED',provider+' rejected the video request.');
 }
 let payload:unknown;try{payload=await response.json();}catch{throw new VideoProviderError('PROVIDER_INVALID_RESPONSE',provider+' returned an invalid response.');}
 if(!isRecord(payload))throw new VideoProviderError('PROVIDER_INVALID_RESPONSE',provider+' returned an invalid response.');
 return payload;
}
async function request(url:string,init:RequestInit,provider:string,timeoutMs=30000):Promise<Response>{
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{return await fetch(url,{...init,signal:controller.signal});}
 catch{if(controller.signal.aborted)throw new VideoProviderError('PROVIDER_TIMEOUT',provider+' request timed out.',true);throw new VideoProviderError('PROVIDER_NETWORK',provider+' could not be reached.',true);}
 finally{clearTimeout(timer);}
}
function readUsage(value:unknown):VideoTask['usage']|undefined{
 if(!isRecord(value))return undefined;
 const output=Number(value.completion_tokens??value.output_tokens),input=Number(value.prompt_tokens??value.input_tokens),total=Number(value.total_tokens);
 const result={...(Number.isFinite(input)&&input>=0?{inputTokens:input}:{}),...(Number.isFinite(output)&&output>=0?{outputTokens:output}:{}),...(Number.isFinite(total)&&total>=0?{totalTokens:total}:{})};
 return Object.keys(result).length?result:undefined;
}
function isGoogleConfigured(){
 if(!env.GOOGLE_CLOUD_PROJECT?.trim()||!env.GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON?.trim()||!env.GOOGLE_CLOUD_VIDEO_STORAGE_URI?.trim())return false;
 try{const account=JSON.parse(env.GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON);return typeof account.client_email==='string'&&typeof account.private_key==='string'&&/^gs:\/\/[a-z0-9][a-z0-9._-]{1,220}(?:\/[A-Za-z0-9._~/-]*)?$/i.test(env.GOOGLE_CLOUD_VIDEO_STORAGE_URI);}
 catch{return false;}
}
export function getMarketingVideoCapabilities():VideoCapabilities[]{return MODELS.map(model=>({...model,aspectRatios:[...model.aspectRatios],durations:[...model.durations],resolutions:[...model.resolutions],referenceMimeTypes:[...model.referenceMimeTypes]}));}
export function getMarketingVideoProviderConfiguration(){
 return [
  {id:'byteplus_seedance' as const,configured:Boolean(env.BYTEPLUS_ARK_API_KEY?.trim()),models:MODELS.filter(item=>item.provider==='byteplus_seedance')},
  {id:'google_veo' as const,configured:isGoogleConfigured(),models:MODELS.filter(item=>item.provider==='google_veo')},
 ];
}
function bytePlusHeaders(){const key=env.BYTEPLUS_ARK_API_KEY?.trim();if(!key)throw new ServiceUnavailableError('Seedance is not configured on this server.','VIDEO_PROVIDER_NOT_CONFIGURED');return {Authorization:'Bearer '+key,'Content-Type':'application/json'};}
let cachedGoogleToken='';let cachedGoogleTokenExpiresAt=0;
function decodeServiceAccount():{client_email:string;private_key:string}{
 try{const value=JSON.parse(env.GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON||'');if(typeof value.client_email!=='string'||typeof value.private_key!=='string')throw new Error();return value;}
 catch{throw new ServiceUnavailableError('Google Cloud video credentials are invalid.','VIDEO_PROVIDER_NOT_CONFIGURED');}
}
async function googleToken():Promise<string>{
 if(cachedGoogleToken&&cachedGoogleTokenExpiresAt>Date.now()+60000)return cachedGoogleToken;
 const account=decodeServiceAccount(),now=Math.floor(Date.now()/1000);
 const header=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT'})).toString('base64url');
 const claim=Buffer.from(JSON.stringify({iss:account.client_email,scope:'https://www.googleapis.com/auth/cloud-platform',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600})).toString('base64url');
 const unsigned=header+'.'+claim,signer=createSign('RSA-SHA256');signer.update(unsigned);signer.end();
 const assertion=unsigned+'.'+signer.sign(account.private_key).toString('base64url');
 const response=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}).toString()},'Google Cloud',20000);
 const token=await jsonResponse(response,'Google Cloud');
 if(typeof token.access_token!=='string'||!Number.isFinite(Number(token.expires_in)))throw new VideoProviderError('GOOGLE_AUTH_FAILED','Google Cloud authentication failed.');
 cachedGoogleToken=token.access_token;cachedGoogleTokenExpiresAt=Date.now()+Number(token.expires_in)*1000;return cachedGoogleToken;
}
function googleLocation(){return env.GOOGLE_CLOUD_LOCATION||'us-central1';}
function googleProject(){return encodeURIComponent(env.GOOGLE_CLOUD_PROJECT||'');}
function googleApiRoot(model:string){return 'https://'+googleLocation()+'-aiplatform.googleapis.com/v1/projects/'+googleProject()+'/locations/'+googleLocation()+'/publishers/google/models/'+encodeURIComponent(model);}
function isGoogleOutputUri(value:string):boolean {
 const configured=env.GOOGLE_CLOUD_VIDEO_STORAGE_URI?.replace(/\/+$/,'');
 if(!configured||!configured.startsWith('gs://'))return false;
 const suffix=value.startsWith(configured+'/')?value.slice(configured.length+1):'';
 try{return Boolean(suffix&&suffix.split('/').every(part=>{const decoded=decodeURIComponent(part);return decoded&&decoded!=='.'&&decoded!=='..'&&!decoded.includes('/')&&!decoded.includes('\\');}));}catch{return false;}
}
function googleOutputUri(taskKey:string){const base=env.GOOGLE_CLOUD_VIDEO_STORAGE_URI!.replace(/\/+$/,'');if(!base.startsWith('gs://'))throw new ServiceUnavailableError('Google Cloud video output storage must be a gs:// URI.','VIDEO_PROVIDER_NOT_CONFIGURED');return base+'/'+taskKey;}
interface MarketingVideoProviderAdapter {
 readonly id:MarketingVideoProviderId;
 submit(input:VideoProviderRequest):Promise<VideoTask>;
 poll(providerTaskId:string,model:string):Promise<VideoTask>;
 download(videoUrl:string,maxBytes:number):Promise<Buffer>;
}
class BytePlusSeedanceAdapter implements MarketingVideoProviderAdapter {
 readonly id='byteplus_seedance' as const;
 async submit(input:VideoProviderRequest):Promise<VideoTask>{
  const capability=MODELS.find(item=>item.provider===this.id&&item.model===input.model);
  if(!capability||!capability.aspectRatios.includes(input.aspectRatio)||!capability.durations.includes(input.durationSeconds)||!capability.resolutions.includes(input.resolution))throw new ValidationError('The selected Seedance model does not support these video settings.');
  const content:Record<string,unknown>[]=[{type:'text',text:input.prompt}];
  if(input.referenceImage)content.push({type:'image_url',image_url:{url:'data:'+input.referenceImage.mimeType+';base64,'+input.referenceImage.bytes.toString('base64')}});
  const body={model:input.model,content,ratio:input.aspectRatio,duration:input.durationSeconds,resolution:input.resolution,watermark:true,safety_identifier:input.safetyIdentifier};
  const response=await request(BYTEPLUS_BASE+'/contents/generations/tasks',{method:'POST',headers:bytePlusHeaders(),body:JSON.stringify(body)},'Seedance',60000);
  const result=await jsonResponse(response,'Seedance');
  if(typeof result.id!=='string'||!result.id)throw new VideoProviderError('PROVIDER_INVALID_RESPONSE','Seedance did not return a task ID.');
  return {providerTaskId:result.id,status:'queued'};
 }
 async poll(providerTaskId:string):Promise<VideoTask>{
  const response=await request(BYTEPLUS_BASE+'/contents/generations/tasks/'+encodeURIComponent(providerTaskId),{method:'GET',headers:bytePlusHeaders()},'Seedance');
  const result=await jsonResponse(response,'Seedance'),status=String(result.status||'').toLowerCase();
  if(['queued','pending','created'].includes(status))return {providerTaskId,status:'queued'};
  if(['running','processing'].includes(status))return {providerTaskId,status:'running'};
  if(status==='succeeded'||status==='success'){const content=isRecord(result.content)?result.content:{};if(typeof content.video_url!=='string')throw new VideoProviderError('PROVIDER_INVALID_RESPONSE','Seedance completed without a video URL.');return {providerTaskId,status:'succeeded',videoUrl:content.video_url,usage:readUsage(result.usage)};}
  if(['failed','cancelled','expired'].includes(status)){const error=isRecord(result.error)?result.error:{};return {providerTaskId,status:'failed',errorCode:typeof error.code==='string'?'PROVIDER_FAILED':'PROVIDER_FAILED'};}
  throw new VideoProviderError('PROVIDER_INVALID_RESPONSE','Seedance returned an unknown task status.');
 }
 async download(videoUrl:string,maxBytes:number):Promise<Buffer>{
  let current:URL;try{current=new URL(videoUrl);}catch{throw new VideoProviderError('PROVIDER_INVALID_OUTPUT','Seedance returned an invalid video link.');}
  for(let redirect=0;redirect<=3;redirect++){
   if(current.protocol!=='https:'||current.username||current.password||!/^ark-content-generation-[a-z0-9-]+\.tos-ap-southeast-1\.volces\.com$/i.test(current.hostname))throw new VideoProviderError('PROVIDER_INVALID_OUTPUT','Seedance returned a video link outside the approved storage domain.');
   const bytes=await downloadResponse(current.toString(),undefined,maxBytes,'Seedance');
   return bytes;
  }
  throw new VideoProviderError('PROVIDER_REDIRECT_LIMIT','Seedance output redirected too many times.');
 }
}
class GoogleVeoAdapter implements MarketingVideoProviderAdapter {
 readonly id='google_veo' as const;
 async submit(input:VideoProviderRequest):Promise<VideoTask>{
  const capability=MODELS.find(item=>item.provider===this.id&&item.model===input.model);
  if(!capability||!capability.aspectRatios.includes(input.aspectRatio)||!capability.durations.includes(input.durationSeconds)||!capability.resolutions.includes(input.resolution))throw new ValidationError('The selected Veo model does not support these video settings.');
  const token=await googleToken(),uri=googleOutputUri(input.organizationId+'/'+input.idempotencyKey);
  const instance:Record<string,unknown>={prompt:input.prompt};
  if(input.referenceImage)instance.image={bytesBase64Encoded:input.referenceImage.bytes.toString('base64'),mimeType:input.referenceImage.mimeType};
  const parameters={aspectRatio:input.aspectRatio,durationSeconds:input.durationSeconds,resolution:input.resolution,storageUri:uri,sampleCount:1};
  const response=await request(googleApiRoot(input.model)+':predictLongRunning',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({instances:[instance],parameters})},'Google Cloud',60000);
  const result=await jsonResponse(response,'Google Cloud');
  if(typeof result.name!=='string'||!result.name)throw new VideoProviderError('PROVIDER_INVALID_RESPONSE','Google Cloud did not return an operation ID.');
  return {providerTaskId:result.name,status:'queued'};
 }
 async poll(providerTaskId:string,model:string):Promise<VideoTask>{
  const token=await googleToken();
  const response=await request(googleApiRoot(model)+':fetchPredictOperation',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({operationName:providerTaskId})},'Google Cloud');
  const result=await jsonResponse(response,'Google Cloud');
  if(result.done!==true)return {providerTaskId,status:'running'};
  if(result.error) return {providerTaskId,status:'failed',errorCode:'PROVIDER_FAILED'};
  const responseBody=isRecord(result.response)?result.response:{},videos=Array.isArray(responseBody.videos)?responseBody.videos:[];
  const video=videos[0];if(!isRecord(video)||typeof video.gcsUri!=='string')throw new VideoProviderError('PROVIDER_INVALID_RESPONSE','Google Cloud completed without a video output URI.');
  return {providerTaskId,status:'succeeded',videoUrl:video.gcsUri};
 }
 async download(videoUrl:string,maxBytes:number):Promise<Buffer>{
  let uri:URL;try{uri=new URL(videoUrl);}catch{throw new VideoProviderError('PROVIDER_INVALID_OUTPUT','Google Cloud returned an invalid video URI.');}
  if(uri.protocol==='gs:'&&isGoogleOutputUri(videoUrl){
   const parts=uri.pathname.replace(/^\//,'').split('/').map(part=>decodeURIComponent(part)),bucket=uri.hostname,object=parts.join('/');
   if(!/^[a-z0-9][a-z0-9._-]{1,220}$/i.test(bucket)||!object||parts.some(part=>!part||part==='.'||part==='..'||part.includes('/')||part.includes('\\')))throw new VideoProviderError('PROVIDER_INVALID_OUTPUT','Google Cloud returned an invalid storage URI.');
   const token=await googleToken(),media='https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(bucket)+'/o/'+object.split('/').map(encodeURIComponent).join('/')+'?alt=media';
   return downloadResponse(media,token,maxBytes,'Google Cloud');
  }
  throw new VideoProviderError('PROVIDER_INVALID_OUTPUT','Google Cloud returned an unapproved storage URI.');
 }
}
async function downloadResponse(initialUrl:string,token:string|undefined,maxBytes:number,label:string):Promise<Buffer>{
 let current=new URL(initialUrl);
 for(let redirect=0;redirect<=3;redirect++){
  const allowed=label==='Seedance'?/^ark-content-generation-[a-z0-9-]+\.tos-ap-southeast-1\.volces\.com$/i.test(current.hostname):current.hostname==='storage.googleapis.com';
  if(current.protocol!=='https:'||!allowed||current.username||current.password)throw new VideoProviderError('PROVIDER_INVALID_OUTPUT',label+' returned an unapproved output URL.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),120000);
  try{
   const response=await fetch(current,{redirect:'manual',headers:token?{Authorization:'Bearer '+token}:{},signal:controller.signal});
   if([301,302,303,307,308].includes(response.status)){const location=response.headers.get('location');if(!location)throw new VideoProviderError('PROVIDER_DOWNLOAD_FAILED',label+' output redirected without a location.');current=new URL(location,current);continue;}
   if(!response.ok)throw new VideoProviderError('PROVIDER_DOWNLOAD_FAILED',label+' video could not be downloaded.',response.status>=500||response.status===429);
   const length=Number(response.headers.get('content-length')||0);if(length>maxBytes)throw new VideoProviderError('VIDEO_TOO_LARGE','The generated video exceeds the storage limit.');
   if(!response.body)throw new VideoProviderError('PROVIDER_INVALID_OUTPUT',label+' returned an empty video.');
   const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
   for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>maxBytes){await reader.cancel();throw new VideoProviderError('VIDEO_TOO_LARGE','The generated video exceeds the storage limit.');}chunks.push(part.value);}
   const bytes=Buffer.concat(chunks.map(part=>Buffer.from(part)));if(bytes.length<12||bytes.toString('ascii',4,8)!=='ftyp')throw new VideoProviderError('PROVIDER_INVALID_OUTPUT',label+' did not return a valid MP4 video.');return bytes;
  }catch(error){if(error instanceof VideoProviderError)throw error;if(controller.signal.aborted)throw new VideoProviderError('PROVIDER_DOWNLOAD_TIMEOUT',label+' video download timed out.',true);throw new VideoProviderError('PROVIDER_DOWNLOAD_FAILED',label+' video could not be downloaded.',true);}
  finally{clearTimeout(timer);}
 }
 throw new VideoProviderError('PROVIDER_REDIRECT_LIMIT',label+' output redirected too many times.');
}
const adapters:Record<MarketingVideoProviderId,MarketingVideoProviderAdapter>={byteplus_seedance:new BytePlusSeedanceAdapter(),google_veo:new GoogleVeoAdapter()};
export function getMarketingVideoProvider(id:MarketingVideoProviderId){return adapters[id];}
export function privacySafeVideoSafetyIdentifier(userId:string){return createHash('sha256').update(userId).digest('hex');}
export function validateVideoCapabilities(input:VideoProviderRequest):void{
 const capability=MODELS.find(item=>item.provider===input.provider&&item.model===input.model);
 if(!capability)throw new ValidationError('The selected video model is not supported.');
 if(!capability.aspectRatios.includes(input.aspectRatio)||!capability.durations.includes(input.durationSeconds)||!capability.resolutions.includes(input.resolution))throw new ValidationError('The selected video settings are not supported by this model.');
 if(input.referenceImage&&!capability.referenceMimeTypes.includes(input.referenceImage.mimeType))throw new ValidationError('The selected video model does not support this reference image format.');
}
export function supportsVideoFallback(input:VideoProviderRequest,alternative:VideoCapabilities):boolean{
 return alternative.provider!==input.provider&&alternative.textToVideo&&(!input.referenceImage||alternative.imageToVideo&&alternative.referenceMimeTypes.includes(input.referenceImage.mimeType))&&alternative.aspectRatios.includes(input.aspectRatio)&&alternative.durations.includes(input.durationSeconds)&&alternative.resolutions.includes(input.resolution);
}
export function selectFallbackVideoCapability(input:VideoProviderRequest){
 return MODELS.find(item=>Boolean(getMarketingVideoProviderConfiguration().find(provider=>provider.id===item.provider)?.configured)&&supportsVideoFallback(input,item));
}
export function validateProviderVideoUrl(provider:MarketingVideoProviderId,value:string):boolean{
 try{const url=new URL(value);if(url.username||url.password)return false;if(provider==='byteplus_seedance')return url.protocol==='https:'&&(!url.port||url.port==='443')&&/^ark-content-generation-[a-z0-9-]+\.tos-ap-southeast-1\.volces\.com$/i.test(url.hostname);return url.protocol==='gs:'&&isGoogleOutputUri(value);}catch{return false;}
}
