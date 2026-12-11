import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marketingVideoRequestSchema } from '../lib/marketing/apiTypes.ts';
import { getMarketingVideoCapabilities, getMarketingVideoProviderConfiguration, supportsVideoFallback, validateVideoCapabilities, validateProviderVideoUrl, type VideoProviderRequest } from '../lib/marketing/videoProviders.ts';
import { MarketingVideoJobStore } from '../services/marketingVideoJobs.ts';

const base={
 organizationId:'org_video',provider:'byteplus_seedance' as const,model:'dreamina-seedance-2-5-260628',
 idempotencyKey:'34fc4f2a-76e4-49fb-87cb-8ffcb83c5003',allowFallback:false,prompt:'Cinematic product launch clip',
 aspectRatio:'16:9' as const,durationSeconds:8,resolution:'1080p' as const,
};
test('video request schema validates ranges and provider settings',()=>{
 assert.equal(marketingVideoRequestSchema.safeParse(base).success,true);
 assert.equal(marketingVideoRequestSchema.safeParse({...base,durationSeconds:31}).success,false);
 assert.throws(()=>validateVideoCapabilities({...base,model:'dreamina-seedance-2-5-flash-261115',resolution:'1080p',safetyIdentifier:'user-hash'} as VideoProviderRequest));
 const flash={...base,model:'dreamina-seedance-2-5-flash-261115',durationSeconds:16,resolution:'720p'};
 assert.throws(()=>validateVideoCapabilities({...flash,safetyIdentifier:'user-hash'} as VideoProviderRequest));
});
test('video adapters advertise provider-specific capabilities',()=>{
 const configs=getMarketingVideoProviderConfiguration();assert.deepEqual(configs.map(provider=>provider.id),['byteplus_seedance','google_veo']);
 const caps=getMarketingVideoCapabilities();
 const seedance=caps.find(item=>item.model==='dreamina-seedance-2-5-260628');
 const flash=caps.find(item=>item.model==='dreamina-seedance-2-5-flash-261115');
 const veo=caps.find(item=>item.model==='veo-3.1-fast-generate-001');
 assert.ok(seedance?.textToVideo&&seedance.imageToVideo);
 assert.ok(seedance?.resolutions.includes('4k'));
 assert.deepEqual(flash?.resolutions,['480p','720p']);
 assert.ok(veo?.aspectRatios.includes('9:16'));
 assert.ok(!veo?.resolutions.includes('4k'));
});
test('video jobs deduplicate by organization, user and idempotency key',()=>{
 const store=new MarketingVideoJobStore(false);
 const input={organizationId:'org_video',createdBy:'user_1',provider:'byteplus_seedance' as const,model:base.model,idempotencyKey:base.idempotencyKey,requestFingerprint:'hash-a',allowFallback:false,aspectRatio:'16:9',durationSeconds:8,resolution:'1080p'};
 const first=store.createOrGet(input),repeat=store.createOrGet(input);
 assert.equal(first.created,true);assert.equal(repeat.created,false);assert.equal(repeat.job.id,first.job.id);
 const running=store.update('org_video',first.job.id,{status:'running'});assert.equal(running.status,'running');assert.equal(store.get('org_video',first.job.id).status,'running');
 assert.throws(()=>store.createOrGet({...input,requestFingerprint:'hash-b'}));
 const isolated=store.createOrGet({...input,organizationId:'org_other'});
 assert.notEqual(isolated.job.id,first.job.id);
});

test('provider output links reject untrusted hosts and insecure schemes',()=>{
 assert.equal(validateProviderVideoUrl('byteplus_seedance','https://ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com/clip.mp4?sig=x'),true);
 assert.equal(validateProviderVideoUrl('byteplus_seedance','https://attacker.example/clip.mp4'),false);
 assert.equal(validateProviderVideoUrl('google_veo','https://storage.googleapis.com/private/clip.mp4'),false);
 assert.equal(validateProviderVideoUrl('google_veo','http://storage.googleapis.com/clip.mp4'),false);
});

test('fallback candidates must support every requested video setting',()=>{
 const caps=getMarketingVideoCapabilities(),seedance=caps.find(item=>item.model==='dreamina-seedance-2-5-260628')!,veo=caps.find(item=>item.model==='veo-3.1-generate-001')!;
 const request={...base,safetyIdentifier:'safe-hash'} as VideoProviderRequest;
 assert.equal(supportsVideoFallback(request,veo),true);
 assert.equal(supportsVideoFallback({...request,aspectRatio:'21:9'},veo),false);
 assert.equal(supportsVideoFallback({...request,resolution:'4k'},veo),true);
 assert.equal(supportsVideoFallback({...request,provider:'google_veo'},seedance),true);
});
