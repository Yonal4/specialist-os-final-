import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.ts';
import { NotFoundError, ValidationError } from '../lib/errors.ts';
import { assertValidTenantId } from '../lib/tenant.ts';

export interface MarketingImageStorage {
  write(organizationId:string,assetId:string,extension:string,bytes:Buffer):void;
  read(organizationId:string,assetId:string,extension:string):Buffer;
  delete(organizationId:string,assetId:string,extension:string):void;
}
class LocalMarketingImageStorage implements MarketingImageStorage {
  private readonly root=path.resolve(env.MARKETING_IMAGE_STORAGE_DIR||path.join(process.cwd(),'.data','marketing-images'));
  private imagePath(organizationId:string,assetId:string,extension:string):string{
    assertValidTenantId(organizationId,'organizationId');
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(assetId)||!['png','jpg','webp'].includes(extension))throw new ValidationError('Invalid generated image reference.');
    const candidate=path.resolve(this.root,organizationId,assetId+'.'+extension);
    const relative=path.relative(this.root,candidate);
    if(relative.startsWith('..')||path.isAbsolute(relative))throw new ValidationError('Invalid image storage path.');
    return candidate;
  }
  write(organizationId:string,assetId:string,extension:string,bytes:Buffer):void{
    const target=this.imagePath(organizationId,assetId,extension);fs.mkdirSync(path.dirname(target),{recursive:true});
    const temporary=target+'.'+process.pid+'.tmp';
    try{fs.writeFileSync(temporary,bytes,{flag:'wx'});fs.renameSync(temporary,target);}
    catch(error){try{fs.rmSync(temporary,{force:true});}catch{}throw error;}
  }
  read(organizationId:string,assetId:string,extension:string):Buffer{
    const file=this.imagePath(organizationId,assetId,extension);
    try{return fs.readFileSync(file);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new NotFoundError('Generated image file was not found.');throw error;}
  }
  delete(organizationId:string,assetId:string,extension:string):void{
    const file=this.imagePath(organizationId,assetId,extension);
    try{fs.rmSync(file,{force:true});}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
}
export const marketingImageStorage:MarketingImageStorage=new LocalMarketingImageStorage();
