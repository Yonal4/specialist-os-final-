import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.ts';
import { NotFoundError, ValidationError } from '../lib/errors.ts';
import { assertValidTenantId } from '../lib/tenant.ts';

export interface MarketingVideoStorage {
 write(organizationId:string,assetId:string,bytes:Buffer):void;
 readStream(organizationId:string,assetId:string):fs.ReadStream;
 delete(organizationId:string,assetId:string):void;
}
class LocalMarketingVideoStorage implements MarketingVideoStorage {
 private readonly root=path.resolve(env.MARKETING_VIDEO_STORAGE_DIR||path.join(process.cwd(),'.data','marketing-videos'));
 private filePath(org:string,id:string){
  assertValidTenantId(org,'organizationId');if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw new ValidationError('Invalid generated video reference.');
  const candidate=path.resolve(this.root,org,id+'.mp4'),relative=path.relative(this.root,candidate);
  if(relative.startsWith('..')||path.isAbsolute(relative))throw new ValidationError('Invalid video storage path.');return candidate;
 }
 write(org:string,id:string,bytes:Buffer){const target=this.filePath(org,id);fs.mkdirSync(path.dirname(target),{recursive:true});const temp=target+'.'+process.pid+'.tmp';try{fs.writeFileSync(temp,bytes,{flag:'wx'});fs.renameSync(temp,target);}catch(error){try{fs.rmSync(temp,{force:true});}catch{}throw error;}}
 readStream(org:string,id:string){const file=this.filePath(org,id);try{fs.accessSync(file,fs.constants.R_OK);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new NotFoundError('Generated video file was not found.');throw error;}return fs.createReadStream(file);}
 delete(org:string,id:string){const file=this.filePath(org,id);try{fs.rmSync(file,{force:true});}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
}
export const marketingVideoStorage:MarketingVideoStorage=new LocalMarketingVideoStorage();
