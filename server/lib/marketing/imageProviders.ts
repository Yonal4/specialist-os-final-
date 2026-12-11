import { createHash } from 'node:crypto';
import { env } from '../../config/env.ts';
import { ValidationError, ServiceUnavailableError } from '../errors.ts';
import { validateMagicBytesForMime } from '../uploads/fileSecurity.ts';
import type { MarketingImageProviderId, MarketingImageRequest } from './apiTypes.ts';

export interface ImageReference { fileName:string; mimeType:string; bytes:Buffer; }
export interface ImageProviderRequest extends Omit<MarketingImageRequest,'organizationId'|'referenceImages'> {
  referenceImages:ImageReference[];
  safetyIdentifier:string;
}
export interface ImageProviderOutput { bytes:Buffer; mimeType:string; }
export interface ImageProviderResult { images:ImageProviderOutput[]; usage:{inputTokens?:number;outputTokens?:number;totalTokens?:number}; }
export interface ImageModelCapabilities {
  provider:MarketingImageProviderId;
  model:string;
  aspectRatios:string[];
  resolutions:string[];
  outputFormats:string[];
  supportsTextToImage:boolean;
  supportsImageToImage:boolean;
  maxReferenceImages:number;
  supportsNativeVariations:boolean;
}
export class ImageProviderError extends Error {
  constructor(public readonly providerCode:string,message:string){super(message);this.name='ImageProviderError';}
}

