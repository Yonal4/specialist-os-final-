import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { NotFoundError, ValidationError } from '../lib/errors.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import type { MarketingVideoProviderId } from '../lib/marketing/apiTypes.ts';

export type MarketingVideoJobStatus='queued'|'running'|'succeeded'|'failed';
export interface MarketingVideoJob {
 id:string;organizationId:string;createdBy:string;provider:MarketingVideoProviderId;model:string;status:MarketingVideoJobStatus;
 idempotencyKey:string;requestFingerprint:string;allowFallback:boolean;fallbackFrom?:MarketingVideoProviderId;aspectRatio:string;durationSeconds:number;resolution:string;
 providerTaskId?:string;assetId?:string;usage:{inputTokens?:number;outputTokens?:number;totalTokens?:number};
 estimatedCostUsd:number|null;costStatus:'provider_did_not_report_cost'|'estimate_unavailable';
 retryCount:number;errorCode?:string;errorMessage?:string;createdAt:string;updatedAt:string;completedAt?:string;
}
interface Snapshot {jobs:MarketingVideoJob[]}
export class MarketingVideoJobStore {
 private jobs=new Map<string,MarketingVideoJob>();
 private readonly file=path.resolve(process.cwd(),'.data','marketing_video_jobs.json');
 constructor(private readonly persistenceEnabled=process.env.NODE_ENV!=='test'){
  if(!persistenceEnabled)return;
  try{if(!fs.existsSync(this.file))return;const parsed=JSON.parse(fs.readFileSync(this.file,'utf8')) as Partial<Snapshot>;
   for(const job of parsed.jobs||[]){if(job.status==='queued'||job.status==='running'){job.status='failed';job.errorCode='PROCESS_RESTARTED';job.errorMessage='Video processing stopped when the server restarted. Submit a new job.';job.completedAt=new Date().toISOString();job.updatedAt=job.completedAt;}this.jobs.set(this.key(job.organizationId,job.id),job);}
   this.persist();
  }catch{/* Corrupt job snapshots are non-authoritative and ignored. */}
 }
 private key(org:string,id:string){return org+'::'+id}
 private dedupeKey(org:string,user:string,key:string){return org+'::'+user+'::'+key}
 private persist(){if(!this.persistenceEnabled)return;fs.mkdirSync(path.dirname(this.file),{recursive:true});const temp=this.file+'.tmp';fs.writeFileSync(temp,JSON.stringify({jobs:Array.from(this.jobs.values()).slice(-1000)},null,2),'utf8');fs.renameSync(temp,this.file);}
 findByIdempotency(org:string,user:string,idempotencyKey:string):MarketingVideoJob|undefined{return Array.from(this.jobs.values()).find(job=>this.dedupeKey(job.organizationId,job.createdBy,job.idempotencyKey)===this.dedupeKey(org,user,idempotencyKey));}
 createOrGet(input:Omit<MarketingVideoJob,'id'|'status'|'usage'|'estimatedCostUsd'|'costStatus'|'retryCount'|'createdAt'|'updatedAt'>):{job:MarketingVideoJob;created:boolean}{
  assertValidTenantId(input.organizationId,'organizationId');
  const existing=Array.from(this.jobs.values()).find(job=>this.dedupeKey(job.organizationId,job.createdBy,job.idempotencyKey)===this.dedupeKey(input.organizationId,input.createdBy,input.idempotencyKey));
  if(existing){if(existing.requestFingerprint!==input.requestFingerprint)throw new ValidationError('This idempotency key was already used with different video settings.');return {job:existing,created:false};}
  const now=new Date().toISOString(),job:MarketingVideoJob={...input,id:'vidjob_'+generateSecureToken(12),status:'queued',usage:{},estimatedCostUsd:null,costStatus:'provider_did_not_report_cost',retryCount:0,createdAt:now,updatedAt:now};
  this.jobs.set(this.key(job.organizationId,job.id),job);this.persist();return {job,created:true};
 }
 get(org:string,id:string):MarketingVideoJob{assertValidTenantId(org,'organizationId');const job=this.jobs.get(this.key(org,id));if(!job)throw new NotFoundError('Video generation job was not found.');return job;}
 update(org:string,id:string,patch:Partial<MarketingVideoJob>):MarketingVideoJob{const previous=this.get(org,id),next={...previous,...patch,updatedAt:new Date().toISOString()};this.jobs.set(this.key(org,id),next);this.persist();return next;}
 clearForTesting(){if(this.persistenceEnabled)throw new Error('Test reset requires disabled persistence.');this.jobs.clear();}
}
export const marketingVideoJobStore=new MarketingVideoJobStore();
