import fs from 'node:fs';
import path from 'node:path';
import { generateSecureToken } from '../lib/crypto.ts';
import { NotFoundError } from '../lib/errors.ts';
import { assertValidTenantId } from '../lib/tenant.ts';
import type { MarketingImageProviderId } from '../lib/marketing/apiTypes.ts';

export type MarketingImageJobStatus='queued'|'running'|'succeeded'|'failed';
export interface MarketingImageJob {
  id:string;organizationId:string;createdBy:string;provider:MarketingImageProviderId;model:string;
  operation:'generate'|'edit';status:MarketingImageJobStatus;aspectRatio:string;resolution:string;outputFormat:string;
  requestedCount:number;completedCount:number;assetIds:string[];usage:{inputTokens?:number;outputTokens?:number;totalTokens?:number};
  estimatedCostUsd:number|null;costStatus:'provider_did_not_report_cost'|'estimate_unavailable';
  errorCode?:string;errorMessage?:string;createdAt:string;updatedAt:string;completedAt?:string;
}
interface Snapshot {jobs:MarketingImageJob[]}
export class MarketingImageJobStore {
  private jobs=new Map<string,MarketingImageJob>();
  private readonly file=path.resolve(process.cwd(),'.data','marketing_image_jobs.json');
  constructor(private readonly persistenceEnabled=process.env.NODE_ENV!=='test'){
    if(!persistenceEnabled)return;
    try{
      if(!fs.existsSync(this.file))return;
      const parsed=JSON.parse(fs.readFileSync(this.file,'utf8')) as Partial<Snapshot>;
      for(const job of parsed.jobs||[]){
        if(job.status==='queued'||job.status==='running'){
          job.status='failed';job.errorCode='PROCESS_RESTARTED';job.errorMessage='Image processing stopped when the server restarted. Submit a new job.';job.completedAt=new Date().toISOString();job.updatedAt=job.completedAt;
        }
        this.jobs.set(this.key(job.organizationId,job.id),job);
      }
      this.persist();
    }catch{/* Invalid optional job snapshot is ignored; generation history is non-authoritative. */}
  }
  private key(org:string,id:string){return org+'::'+id}
  private persist(){
    if(!this.persistenceEnabled)return;
    fs.mkdirSync(path.dirname(this.file),{recursive:true});const tmp=this.file+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify({jobs:Array.from(this.jobs.values()).slice(-1000)},null,2),'utf8');fs.renameSync(tmp,this.file);
  }
  create(input:Omit<MarketingImageJob,'id'|'status'|'completedCount'|'assetIds'|'usage'|'estimatedCostUsd'|'costStatus'|'createdAt'|'updatedAt'>):MarketingImageJob{
    assertValidTenantId(input.organizationId,'organizationId');const now=new Date().toISOString();
    const job:MarketingImageJob={...input,id:'imgjob_'+generateSecureToken(12),status:'queued',completedCount:0,assetIds:[],usage:{},estimatedCostUsd:null,costStatus:'provider_did_not_report_cost',createdAt:now,updatedAt:now};
    this.jobs.set(this.key(job.organizationId,job.id),job);this.persist();return job;
  }
  get(org:string,id:string):MarketingImageJob{
    assertValidTenantId(org,'organizationId');const value=this.jobs.get(this.key(org,id));if(!value)throw new NotFoundError('Image generation job was not found.');return value;
  }
  update(org:string,id:string,patch:Partial<MarketingImageJob>):MarketingImageJob{
    const old=this.get(org,id);const next={...old,...patch,updatedAt:new Date().toISOString()};
    this.jobs.set(this.key(org,id),next);this.persist();return next;
  }
  clearForTesting(){if(this.persistenceEnabled)throw new Error('Test reset requires disabled persistence.');this.jobs.clear();}
}
export const marketingImageJobStore=new MarketingImageJobStore();