const OPENAI_MODELS=['gpt-image-2.6-sunburst','gpt-image-2.6-flare'];
const GEMINI_MODELS=['gemini-nano-banana-3','gemini-3.1-flash-image'];
const COMMON_RATIOS=['1:1','16:9','9:16','4:3','3:4','3:2','2:3','4:5','5:4'];
export function imageModelCapabilities():ImageModelCapabilities[] {
  return [
    ...OPENAI_MODELS.map(model=>({provider:'openai' as const,model,aspectRatios:COMMON_RATIOS,resolutions:['1K','2K','4K'],outputFormats:['png','jpeg','webp'],supportsTextToImage:true,supportsImageToImage:true,maxReferenceImages:16,supportsNativeVariations:true})),
    ...GEMINI_MODELS.map(model=>({provider:'gemini' as const,model,aspectRatios:COMMON_RATIOS,resolutions:['1K','2K','4K'],outputFormats:['png','jpeg'],supportsTextToImage:true,supportsImageToImage:true,maxReferenceImages:14,supportsNativeVariations:false})),
  ];
}
export function imageProviderAvailability(){
  return {
    openai:{configured:Boolean(env.OPENAI_API_KEY?.trim()),models:OPENAI_MODELS},
    gemini:{configured:Boolean(env.GEMINI_API_KEY?.trim()),models:GEMINI_MODELS},
  };
}
function isRecord(value:unknown):value is Record<string,unknown>{return typeof value==='object'&&value!==null&&!Array.isArray(value);}
function readUsage(value:unknown):ImageProviderResult['usage']{
  if(!isRecord(value))return {};
  const input=Number(value.input_tokens??value.promptTokenCount??value.inputTokenCount);
  const output=Number(value.output_tokens??value.candidatesTokenCount??value.outputTokenCount);
  const total=Number(value.total_tokens??value.totalTokenCount);
  return {
    ...(Number.isFinite(input)&&input>=0?{inputTokens:input}:{}),
    ...(Number.isFinite(output)&&output>=0?{outputTokens:output}:{}),
    ...(Number.isFinite(total)&&total>=0?{totalTokens:total}:{}),
  };
}
function imageSize(ratio:string,resolution:string):string {
  const tables:Record<string,Record<string,string>>={
    '1:1':{'1K':'1024x1024','2K':'2048x2048','4K':'2880x2880'},
    '16:9':{'1K':'1536x864','2K':'2752x1536','4K':'3840x2160'},
    '9:16':{'1K':'864x1536','2K':'1536x2752','4K':'2160x3840'},
    '4:3':{'1K':'1152x864','2K':'2400x1792','4K':'3328x2496'},
    '3:4':{'1K':'864x1152','2K':'1792x2400','4K':'2496x3328'},
    '3:2':{'1K':'1536x1024','2K':'2528x1696','4K':'3520x2352'},
    '2:3':{'1K':'1024x1536','2K':'1696x2528','4K':'2352x3520'},
    '4:5':{'1K':'928x1152','2K':'1856x2304','4K':'2560x3200'},
    '5:4':{'1K':'1152x928','2K':'2304x1856','4K':'3200x2560'},
  };
  const value=tables[ratio]?.[resolution];
  if(!value)throw new ValidationError('This OpenAI model does not support the selected image dimensions.');
  return value;
}
async function parseResponse(response:Response,provider:MarketingImageProviderId):Promise<Record<string,unknown>>{
  if(!response.ok){
    const status=response.status;
    if(status===401||status===403)throw new ImageProviderError('PROVIDER_AUTH_FAILED',provider+' image provider authentication failed. Check its server-side API key and account access.');
    if(status===429)throw new ImageProviderError('PROVIDER_RATE_LIMITED',provider+' image provider rate limit reached. Try again later.');
    if(status>=500)throw new ImageProviderError('PROVIDER_UNAVAILABLE',provider+' image provider is temporarily unavailable.');
    throw new ImageProviderError('PROVIDER_REQUEST_REJECTED',provider+' image provider rejected the request. Check the selected model and generation options.');
  }
  const value:unknown=await response.json().catch(()=>null);
  if(!isRecord(value))throw new ImageProviderError('PROVIDER_INVALID_RESPONSE',provider+' image provider returned an invalid response.');
  return value;
}
async function providerFetch(url:string,init:RequestInit,provider:MarketingImageProviderId):Promise<Response>{
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),env.IMAGE_PROVIDER_TIMEOUT_MS);
  try{return await fetch(url,{...init,signal:controller.signal});}
  catch(error){
    if(controller.signal.aborted)throw new ImageProviderError('PROVIDER_TIMEOUT',provider+' image generation timed out.');
    throw new ImageProviderError('PROVIDER_NETWORK_ERROR',provider+' image provider could not be reached.');
  }finally{clearTimeout(timeout);}
}
function decodeImageData(value:unknown,mimeType:string):ImageProviderOutput{
  if(typeof value!=='string'||!value||value.length>32_000_000||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)){
    throw new ImageProviderError('PROVIDER_INVALID_IMAGE','Image provider response did not contain valid encoded image data.');
  }
  const bytes=Buffer.from(value,'base64');
  try{validateMagicBytesForMime(mimeType,bytes);}catch{throw new ImageProviderError('PROVIDER_INVALID_IMAGE','Image provider response did not contain a valid image.');}
  return {bytes,mimeType};
}
function openAiMime(format:string){return format==='jpeg'?'image/jpeg':format==='webp'?'image/webp':'image/png';}
function geminiMime(format:string){return format==='jpeg'?'image/jpeg':'image/png';}

async function callOpenAi(request:ImageProviderRequest):Promise<ImageProviderResult>{
  const key=env.OPENAI_API_KEY?.trim();
  if(!key)throw new ServiceUnavailableError('OpenAI image generation is not configured on this server.','IMAGE_PROVIDER_NOT_CONFIGURED');
  if(!OPENAI_MODELS.includes(request.model))throw new ValidationError('The selected model is not supported by the OpenAI image adapter.');
  const body:Record<string,unknown>={
    model:request.model,prompt:request.prompt,size:imageSize(request.aspectRatio,request.resolution),
    quality:'high',output_format:request.outputFormat,output_compression:request.outputFormat==='png'?undefined:90,
    n:request.variationCount,safety_identifier:request.safetyIdentifier,
  };
  let response:Response;
  if(request.referenceImages.length){
    const form=new FormData();
    for(const [name,value] of Object.entries(body))if(value!==undefined)form.set(name,String(value));
    for(const image of request.referenceImages){
      form.append('image[]',new Blob([new Uint8Array(image.bytes)],{type:image.mimeType}),image.fileName);
    }
    response=await providerFetch('https://api.openai.com/v1/images/edits',{method:'POST',headers:{Authorization:'Bearer '+key},body:form},'openai');
  }else{
    response=await providerFetch('https://api.openai.com/v1/images/generations',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)},'openai');
  }
  const payload=await parseResponse(response,'openai');
  const data=Array.isArray(payload.data)?payload.data:[];
  const mimeType=openAiMime(request.outputFormat);
  const images=data.flatMap(item=>isRecord(item)&&typeof item.b64_json==='string'?[decodeImageData(item.b64_json,mimeType)]:[]);
  if(!images.length)throw new ImageProviderError('PROVIDER_NO_IMAGE','OpenAI returned no image output.');
  return {images,usage:readUsage(payload.usage)};
}

function geminiImageBlocks(payload:Record<string,unknown>,mimeType:string):ImageProviderOutput[]{
  const direct=payload.output_image;
  if(isRecord(direct)&&typeof direct.data==='string')return [decodeImageData(direct.data,typeof direct.mime_type==='string'?direct.mime_type:mimeType)];
  const steps=Array.isArray(payload.steps)?payload.steps:[];
  const images:ImageProviderOutput[]=[];
  for(const step of steps){
    if(!isRecord(step)||step.type!=='model_output'||!Array.isArray(step.content))continue;
    for(const part of step.content)if(isRecord(part)&&part.type==='image'&&typeof part.data==='string')images.push(decodeImageData(part.data,typeof part.mime_type==='string'?part.mime_type:mimeType));
  }
  return images;
}
async function callGemini(request:ImageProviderRequest):Promise<ImageProviderResult>{
  const key=env.GEMINI_API_KEY?.trim();
  if(!key)throw new ServiceUnavailableError('Gemini image generation is not configured on this server.','IMAGE_PROVIDER_NOT_CONFIGURED');
  if(!GEMINI_MODELS.includes(request.model))throw new ValidationError('The selected model is not supported by the Gemini image adapter.');
  const mimeType=geminiMime(request.outputFormat);
  const images:ImageProviderOutput[]=[];let usage:ImageProviderResult['usage']={};
  for(let index=0;index<request.variationCount;index++){
    const input:Record<string,unknown>[]=[
      {type:'text',text:request.prompt},
      ...request.referenceImages.map(image=>({type:'image',mime_type:image.mimeType,data:image.bytes.toString('base64')})),
    ];
    const response=await providerFetch('https://generativelanguage.googleapis.com/v1beta/interactions',{
      method:'POST',
      headers:{'x-goog-api-key':key,'Content-Type':'application/json','Api-Revision':'2026-05-20'},
      body:JSON.stringify({model:request.model,input,response_format:{type:'image',mime_type:mimeType,aspect_ratio:request.aspectRatio,image_size:request.resolution}}),
    },'gemini');
    const payload=await parseResponse(response,'gemini');
    const output=geminiImageBlocks(payload,mimeType);
    if(!output.length)throw new ImageProviderError('PROVIDER_NO_IMAGE','Gemini returned no image output.');
    images.push(...output.slice(0,1));const nextUsage=readUsage(payload.usage??payload.usage_metadata??payload.usageMetadata);usage={...(usage.inputTokens!==undefined||nextUsage.inputTokens!==undefined?{inputTokens:(usage.inputTokens??0)+(nextUsage.inputTokens??0)}:{}),...(usage.outputTokens!==undefined||nextUsage.outputTokens!==undefined?{outputTokens:(usage.outputTokens??0)+(nextUsage.outputTokens??0)}:{}),...(usage.totalTokens!==undefined||nextUsage.totalTokens!==undefined?{totalTokens:(usage.totalTokens??0)+(nextUsage.totalTokens??0)}:{})};
  }
  return {images,usage};
}

export async function generateWithImageProvider(request:ImageProviderRequest):Promise<ImageProviderResult>{
  if(request.provider==='openai')return callOpenAi(request);
  if(request.provider==='gemini')return callGemini(request);
  throw new ValidationError('Unsupported image provider.');
}
export function privacySafeSafetyIdentifier(userId:string):string{return createHash('sha256').update(userId).digest('hex');}
