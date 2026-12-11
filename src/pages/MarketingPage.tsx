import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readFileAsBase64 } from '../lib/files';
import type { ReactNode } from 'react';
import { ArrowRight, BarChart3, Megaphone, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { Button, EmptyState, GlassCard, PageHeader, StatusTag } from '../components/ui';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { ApiClientError, apiClient } from '../lib/api';
import type { KnowledgeCitation, KnowledgeCollectionRecord, KnowledgeSourceRecord, MarketingBrandProfileRecord, MarketingResourceKind, MarketingResourceRecord, MarketingSettingsRecord, MarketingImageJobRecord, MarketingImageProviderConfiguration, MarketingImageProviderId, MarketingVideoJobRecord, MarketingVideoProviderConfiguration, MarketingVideoProviderId, RouteId } from '../types';

type MarketingContentEnvelope = {schemaVersion?:number;content?:string;contentType?:string;channel?:string;language?:string;audience?:string;objective?:string;campaignId?:string;mediaAssetId?:string;scheduledAt?:string;approvalId?:string;approvalStatus?:string;versions?:{version:number;content:string;savedAt:string}[]};
type Section = 'overview' | 'strategy' | 'campaigns' | 'content' | 'media-studio' | 'library' | 'social' | 'youtube' | 'email' | 'leads' | 'workflows' | 'analytics' | 'manager' | 'integrations' | 'settings' | 'brand';
const SECTIONS: { id: Section; label: string }[] = [{"id":"overview","label":"Overview"},{"id":"strategy","label":"Marketing Strategy"},{"id":"campaigns","label":"Campaigns"},{"id":"content","label":"Content Studio"},{"id":"media-studio","label":"AI Media Studio"},{"id":"library","label":"Media Library"},{"id":"social","label":"Social Media"},{"id":"youtube","label":"YouTube"},{"id":"email","label":"Email Marketing"},{"id":"leads","label":"Leads & Audiences"},{"id":"workflows","label":"Automation Workflows"},{"id":"analytics","label":"Analytics & Reports"},{"id":"manager","label":"AI Marketing Manager"},{"id":"integrations","label":"Integrations"},{"id":"settings","label":"Settings"},{"id":"brand","label":"Brand & Knowledge"}];
const RESOURCE_KIND: Partial<Record<Section, MarketingResourceKind>> = {
  strategy:'strategy', campaigns:'campaign', content:'content_item', library:'media_asset',
  social:'social_account', email:'email_campaign', leads:'lead',
};
const UNAVAILABLE: Partial<Record<Section,string>> = {
  youtube:'YouTube account publishing and performance data are not available yet.',
  workflows:'Marketing-specific workflow templates and runs are not available yet.',
  analytics:'The Marketing API does not yet provide reach, engagement, conversions, spend, or campaign time-series data.',
  manager:'The AI workspace is available, but marketing-specific autonomous actions are not yet wired to the orchestrator.',
};
const DEFAULT_SETTINGS = (organizationId:string): MarketingSettingsRecord => ({
  organizationId, enabled:true, defaultMode:'assistant', approvalRequiredForExternalWrites:true,
  autonomyBudget:{currency:'USD',perOperationLimitMinor:0,rollingPeriodLimitMinor:0,rollingPeriodDays:30},
  allowedChannels:[], updatedAt:''
});
const DEFAULT_BRAND = (organizationId:string, brandName=''): MarketingBrandProfileRecord => ({
  organizationId,brandName,tagline:'',websiteUrl:'',industry:'',audienceSummary:'',
  voiceTraits:[],prohibitedClaims:[],primaryColor:'#7047F5',secondaryColor:'#FFFFFF',
  companyDescription:'',targetMarkets:[],customerProfiles:[],pricingInformation:'',
  uniqueSellingPropositions:[],brandGuidelines:'',brandImageAssetIds:[],
  logoAssetId:'',createdAt:'',updatedAt:''
});
const ERROR_MESSAGE = (error:unknown) => error instanceof ApiClientError ? error.message : error instanceof Error ? error.message : 'Unable to load Marketing data.';

export function MarketingPage({onNavigate}:{onNavigate:(route:RouteId)=>void}) {
  const {activeOrganizationId,activeBundle,hasPermission}=useWorkspace();
  const canManageMarketing=hasPermission('marketing:manage');
  const canChat=hasPermission('ai:chat');
  const canManageKnowledge=hasPermission('knowledge:manage');
  const canViewKnowledge=hasPermission('knowledge:view');
  const activeOrgRef=useRef(activeOrganizationId);
  activeOrgRef.current=activeOrganizationId;
  const loadSequenceRef=useRef(0);
  const [section,setSection]=useState<Section>('overview');
  const [resources,setResources]=useState<MarketingResourceRecord[]>([]);
  const [loading,setLoading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [query,setQuery]=useState('');
  const [statusFilter,setStatusFilter]=useState('');
  const [campaignFilter,setCampaignFilter]=useState('');
  const [channelFilter,setChannelFilter]=useState('');
  const [fromDate,setFromDate]=useState('');
  const [toDate,setToDate]=useState('');
  const [createOpen,setCreateOpen]=useState(false);
  const [newName,setNewName]=useState('');
  const [newSummary,setNewSummary]=useState('');
  const [refreshToken,setRefreshToken]=useState(0);
  const [settings,setSettings]=useState<MarketingSettingsRecord|null>(null);
  const [brand,setBrand]=useState<MarketingBrandProfileRecord|null>(null);
  const [brandCollection,setBrandCollection]=useState<KnowledgeCollectionRecord|null>(null);
  const [brandSources,setBrandSources]=useState<KnowledgeSourceRecord[]>([]);
  const [knowledgeQuery,setKnowledgeQuery]=useState('');
  const [knowledgeHits,setKnowledgeHits]=useState<KnowledgeCitation[]>([]);
  const [brandAssetFile,setBrandAssetFile]=useState<File|null>(null);
  const [brandItemKind,setBrandItemKind]=useState<MarketingResourceKind>('product_service');
  const [strategyGoal,setStrategyGoal]=useState('');
  const [strategyName,setStrategyName]=useState('');
  const [strategyBudget,setStrategyBudget]=useState('');
  const [strategyTimeline,setStrategyTimeline]=useState('90 days');
  const [strategyMode,setStrategyMode]=useState<'assistant'|'autonomous'>('assistant');
  const [strategyDraft,setStrategyDraft]=useState('');
  const [strategyGenerating,setStrategyGenerating]=useState(false);
  const [strategyConversationId,setStrategyConversationId]=useState('');
  const [selectedStrategyId,setSelectedStrategyId]=useState('');
  const [selectedGoalId,setSelectedGoalId]=useState('');
  const [performanceNotes,setPerformanceNotes]=useState('');
  const [contentType,setContentType]=useState('social_post');
  const [contentChannel,setContentChannel]=useState('instagram');
  const [contentLanguage,setContentLanguage]=useState('English');
  const [contentAudience,setContentAudience]=useState('');
  const [contentObjective,setContentObjective]=useState('');
  const [contentRepurposeSource,setContentRepurposeSource]=useState('');
  const [contentTitle,setContentTitle]=useState('');
  const [contentDraft,setContentDraft]=useState('');
  const [contentConversationId,setContentConversationId]=useState('');
  const [contentGenerating,setContentGenerating]=useState(false);
  const [contentSaving,setContentSaving]=useState(false);
  const [contentSelectedId,setContentSelectedId]=useState('');
  const [contentCampaignId,setContentCampaignId]=useState('');
  const [contentMediaId,setContentMediaId]=useState('');
  const [contentSchedule,setContentSchedule]=useState('');
  const [imageProviderConfiguration,setImageProviderConfiguration]=useState<MarketingImageProviderConfiguration|null>(null);
  const [imageProvider,setImageProvider]=useState<MarketingImageProviderId>('openai');
  const [imageModel,setImageModel]=useState('gpt-image-2.6-sunburst');
  const [imagePrompt,setImagePrompt]=useState('');
  const [imageOperation,setImageOperation]=useState<'generate'|'edit'>('generate');
  const [imageAspectRatio,setImageAspectRatio]=useState('1:1');
  const [imageResolution,setImageResolution]=useState('1K');
  const [imageFormat,setImageFormat]=useState<'png'|'jpeg'|'webp'>('png');
  const [imageVariations,setImageVariations]=useState(1);
  const [imageReferenceFile,setImageReferenceFile]=useState<File|null>(null);
  const [imageJob,setImageJob]=useState<MarketingImageJobRecord|null>(null);
  const [imageSubmitting,setImageSubmitting]=useState(false);
  const [imagePreviews,setImagePreviews]=useState<Record<string,string>>({});
  const [videoProviderConfiguration,setVideoProviderConfiguration]=useState<MarketingVideoProviderConfiguration|null>(null);
  const [videoProvider,setVideoProvider]=useState<MarketingVideoProviderId>('byteplus_seedance');
  const [videoModel,setVideoModel]=useState('dreamina-seedance-2-5-260628');
  const [videoPrompt,setVideoPrompt]=useState('');
  const [videoAspectRatio,setVideoAspectRatio]=useState('16:9');
  const [videoDuration,setVideoDuration]=useState(6);
  const [videoResolution,setVideoResolution]=useState('720p');
  const [allowVideoFallback,setAllowVideoFallback]=useState(false);
  const [videoReferenceFile,setVideoReferenceFile]=useState<File|null>(null);
  const [videoJob,setVideoJob]=useState<MarketingVideoJobRecord|null>(null);
  const [videoSubmitting,setVideoSubmitting]=useState(false);

  const load = useCallback(async()=>{
    const requestId=++loadSequenceRef.current;
    const isCurrent=()=>requestId===loadSequenceRef.current;
    if(!activeOrganizationId){setResources([]);return;}
    const kind=RESOURCE_KIND[section];
    if(section==='strategy'){
      setLoading(true);setError('');
      try {
        const [strategies,goals]=await Promise.all([
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'strategy',pageSize:100}),
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'goal',pageSize:100})
        ]);
        if(isCurrent())setResources([...strategies.data,...goals.data]);
      } catch(err) { if(isCurrent())setError(ERROR_MESSAGE(err)); }
      finally { if(isCurrent())setLoading(false); }
      return;
    }
    if(section==='brand'){
      setLoading(true);setError('');
      try {
        const [products,competitors]=await Promise.all([
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'product_service',pageSize:100}),
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'competitor',pageSize:100})
        ]);
        if(isCurrent())setResources([...products.data,...competitors.data]);
      } catch(err) { if(isCurrent())setError(ERROR_MESSAGE(err)); }
      finally { if(isCurrent())setLoading(false); }
      return;
    }
    if(section==='media-studio'){
      setLoading(true);setError('');
      try{
        const [assets,providers,videoProviders]=await Promise.all([
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'media_asset',pageSize:100}),
          apiClient.marketing.imageProviders(activeOrganizationId),
          apiClient.marketing.videoProviders(activeOrganizationId),
        ]);
        if(isCurrent()){setResources(assets.data);setImageProviderConfiguration(providers.data);setVideoProviderConfiguration(videoProviders.data);}
      }catch(err){if(isCurrent())setError(ERROR_MESSAGE(err));}
      finally{if(isCurrent())setLoading(false);}
      return;
    }
    if(section==='content'){
      setLoading(true);setError('');setNotice('');
      try{
        const [contentRows,campaignRows,mediaRows]=await Promise.all([
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'content_item',pageSize:100}),
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'campaign',pageSize:100}),
          apiClient.marketing.resources({organizationId:activeOrganizationId,kind:'media_asset',pageSize:100}),
        ]);
        if(isCurrent())setResources([...contentRows.data,...campaignRows.data,...mediaRows.data]);
      }catch(err){if(isCurrent())setError(ERROR_MESSAGE(err));}
      finally{if(isCurrent())setLoading(false);}
      return;
    }
    if(!kind && section!=='overview' && section!=='leads'){setResources([]);return;}
    setLoading(true);setError('');setNotice('');
    try {
      const result=await apiClient.marketing.resources({organizationId:activeOrganizationId,kind,pageSize:100});
      let records=result.data;
      for(let page=2;page<=result.pagination.totalPages;page++){
        const next=await apiClient.marketing.resources({organizationId:activeOrganizationId,kind,page,pageSize:100});
        records=records.concat(next.data);
      }
      if(isCurrent())setResources(records);
    } catch(err) { if(isCurrent())setError(ERROR_MESSAGE(err)); }
    finally { if(isCurrent())setLoading(false); }
  },[activeOrganizationId,section,refreshToken]);

  useEffect(()=>{void load();},[load]);
  useEffect(()=>{
    setResources([]);setBrand(null);setBrandCollection(null);setBrandSources([]);setKnowledgeQuery('');setKnowledgeHits([]);setBrandAssetFile(null);setSettings(null);
    setStrategyGoal('');setStrategyName('');setStrategyBudget('');setStrategyTimeline('90 days');setStrategyDraft('');setSelectedStrategyId('');setSelectedGoalId('');setStrategyConversationId('');
    setStrategyMode('assistant');setPerformanceNotes('');setImageProviderConfiguration(null);setImageJob(null);setImagePrompt('');setImageReferenceFile(null);setImagePreviews({});setVideoProviderConfiguration(null);setVideoJob(null);setVideoPrompt('');setVideoReferenceFile(null);setVideoSubmitting(false);setAllowVideoFallback(false);setContentSelectedId('');setContentDraft('');setContentTitle('');setContentConversationId('');setLoading(false);setSaving(false);setStrategyGenerating(false);
  },[activeOrganizationId]);
  useEffect(()=>{
    if(!['settings','brand','strategy'].includes(section)||!activeOrganizationId)return;
    let live=true;
    setLoading(true);setError('');
    Promise.all([
      apiClient.marketing.getSettings(activeOrganizationId),
      apiClient.marketing.getBrandProfile(activeOrganizationId),
      canViewKnowledge ? apiClient.knowledge.listCollections(activeOrganizationId) : Promise.resolve({organizationId:activeOrganizationId,collections:[]}),
    ])
      .then(async([s,b,k])=>{
        if(!live)return;
        const profile=b.data ? {...DEFAULT_BRAND(activeOrganizationId,activeBundle?.organization.name||''),...b.data} : DEFAULT_BRAND(activeOrganizationId,activeBundle?.organization.name||'');
        const nextSettings=s.data||DEFAULT_SETTINGS(activeOrganizationId);
        setSettings(nextSettings);setBrand(profile);
        if(section==='strategy')setStrategyMode(nextSettings.defaultMode);
        const collection=k.collections.find(item=>item.name==='Marketing Reference')||null;
        setBrandCollection(collection);
        if(collection&&canViewKnowledge){
          const sourceData=await apiClient.knowledge.listSources({organizationId:activeOrganizationId,collectionId:collection.id});
          if(live)setBrandSources(sourceData.sources);
        } else {setBrandSources([]);}
      })
      .catch(err=>{if(live)setError(ERROR_MESSAGE(err));})
      .finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[section,activeOrganizationId,refreshToken,activeBundle?.organization.name,canViewKnowledge]);

  const campaigns=useMemo(()=>resources.filter(r=>r.kind==='campaign'),[resources]);
  const channelRecords=useMemo(()=>resources.filter(r=>r.kind==='campaign_channel'),[resources]);
  const strategyRecords=useMemo(()=>resources.filter(r=>r.kind==='strategy'),[resources]);
  const goalRecords=useMemo(()=>resources.filter(r=>r.kind==='goal'),[resources]);
  const selectedStrategy=useMemo(()=>strategyRecords.find(r=>r.id===selectedStrategyId)||null,[strategyRecords,selectedStrategyId]);
  const selectedGoal=useMemo(()=>goalRecords.find(r=>r.id===selectedGoalId)||null,[goalRecords,selectedGoalId]);
  const visible=useMemo(()=>{
    let items=resources;
    if(statusFilter)items=items.filter(r=>r.status===statusFilter);
    if(query.trim()){const q=query.trim().toLowerCase();items=items.filter(r=>r.name.toLowerCase().includes(q)||r.summary.toLowerCase().includes(q)||r.tags.some(t=>t.toLowerCase().includes(q)));}
    if(fromDate)items=items.filter(r=>new Date(r.createdAt)>=new Date(fromDate+'T00:00:00'));
    if(toDate)items=items.filter(r=>new Date(r.createdAt)<new Date(toDate+'T23:59:59'));
    if(campaignFilter)items=items.filter(r=>r.id===campaignFilter||r.referenceIds.includes(campaignFilter));
    if(channelFilter)items=items.filter(r=>r.tags.includes(channelFilter)||channelRecords.some(channel=>channel.name===channelFilter&&channel.referenceIds.includes(r.id)));
    return items;
  },[resources,statusFilter,query,fromDate,toDate,campaignFilter,channelFilter,channelRecords]);

  const createResource=async(kindOverride?:MarketingResourceKind)=>{
    if(!activeOrganizationId||!newName.trim())return;
    const kind=kindOverride||(section==='brand'?brandItemKind:(RESOURCE_KIND[section]||'campaign'));
    const channelOptions=['facebook','instagram','linkedin','tiktok','youtube','email','website_blog','google_ads'];
    let campaignData:import('../types').MarketingCampaignRecord|undefined;
    if(kind==='campaign'){
      const rawChannels=window.prompt('Channels (comma separated: facebook, instagram, linkedin, tiktok, youtube, email, website_blog, google_ads)','website_blog');
      if(rawChannels===null)return;
      const channels=Array.from(new Set(rawChannels.split(',').map(x=>x.trim()).filter(x=>channelOptions.includes(x)))) as import('../types').MarketingCampaignChannel[];
      if(!channels.length){setError('Select at least one supported campaign channel.');return;}
      const audience=window.prompt('Target audience','')??'';
      const budgetText=window.prompt('Campaign budget amount (0 if not set)','0');
      if(budgetText===null||!Number.isFinite(Number(budgetText))||Number(budgetText)<0){setError('Enter a valid non-negative campaign budget.');return;}
      const startText=window.prompt('Start date and time (optional, ISO 8601)','');
      const endText=window.prompt('End date and time (optional, ISO 8601)','');
      if((startText&&!Number.isFinite(Date.parse(startText)))||(endText&&!Number.isFinite(Date.parse(endText)))){setError('Enter valid ISO 8601 dates.');return;}
      const startsAt=startText?new Date(startText).toISOString():undefined;
      const endsAt=endText?new Date(endText).toISOString():undefined;
      if(startsAt&&endsAt&&Date.parse(startsAt)>=Date.parse(endsAt)){setError('Campaign end must be after its start.');return;}
      campaignData={objective:newSummary.trim(),targetAudience:audience,channels,budget:{currency:activeBundle?.profile.currency||'USD',amountMinor:Math.round(Number(budgetText)*100)},startsAt,endsAt,activities:channels.map(channel=>({channel,title:channel.replace('_',' ')+' activity',description:'',status:'planned'}))};
    }
    setSaving(true);setError('');
    try{await apiClient.marketing.createResource({organizationId:activeOrganizationId,kind,name:newName.trim(),summary:newSummary.trim(),status:'draft',campaign:campaignData});setNewName('');setNewSummary('');setCreateOpen(false);setRefreshToken(n=>n+1);setNotice('Marketing item created.');}
    catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setSaving(false);}
  };
  const editResource=async(item:MarketingResourceRecord)=>{
    if(!activeOrganizationId)return;
    const name=window.prompt('Update the Marketing record name',item.name);
    if(name===null||!name.trim())return;
    const summary=window.prompt('Update the description',item.summary);
    if(summary===null)return;
    let campaignPatch:import('../types').MarketingCampaignRecord|undefined;
    if(item.kind==='campaign'&&item.campaign){
      const audience=window.prompt('Update target audience',item.campaign.targetAudience);if(audience===null)return;
      const channelText=window.prompt('Update channels (comma separated)',item.campaign.channels.join(','));if(channelText===null)return;
      const channels=Array.from(new Set(channelText.split(',').map(x=>x.trim()).filter(x=>['facebook','instagram','linkedin','tiktok','youtube','email','website_blog','google_ads'].includes(x)))) as import('../types').MarketingCampaignChannel[];
      if(!channels.length){setError('Select at least one supported campaign channel.');return;}
      const amount=window.prompt('Update budget amount',String(item.campaign.budget.amountMinor/100));if(amount===null||!Number.isFinite(Number(amount))||Number(amount)<0){setError('Enter a valid non-negative budget.');return;}
      campaignPatch={...item.campaign,objective:summary.trim(),targetAudience:audience,channels,budget:{...item.campaign.budget,amountMinor:Math.round(Number(amount)*100)},activities:channels.map(channel=>item.campaign!.activities.find(a=>a.channel===channel)||{channel,title:channel.replace('_',' ')+' activity',description:'',status:'planned'})};
    }
    setSaving(true);setError('');
    try{const result=await apiClient.marketing.updateResource(item.id,{organizationId:activeOrganizationId,name:name.trim(),summary:summary.trim(),campaign:campaignPatch});setResources(current=>current.map(row=>row.id===item.id?result.data:row));setNotice('Marketing record updated.');}
    catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };
  const removeResource=async(item:MarketingResourceRecord)=>{
    if(!activeOrganizationId||!window.confirm('Delete this Marketing item? This cannot be undone.'))return;
    setSaving(true);setError('');
    try{await apiClient.marketing.deleteResource(activeOrganizationId,item.id);setResources(v=>v.filter(r=>r.id!==item.id));setNotice('Marketing item deleted.');}
    catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };
  const saveSettings=async()=>{
    if(!settings)return;
    setSaving(true);setError('');
    try{
      await apiClient.marketing.saveSettings({
        organizationId:settings.organizationId, enabled:settings.enabled,
        defaultMode:settings.defaultMode,
        approvalRequiredForExternalWrites:settings.approvalRequiredForExternalWrites,
        autonomyBudget:settings.autonomyBudget, allowedChannels:settings.allowedChannels
      });
      setNotice('Marketing settings saved.');
    }catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };

  const saveBrandProfile=async()=>{
    if(!brand)return;
    setSaving(true);setError('');
    try{
      await apiClient.marketing.saveBrandProfile({
        organizationId:brand.organizationId,brandName:brand.brandName,tagline:brand.tagline,
        websiteUrl:brand.websiteUrl,industry:brand.industry,audienceSummary:brand.audienceSummary,
        companyDescription:brand.companyDescription,targetMarkets:brand.targetMarkets,
        customerProfiles:brand.customerProfiles,pricingInformation:brand.pricingInformation,
        uniqueSellingPropositions:brand.uniqueSellingPropositions,brandGuidelines:brand.brandGuidelines,
        brandImageAssetIds:brand.brandImageAssetIds,voiceTraits:brand.voiceTraits,
        prohibitedClaims:brand.prohibitedClaims,primaryColor:brand.primaryColor,
        secondaryColor:brand.secondaryColor,logoAssetId:brand.logoAssetId
      });
      setNotice('Brand profile saved.');
    }catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };
  const createBrandCollection=async()=>{
    if(!activeOrganizationId||!canManageKnowledge)return;
    setSaving(true);setError('');
    try{
      const result=await apiClient.knowledge.createCollection({organizationId:activeOrganizationId,name:'Marketing Reference',description:'Brand, product, service, and marketing reference documents for this organization.'});
      setBrandCollection(result.collection);setNotice('Marketing reference collection created.');
    }catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };
  const uploadBrandAsset=async()=>{
    if(!activeOrganizationId||!brandCollection||!brandAssetFile||!canManageKnowledge)return;
    if(brandAssetFile.size>5*1024*1024){setError('Knowledge Hub files must be 5 MB or smaller.');return;}
    setSaving(true);setError('');
    try{
      const base64Data=await readFileAsBase64(brandAssetFile);
      const uploaded=await apiClient.knowledge.uploadSource({
        organizationId:activeOrganizationId,collectionId:brandCollection.id,
        title:brandAssetFile.name.replace(/\.[^.]+$/,''),description:'Marketing brand or business reference asset.',
        tags:['marketing-brand-asset'],fileName:brandAssetFile.name,
        mimeType:brandAssetFile.type||'application/octet-stream',base64Data,processImmediately:true
      });
      setBrandSources(current=>[uploaded.source,...current.filter(item=>item.id!==uploaded.source.id)]);
      setBrandAssetFile(null);setNotice('Brand or business asset uploaded and sent through Knowledge Hub processing.');
    }catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };
  const findBrandKnowledge=async()=>{
    if(!activeOrganizationId||!knowledgeQuery.trim())return;
    setSaving(true);setError('');
    try{
      const result=await apiClient.knowledge.retrieve({organizationId:activeOrganizationId,query:knowledgeQuery.trim(),collectionId:brandCollection?.id,limit:5});
      setKnowledgeHits(result.citations);
    }catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };
  const updateBrandAsset=async(assetId:string,asLogo=false)=>{
    if(!brand)return;
    const next={...brand,logoAssetId:asLogo?assetId:brand.logoAssetId,brandImageAssetIds:Array.from(new Set([...brand.brandImageAssetIds,assetId])).slice(0,30)};
    setBrand(next);setSaving(true);setError('');
    try{await apiClient.marketing.saveBrandProfile({
      organizationId:next.organizationId,brandName:next.brandName,tagline:next.tagline,
      websiteUrl:next.websiteUrl,industry:next.industry,audienceSummary:next.audienceSummary,
      companyDescription:next.companyDescription,targetMarkets:next.targetMarkets,
      customerProfiles:next.customerProfiles,pricingInformation:next.pricingInformation,
      uniqueSellingPropositions:next.uniqueSellingPropositions,brandGuidelines:next.brandGuidelines,
      brandImageAssetIds:next.brandImageAssetIds,voiceTraits:next.voiceTraits,
      prohibitedClaims:next.prohibitedClaims,primaryColor:next.primaryColor,
      secondaryColor:next.secondaryColor,logoAssetId:next.logoAssetId
    });setNotice(asLogo?'Logo selection saved.':'Brand image selection saved.');}
    catch(err){setError(ERROR_MESSAGE(err));}
    finally{setSaving(false);}
  };
  const setBrandList=(key:'targetMarkets'|'customerProfiles'|'uniqueSellingPropositions'|'voiceTraits'|'prohibitedClaims',value:string)=>{
    if(!brand)return;
    setBrand({...brand,[key]:value.split(',').map(item=>item.trim()).filter(Boolean).slice(0,20)});
  };

  const saveGoal=async()=>{
    if(!activeOrganizationId||!canManageMarketing||!strategyGoal.trim())return;
    setSaving(true);setError('');
    try{
      if(selectedGoal){
        const result=await apiClient.marketing.updateResource(selectedGoal.id,{organizationId:activeOrganizationId,name:strategyGoal.trim().slice(0,160),summary:strategyGoal.trim(),status:'active'});
        if(activeOrgRef.current===activeOrganizationId)setResources(current=>current.map(row=>row.id===result.data.id?result.data:row));
      }else{
        const result=await apiClient.marketing.createResource({organizationId:activeOrganizationId,kind:'goal',name:strategyGoal.trim().slice(0,160),summary:strategyGoal.trim(),details:strategyGoal.trim(),status:'active'});
        if(activeOrgRef.current===activeOrganizationId){setResources(current=>[result.data,...current]);setSelectedGoalId(result.data.id);}
      }
      if(activeOrgRef.current===activeOrganizationId)setNotice('Marketing objective saved and approved for planning.');
    }catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setSaving(false);}
  };
  const runStrategyAi=async(task:'generate'|'review')=>{
    if(!activeOrganizationId||!canChat||!strategyGoal.trim())return;
    if(task==='generate'&&strategyMode==='autonomous'&&(!selectedGoal||selectedGoal.summary!==strategyGoal.trim())){setError('Save this objective first to approve it for autonomous strategy planning.');return;}
    if(task==='review'&&!strategyDraft.trim()){setError('Load or generate a strategy before requesting a review.');return;}
    setStrategyGenerating(true);setError('');setNotice('');setStrategyDraft('');
    try{
      const prompt=task==='review'
        ? `Review this marketing strategy for the active organization. Use its business profile and any retrieved Knowledge Hub evidence. Do not fabricate performance. If no real performance observations are supplied, state that performance review is limited and make no claims about results.\n\nObjective: ${strategyGoal.trim()}\n\nUser-provided performance observations: ${performanceNotes.trim()||'None supplied; no campaign performance endpoint is connected.'}\n\nStrategy to review:\n${strategyDraft.trim().slice(0,8500)}\n\nReturn a concise Markdown review with evidence, unknowns, risks, and recommended revisions.`
        : `Create a practical marketing strategy for the active organization. Use the saved company/brand profile, product and competitor records, and relevant retrieved Knowledge Hub citations. Do not claim external research was performed. Clearly label verified evidence, hypotheses, and unknowns. Do not invent market size, competitor facts, customer demand, prices, or baseline performance. If evidence is missing, say it is unavailable and recommend research as a next step. Budget allocations must sum to no more than the stated cap; if no cap is provided, do not invent amounts. KPIs must be measurable and must not invent baselines.\n\nObjective: ${strategyGoal.trim()}\nBudget cap: ${strategyBudget.trim()?`${activeBundle?.profile.currency||'USD'} ${strategyBudget.trim()}`:'Not specified'}\nPlanning horizon: ${strategyTimeline.trim()||'Not specified'}\nPlanning mode: ${strategyMode}\nCurrent strategy to revise (if any): ${strategyDraft.trim().slice(0,9000)||'None'}\n\nReturn an editable Markdown plan with these headings: Executive Summary; Objective and Assumptions; Target Audience and Personas; Competitor Analysis; Market Opportunities; Channel Recommendations; Budget Plan; KPIs (include baseline as Unknown when unavailable); Marketing Calendar; Campaign Recommendations; Evidence and Unknowns; Approval and Next Steps. Do not execute external actions. Budget recommendations are estimates; list line-item amounts and their sum so the user can check them against the cap.`;
      let conversationId=strategyConversationId;
      if(!conversationId){
        const created=await apiClient.ai.createConversation({organizationId:activeOrganizationId,title:task==='review'?'Marketing strategy review':'Marketing strategy planning'});
        conversationId=created.conversation.id;if(activeOrgRef.current!==activeOrganizationId)return;setStrategyConversationId(conversationId);
      }
      let failed=false;
      let completed=false;
      await apiClient.ai.streamMessage(conversationId,{content:prompt,mode:'auto'},{
        onDelta:({text})=>{if(activeOrgRef.current===activeOrganizationId)setStrategyDraft(current=>current+text);},
        onDone:({assistantMessage})=>{completed=true;if(activeOrgRef.current===activeOrganizationId)setStrategyDraft(assistantMessage.content);},
        onError:({message})=>{failed=true;if(activeOrgRef.current===activeOrganizationId)setError(message);}
      });
      if(activeOrgRef.current===activeOrganizationId){if(!failed&&completed)setNotice(task==='review'?'Strategy review ready.':'Strategy draft ready. Review the evidence labels before saving.');
      else if(!failed)setError('The AI response ended before a strategy was returned. Please retry.');}
    }catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setStrategyGenerating(false);}
  };
  const saveStrategy=async()=>{
    if(!activeOrganizationId||!canManageMarketing||!strategyGoal.trim()||!strategyDraft.trim())return;
    const name=strategyName.trim()||strategyGoal.trim().slice(0,160);
    setSaving(true);setError('');
    try{
      const saved=selectedStrategy
        ? await apiClient.marketing.updateResource(selectedStrategy.id,{organizationId:activeOrganizationId,name,summary:strategyGoal.trim(),details:strategyDraft.trim(),status:'draft'})
        : await apiClient.marketing.createResource({organizationId:activeOrganizationId,kind:'strategy',name,summary:strategyGoal.trim(),details:strategyDraft.trim(),status:'draft',referenceIds:selectedGoalId?[selectedGoalId]:[]});
      if(activeOrgRef.current===activeOrganizationId){setResources(current=>[saved.data,...current.filter(row=>row.id!==saved.data.id)]);setSelectedStrategyId(saved.data.id);setNotice('Strategy saved as a draft.');}
    }catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setSaving(false);}
  };
  const approveStrategy=async()=>{
    if(!activeOrganizationId||!canManageMarketing||!selectedStrategy)return;
    setSaving(true);setError('');
    try{const result=await apiClient.marketing.updateResource(selectedStrategy.id,{organizationId:activeOrganizationId,status:'active'});if(activeOrgRef.current===activeOrganizationId){setResources(current=>current.map(row=>row.id===result.data.id?result.data:row));setNotice('Strategy marked approved.');}}
    catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setSaving(false);}
  };
  const createCampaignFromStrategy=async()=>{
    if(!activeOrganizationId||!canManageMarketing||!selectedStrategy||selectedStrategy.status!=='active')return;
    setSaving(true);setError('');
    try{
      await apiClient.marketing.createResource({organizationId:activeOrganizationId,kind:'campaign',name:selectedStrategy.name,summary:'Draft campaign created from approved strategy: '+selectedStrategy.summary,details:selectedStrategy.details||'',status:'draft',referenceIds:[selectedStrategy.id],tags:['origin:marketing-strategy']});
      if(activeOrgRef.current===activeOrganizationId)setNotice('Draft campaign created from the approved strategy.');
    }catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setSaving(false);}
  };
  const syncCampaignApproval=async(item:MarketingResourceRecord)=>{if(!activeOrganizationId||!item.campaign?.approvalId)return;try{const detail=await apiClient.approvals.getDetail(activeOrganizationId,item.campaign.approvalId);if(detail.approval.status!=='approved'){setNotice('Approval is still '+detail.approval.status.replace('_',' ')+'.');return;}await moveCampaign(item,'approved');}catch(err){setError(ERROR_MESSAGE(err));}};
  const duplicateCampaign=async(item:MarketingResourceRecord)=>{if(!activeOrganizationId)return;try{const r=await apiClient.marketing.duplicateCampaign(activeOrganizationId,item.id);setResources(v=>[r.data,...v]);setNotice('Campaign duplicated as a draft.');}catch(err){setError(ERROR_MESSAGE(err));}};
  const requestCampaignApproval=async(item:MarketingResourceRecord)=>{if(!activeOrganizationId)return;try{const r=await apiClient.marketing.requestCampaignApproval(activeOrganizationId,item.id);setResources(v=>v.map(x=>x.id===item.id?r.data.campaign:x));setNotice('Approval request submitted to Approval Center.');}catch(err){setError(ERROR_MESSAGE(err));}};
  const moveCampaign=async(item:MarketingResourceRecord,toStatus:string)=>{if(!activeOrganizationId)return;try{const r=await apiClient.marketing.transitionCampaign(activeOrganizationId,item.id,toStatus);setResources(v=>v.map(x=>x.id===r.data.id?r.data:x));setNotice('Campaign status updated.');}catch(err){setError(ERROR_MESSAGE(err));}};
  const contentRecords=resources.filter(r=>r.kind==='content_item');
  const campaignRecords=resources.filter(r=>r.kind==='campaign');
  const mediaRecords=resources.filter(r=>r.kind==='media_asset');
  const parseContent=(item:MarketingResourceRecord):MarketingContentEnvelope=>{try{return JSON.parse(item.details||'{}') as MarketingContentEnvelope;}catch{return {content:item.details||'',versions:[]};}};
  const generateMarketingContent=async()=>{
    if(!activeOrganizationId||!canChat||!contentObjective.trim())return;
    setContentGenerating(true);setError('');setNotice('');setContentDraft('');
    try{
      let conversationId=contentConversationId;
      if(!conversationId){const created=await apiClient.ai.createConversation({organizationId:activeOrganizationId,title:'Marketing content creation'});conversationId=created.conversation.id;setContentConversationId(conversationId);}
      let brandContext='';
      try{const profile=await apiClient.marketing.getBrandProfile(activeOrganizationId);if(profile.data)brandContext='\nSaved brand: '+profile.data.brandName+'; voice: '+profile.data.voiceTraits.join(', ')+'; guidelines: '+profile.data.brandGuidelines+'; restrictions: '+profile.data.prohibitedClaims.join('; ');}
      catch{/* Existing Orchestrator context and Knowledge Hub retrieval remain available. */}
      let knowledgeContext='';
      if(canViewKnowledge){try{const citations=await apiClient.knowledge.retrieve({organizationId:activeOrganizationId,query:contentObjective.trim()+' '+contentAudience.trim(),limit:4});knowledgeContext='\nRetrieved Knowledge Hub evidence:\n'+citations.citations.map(c=>'- '+c.sourceTitle+': '+c.snippet).join('\n');}catch{/* Generation may proceed with known business context only. */}}
      const instructions={social_post:'Write a channel-native social post with appropriate length, opening hook, CTA, and optional hashtags.',ad_copy:'Write compliant ad copy with headline, primary text, and CTA. Do not invent offers.',headline:'Generate 10 distinct marketing headlines.',product_description:'Write a clear product description using only supplied facts.',email_copy:'Write an email subject, preview text, body, and CTA.',blog_article:'Write a structured blog article with useful headings and conclusion.',seo_content:'Write SEO title, meta description, H1, outline, and keyword suggestions. Mark keyword ideas as suggestions, not research.',youtube_title:'Generate 8 accurate YouTube title options.',youtube_description:'Write a YouTube description with summary, chapters placeholders, and CTA. Do not fabricate links.',video_script:'Write a production-ready long-form video script with scene cues.',short_video_script:'Write a concise vertical short-form video script with visual and spoken beats.',repurpose:'Repurpose the source material into the selected channel format while preserving its factual meaning.',variations:'Create 3 materially different variations of the requested content.'} as Record<string,string>;
      const prompt='Create marketing content for this organization. Use only supplied facts and retrieved evidence; never invent product claims, prices, results, links, or market research. Clearly flag assumptions. Keep the result as draft copy; do not publish, schedule, or claim it is published.\nContent type: '+contentType+'\nChannel: '+contentChannel+'\nLanguage: '+contentLanguage+'\nAudience: '+(contentAudience||'Use the documented target audience if available')+'\nMarketing objective: '+contentObjective+'\nFormat instructions: '+(instructions[contentType]||instructions.social_post)+'\nSource text to repurpose: '+(contentRepurposeSource||'Not provided')+brandContext+knowledgeContext+'\nReturn a clear title followed by editable content.';
      let completed=false,failed=false,generatedText='';
      await apiClient.ai.streamMessage(conversationId,{content:prompt,mode:'auto'},{onDelta:({text})=>{generatedText+=text;setContentDraft(generatedText);},onDone:({assistantMessage})=>{completed=true;generatedText=assistantMessage.content;setContentDraft(generatedText);},onError:({message})=>{failed=true;setError(message);}});
      if(!failed&&completed){if(generatedText.length>12000){setContentDraft(generatedText.slice(0,12000));setError('Generated content exceeded the 12,000-character limit and was shortened. Review it carefully.');}else setNotice('Draft content generated. Review facts and edit before saving or requesting approval.');}
      else if(!failed)setError('The AI response ended before content was returned.');
    }catch(err){setError(ERROR_MESSAGE(err));}finally{setContentGenerating(false);}
  };
  const saveMarketingContent=async()=>{
    if(!activeOrganizationId||!canManageMarketing||!contentTitle.trim()||!contentDraft.trim())return;
    if(contentDraft.trim().length>12000){setError('Content must be 12,000 characters or fewer.');return;}
    setContentSaving(true);setError('');
    try{
      const prior=contentRecords.find(item=>item.id===contentSelectedId);
      const previous=prior?parseContent(prior):{};
      const versions=Array.isArray(previous.versions)?previous.versions:[];
      const nextVersions=previous.content&&previous.content!==contentDraft.trim()?[
        ...versions,{version:(versions[versions.length-1]?.version||0)+1,content:previous.content,savedAt:new Date().toISOString()}
      ].slice(-5):versions;
      const envelope={schemaVersion:1,content:contentDraft.trim(),contentType,channel:contentChannel,language:contentLanguage,audience:contentAudience.trim(),objective:contentObjective.trim(),campaignId:contentCampaignId||undefined,mediaAssetId:contentMediaId||undefined,scheduledAt:contentSchedule?new Date(contentSchedule).toISOString():undefined,sourceText:contentRepurposeSource.trim()||undefined,approvalId:previous.approvalId,approvalStatus:previous.approvalStatus||'not_requested',versions:nextVersions};
      const references=[contentCampaignId,contentMediaId].filter(Boolean);
      const saved=prior
        ? await apiClient.marketing.updateResource(prior.id,{organizationId:activeOrganizationId,name:contentTitle.trim(),summary:contentObjective.trim().slice(0,1000),details:JSON.stringify(envelope),referenceIds:references})
        : await apiClient.marketing.createResource({organizationId:activeOrganizationId,kind:'content_item',name:contentTitle.trim(),summary:contentObjective.trim().slice(0,1000),details:JSON.stringify(envelope),status:'draft',referenceIds:references,tags:['content:'+contentType,'channel:'+contentChannel,'language:'+contentLanguage]});
      setResources(items=>[saved.data,...items.filter(item=>item.id!==saved.data.id)]);setContentSelectedId(saved.data.id);setNotice('Content saved as a draft.'); 
    }catch(err){setError(ERROR_MESSAGE(err));}finally{setContentSaving(false);}
  };
  const loadMarketingContent=(item:MarketingResourceRecord)=>{
    const data=parseContent(item);setContentSelectedId(item.id);setContentTitle(item.name);setContentDraft(data.content||item.details||'');setContentType(data.contentType||'social_post');setContentChannel(data.channel||'instagram');setContentLanguage(data.language||'English');setContentAudience(data.audience||'');setContentObjective(data.objective||item.summary||'');setContentCampaignId(data.campaignId||'');setContentMediaId(data.mediaAssetId||'');setContentSchedule(data.scheduledAt?new Date(data.scheduledAt).toISOString().slice(0,16):'');setContentRepurposeSource(data.sourceText||'');setContentConversationId('');
  };
  const requestMarketingContentApproval=async(item:MarketingResourceRecord)=>{
    if(!activeOrganizationId||!canManageMarketing)return;const data=parseContent(item);
    try{const result=await apiClient.approvals.create({organizationId:activeOrganizationId,sourceType:'manual',sourceExecutionId:item.id,title:'Approve content: '+item.name,actionSummary:'Review this saved marketing content draft for factual and brand compliance. Approval does not publish or schedule the content.',riskLevel:'low',requiredReviewerRole:'specialist_or_admin',originalPreview:data.content||item.details||'',proposedPreview:data.content||item.details||''});const next={...data,approvalId:result.approval.id,approvalStatus:'pending'};const saved=await apiClient.marketing.updateResource(item.id,{organizationId:activeOrganizationId,details:JSON.stringify(next)});setResources(v=>v.map(x=>x.id===item.id?saved.data:x));setNotice('Content sent to the existing Approval Center.');}catch(err){setError(ERROR_MESSAGE(err));}
  };
  const syncMarketingContentApproval=async(item:MarketingResourceRecord)=>{
    if(!activeOrganizationId)return;const data=parseContent(item);if(!data.approvalId)return;
    try{const detail=await apiClient.approvals.getDetail(activeOrganizationId,data.approvalId);const next={...data,approvalStatus:detail.approval.status};const saved=await apiClient.marketing.updateResource(item.id,{organizationId:activeOrganizationId,details:JSON.stringify(next)});setResources(v=>v.map(x=>x.id===item.id?saved.data:x));setNotice(detail.approval.status==='approved'?'Content approved for use; it remains a draft until published through an authorized integration.':'Approval status: '+detail.approval.status.replace('_',' ')+'.');}catch(err){setError(ERROR_MESSAGE(err));}
  };
  const loadStrategy=(item:MarketingResourceRecord)=>{
    setSelectedStrategyId(item.id);setStrategyName(item.name);setStrategyGoal(item.summary);setStrategyDraft(item.details||'');
    const goal=goalRecords.find(record=>item.referenceIds.includes(record.id));
    setSelectedGoalId(goal?.id||'');setStrategyConversationId('');
  };
  const goTo=(next:Section)=>{setSection(next);setError('');setNotice('');setCreateOpen(false);};
  const sectionLabel=SECTIONS.find(s=>s.id===section)?.label||'Marketing';
  const nonMarketingRoute:Partial<Record<Section,RouteId>>={integrations:'integrations',workflows:'workflows',analytics:'analytics',manager:'ai-workspace'};
  const counts={
    campaigns:resources.filter(r=>r.kind==='campaign').length,
    activeCampaigns:resources.filter(r=>r.kind==='campaign'&&r.status==='active').length,
    leads:resources.filter(r=>r.kind==='lead').length,
    strategies:resources.filter(r=>r.kind==='strategy').length
  };

  const renderUnavailable=()=>{
    const route=nonMarketingRoute[section];
    return <GlassCard className="sos-mkt-panel"><div className="sos-mkt-notice">{UNAVAILABLE[section]||'This channel is prepared in the Marketing catalog, but provider execution is not configured yet.'}</div>{route&&<Button variant="outline" onClick={()=>onNavigate(route)}>Open {route==='ai-workspace'?'AI Workspace':route==='analytics'?'Analytics':route==='workflows'?'Workflows':'Integrations'} <ArrowRight size={15}/></Button>}</GlassCard>;
  };
  const imageAssets=resources.filter(r=>r.kind==='media_asset'&&r.tags.includes('generated-image'));
  const selectedImageCapabilities=imageProviderConfiguration?.providers.find(item=>item.id===imageProvider)?.models.find(model=>model.model===imageModel);
  const selectedImageProvider=imageProviderConfiguration?.providers.find(item=>item.id===imageProvider);
  useEffect(()=>{
    const models=imageProviderConfiguration?.providers.find(item=>item.id===imageProvider)?.models||[];
    if(models.length&&!models.some(model=>model.model===imageModel))setImageModel(models[0].model);
    const current=models.find(model=>model.model===imageModel);
    if(current&&!current.outputFormats.includes(imageFormat))setImageFormat(current.outputFormats[0] as 'png'|'jpeg'|'webp');
    if(current&&!current.aspectRatios.includes(imageAspectRatio))setImageAspectRatio(current.aspectRatios[0]);
    if(current&&!current.resolutions.includes(imageResolution))setImageResolution(current.resolutions[0]);
  },[imageProviderConfiguration,imageProvider,imageModel,imageFormat,imageAspectRatio,imageResolution]);
  const videoAssets=resources.filter(r=>r.kind==='media_asset'&&r.tags.includes('generated-video'));
  const selectedVideoProvider=videoProviderConfiguration?.providers.find(item=>item.id===videoProvider);
  const videoModels=selectedVideoProvider?.models||[];
  const selectedVideoCapabilities=videoModels.find(item=>item.model===videoModel);
  useEffect(()=>{
    if(videoModels.length&&!videoModels.some(item=>item.model===videoModel))setVideoModel(videoModels[0].model);
    const current=videoModels.find(item=>item.model===videoModel);
    if(current&&!current.aspectRatios.includes(videoAspectRatio))setVideoAspectRatio(current.aspectRatios[0]);
    if(current&&!current.resolutions.includes(videoResolution))setVideoResolution(current.resolutions[0]);
    if(current&&!current.durations.includes(videoDuration))setVideoDuration(current.durations[0]);
  },[videoProviderConfiguration,videoProvider,videoModel,videoAspectRatio,videoResolution,videoDuration]);
  useEffect(()=>{
    if(!activeOrganizationId||!videoJob||!['queued','running'].includes(videoJob.status)||section!=='media-studio')return;
    let live=true;let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      try{const result=await apiClient.marketing.getVideoJob(activeOrganizationId,videoJob.id);if(!live)return;setVideoJob(result.data);
        if(result.data.status==='succeeded'){setNotice('Video generation completed. The MP4 is saved in this organization’s Media Library.');setRefreshToken(n=>n+1);return;}
        if(result.data.status==='failed'){setError(result.data.errorMessage||'Video generation failed.');return;}
      }catch(err){if(live)setError(ERROR_MESSAGE(err));}
      if(live)timer=setTimeout(()=>void poll(),5000);
    };
    timer=setTimeout(()=>void poll(),2000);return()=>{live=false;clearTimeout(timer);};
  },[videoJob?.id,videoJob?.status,activeOrganizationId,section]);
  const generateMarketingVideo=async()=>{
    if(!activeOrganizationId||!canManageMarketing||!videoPrompt.trim()||!selectedVideoProvider?.configured||!selectedVideoCapabilities)return;
    if(videoReferenceFile&&videoReferenceFile.size>7*1024*1024){setError('Reference image must be 7 MB or smaller.');return;}
    setVideoSubmitting(true);setError('');setNotice('');
    try{
      const profile=await apiClient.marketing.getBrandProfile(activeOrganizationId).catch(()=>({data:null}));
      const brandContext=profile.data?'\\n\\nBrand context: '+profile.data.brandName+'; colors '+profile.data.primaryColor+' and '+profile.data.secondaryColor+'; voice '+profile.data.voiceTraits.join(', ')+'. Guidelines: '+profile.data.brandGuidelines+'. Restrictions: '+profile.data.prohibitedClaims.join('; ')+'. Respect these brand constraints.':'';
      const extension=videoReferenceFile?.name.toLowerCase().split('.').pop();
      const mime=videoReferenceFile?.type||({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'} as Record<string,string>)[extension||''];
      if(videoReferenceFile&&(!mime||!['image/png','image/jpeg','image/webp'].includes(mime))){setError('Reference image must be PNG, JPEG or WebP.');return;}
      const referenceImage=videoReferenceFile?{fileName:videoReferenceFile.name,mimeType:mime as 'image/png'|'image/jpeg'|'image/webp',base64Data:await readFileAsBase64(videoReferenceFile)}:undefined;
      const result=await apiClient.marketing.createVideoJob({organizationId:activeOrganizationId,provider:videoProvider,model:videoModel,idempotencyKey:window.crypto.randomUUID(),allowFallback:allowVideoFallback,prompt:videoPrompt.trim()+brandContext,aspectRatio:videoAspectRatio,durationSeconds:videoDuration,resolution:videoResolution,referenceImage});
      if(activeOrgRef.current===activeOrganizationId){setVideoJob(result.data);setNotice('Video job queued. Status will update while the provider renders the clip.');}
    }catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setVideoSubmitting(false);}
  };
  const renderVideoStudio=()=> <GlassCard className="sos-mkt-panel">
    <h2 className="sos-h2">AI Video Studio</h2>
    <p className="sub">Create a marketing clip from a text prompt or reference image. Jobs run asynchronously; completed MP4 files are saved to your organization’s Media Library. Videos are never published automatically. Google Cloud Veo requires a service account and private output bucket.</p>
    {!videoProviderConfiguration?<p className="sub">Loading video provider capabilities…</p>:<div className="sos-mkt-form">
      <label>Provider<select value={videoProvider} onChange={e=>setVideoProvider(e.target.value as MarketingVideoProviderId)}>{videoProviderConfiguration.providers.map(p=><option key={p.id} value={p.id}>{p.id==='byteplus_seedance'?'BytePlus Seedance':'Google Cloud Veo'}{p.configured?'':' · credentials not configured'}</option>)}</select></label>
      <label>Model<select value={videoModel} onChange={e=>setVideoModel(e.target.value)}>{videoModels.map(m=><option key={m.model} value={m.model}>{m.model}</option>)}</select></label>
      {!selectedVideoProvider?.configured&&<p className="sub">Set the required provider credentials on the server: {videoProvider==='byteplus_seedance'?'BYTEPLUS_ARK_API_KEY':'GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON, and GOOGLE_CLOUD_VIDEO_STORAGE_URI'}.</p>}
      <label>Prompt<textarea rows={5} maxLength={4000} value={videoPrompt} onChange={e=>setVideoPrompt(e.target.value)} placeholder="Describe a shot or storyboard: list each scene, the action, camera movement, lighting and transition. Add the target channel and tone."/></label>
      <label>Reference image (optional)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>setVideoReferenceFile(e.target.files?.[0]||null)}/></label>
      <label><input type="checkbox" checked={allowVideoFallback} disabled={!videoProviderConfiguration.providers.some(p=>p.id!==videoProvider&&p.configured)} onChange={e=>setAllowVideoFallback(e.target.checked)}/> Allow fallback to another configured provider if the selected provider rejects this request</label>
      <label>Aspect ratio<select value={videoAspectRatio} onChange={e=>setVideoAspectRatio(e.target.value)}>{(selectedVideoCapabilities?.aspectRatios||['16:9']).map(v=><option key={v}>{v}</option>)}</select></label>
      <label>Duration<select value={videoDuration} onChange={e=>setVideoDuration(Number(e.target.value))}>{(selectedVideoCapabilities?.durations||[4]).map(v=><option key={v} value={v}>{v} seconds</option>)}</select></label>
      <label>Resolution<select value={videoResolution} onChange={e=>setVideoResolution(e.target.value)}>{(selectedVideoCapabilities?.resolutions||['720p']).map(v=><option key={v}>{v}</option>)}</select></label>
      <Button disabled={!canManageMarketing||videoSubmitting||videoJob?.status==='queued'||videoJob?.status==='running'||!selectedVideoProvider?.configured||!selectedVideoCapabilities||!videoPrompt.trim()} onClick={()=>void generateMarketingVideo()}><Sparkles size={15}/> {videoJob?.status==='succeeded'?'Generate another variation':'Generate video'}</Button>
      {!canManageMarketing&&<p className="sub">Marketing manage permission is required to generate videos.</p>}
    </div>}
    {videoJob&&<div className="sos-mkt-notice" role="status">Video job {videoJob.status}{videoJob.retryCount?' · '+videoJob.retryCount+' polling retries':''}{videoJob.estimatedCostUsd===null?' · Provider cost not reported':''}{videoJob.errorMessage?' · '+videoJob.errorMessage:''}</div>}
    <h3 className="sos-h2">Generated videos</h3>
    {loading?<p className="sub">Loading organization media…</p>:videoAssets.length===0?<p className="sub">No generated videos are saved for this organization yet.</p>:<div className="sos-mkt-grid">{videoAssets.map(asset=><article key={asset.id} className="sos-mkt-item"><strong>{asset.name}</strong><p className="sub">{asset.summary}</p><Button size="sm" variant="outline" onClick={()=>void apiClient.marketing.downloadVideo(activeOrganizationId!,asset.id)}>Download MP4</Button><Button size="sm" variant="outline" disabled={!canManageMarketing} onClick={()=>void removeResource(asset)}>Delete asset</Button></article>)}</div>}
  </GlassCard>;

  const generateMarketingImage=async()=>{
    if(!activeOrganizationId||!canManageMarketing||!imagePrompt.trim()||!selectedImageProvider?.configured||!selectedImageCapabilities)return;
    if(imageOperation==='edit'&&!imageReferenceFile){setError('Choose a reference image to edit.');return;}
    if(imageReferenceFile&&imageReferenceFile.size>7*1024*1024){setError('Reference image must be 7 MB or smaller.');return;}
    setImageSubmitting(true);setError('');setNotice('');
    try{
      const profile=await apiClient.marketing.getBrandProfile(activeOrganizationId).catch(()=>({data:null}));
      const brandContext=profile.data?'\n\nBrand context: '+profile.data.brandName+'; colors '+profile.data.primaryColor+' and '+profile.data.secondaryColor+'; voice '+profile.data.voiceTraits.join(', ')+'. Guidelines: '+profile.data.brandGuidelines+'. Restrictions: '+profile.data.prohibitedClaims.join('; ')+'. Respect these brand constraints.':'';
      const extension=imageReferenceFile?.name.toLowerCase().split('.').pop();
      const mime=imageReferenceFile?.type||({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'} as Record<string,string>)[extension||''];
      if(imageReferenceFile&&(!mime||!['image/png','image/jpeg','image/webp'].includes(mime))){setError('Reference image must be PNG, JPEG or WebP.');return;}
      const referenceImages=imageReferenceFile?[{fileName:imageReferenceFile.name,mimeType:mime as 'image/png'|'image/jpeg'|'image/webp',base64Data:await readFileAsBase64(imageReferenceFile)}]:[];
      const result=await apiClient.marketing.createImageJob({organizationId:activeOrganizationId,provider:imageProvider,model:imageModel,operation:imageOperation,prompt:imagePrompt.trim()+brandContext,aspectRatio:imageAspectRatio,resolution:imageResolution,outputFormat:imageFormat,variationCount:imageVariations,referenceImages});
      if(activeOrgRef.current===activeOrganizationId){setImageJob(result.data);setNotice('Image job queued. The result will appear only after the provider returns a verified image.');}
    }catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setImageSubmitting(false);}
  };
  useEffect(()=>{
    if(!imageJob||!['queued','running'].includes(imageJob.status)||section!=='media-studio')return;
    let live=true;let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{try{const result=await apiClient.marketing.getImageJob(activeOrganizationId,imageJob.id);if(!live)return;setImageJob(result.data);if(result.data.status==='succeeded'){setNotice('Image generation completed. Generated assets are saved in this organization’s Media Library.');setRefreshToken(n=>n+1);return;}if(result.data.status==='failed'){setError(result.data.errorMessage||'Image generation failed.');return;}}catch(err){if(live)setError(ERROR_MESSAGE(err));}if(live)timer=setTimeout(()=>void poll(),2000);};
    timer=setTimeout(()=>void poll(),1200);return()=>{live=false;clearTimeout(timer);};
  },[imageJob?.id,imageJob?.status,activeOrganizationId,section]);
  const renderImageStudio=()=> <div className="sos-mkt-root">
    <GlassCard className="sos-mkt-panel">
      <h2 className="sos-h2">AI Image Studio</h2>
      <p className="sub">Generate or edit images with organization brand context. Provider credentials stay on the server. Generated images remain media assets and are never published automatically.</p>
      {!imageProviderConfiguration?<p className="sub">Loading provider capabilities…</p>:<div className="sos-mkt-form">
        <label>Provider<select value={imageProvider} onChange={e=>setImageProvider(e.target.value as MarketingImageProviderId)}>{imageProviderConfiguration.providers.map(provider=><option key={provider.id} value={provider.id}>{provider.id==='openai'?'OpenAI':'Google Gemini'}{provider.configured?'':' · credentials not configured'}</option>)}</select></label>
        <label>Model<select value={imageModel} onChange={e=>setImageModel(e.target.value)}>{(selectedImageProvider?.models||[]).map(model=><option key={model.model} value={model.model}>{model.model}</option>)}</select></label>
        {!selectedImageProvider?.configured&&<p className="sub">This provider is not configured on the server. Set its API key to enable generation.</p>}
        {selectedImageProvider?.configured&&!selectedImageCapabilities&&<p className="sub">No supported models are currently available.</p>}
        <label>Operation<select value={imageOperation} onChange={e=>setImageOperation(e.target.value as 'generate'|'edit')}><option value="generate">Text to image</option><option value="edit">Edit with reference image</option></select></label>
        <label>Prompt<textarea rows={4} maxLength={4000} value={imagePrompt} onChange={e=>setImagePrompt(e.target.value)} placeholder="Describe the image, subject, composition and intended channel."/></label>
        <label>Reference image{imageOperation==='edit'?' (required)':' (optional)'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>setImageReferenceFile(e.target.files?.[0]||null)}/></label>
        <label>Aspect ratio<select value={imageAspectRatio} onChange={e=>setImageAspectRatio(e.target.value)}>{(selectedImageCapabilities?.aspectRatios||['1:1']).map(v=><option key={v}>{v}</option>)}</select></label>
        <label>Resolution<select value={imageResolution} onChange={e=>setImageResolution(e.target.value)}>{(selectedImageCapabilities?.resolutions||['1K']).map(v=><option key={v}>{v}</option>)}</select></label>
        <label>Format<select value={imageFormat} onChange={e=>setImageFormat(e.target.value as 'png'|'jpeg'|'webp')}>{(selectedImageCapabilities?.outputFormats||['png']).map(v=><option key={v}>{v}</option>)}</select></label>
        <label>Variations<select value={imageVariations} onChange={e=>setImageVariations(Number(e.target.value))}>{[1,2,3,4].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
        <Button disabled={!canManageMarketing||imageSubmitting||!selectedImageProvider?.configured||!selectedImageCapabilities||!imagePrompt.trim()||(imageOperation==='edit'&&!imageReferenceFile)} onClick={()=>void generateMarketingImage()}><Sparkles size={15}/> Generate images</Button>
        {!canManageMarketing&&<p className="sub">Marketing manage permission is required to generate images.</p>}
      </div>}
      {imageJob&&<div className="sos-mkt-notice" role="status">Job {imageJob.status} · {imageJob.completedCount}/{imageJob.requestedCount} generated · {imageJob.estimatedCostUsd===null?'Provider cost not reported':new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(imageJob.estimatedCostUsd)}{imageJob.errorMessage?' · '+imageJob.errorMessage:''}</div>}
    </GlassCard>
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Generated media</h2>
      {loading?<p className="sub">Loading organization media…</p>:imageAssets.length===0?<p className="sub">No generated images are saved for this organization yet.</p>:<div className="sos-mkt-grid">{imageAssets.map(asset=><article key={asset.id} className="sos-mkt-item"><strong>{asset.name}</strong><p className="sub">{asset.summary}</p>{imagePreviews[asset.id]?<img src={imagePreviews[asset.id]} alt={asset.name} style={{display:'block',maxWidth:'100%',maxHeight:320,objectFit:'contain'}}/>:<Button size="sm" variant="outline" disabled={imageSubmitting} onClick={()=>void loadImagePreview(asset.id)}>Load image</Button>}<Button size="sm" variant="outline" disabled={!canManageMarketing} onClick={()=>void removeResource(asset)}>Delete asset</Button></article>)}</div>}
    </GlassCard>
  </div>;
  const loadImagePreview=async(assetId:string)=>{
    if(!activeOrganizationId)return;setImageSubmitting(true);
    try{const result=await apiClient.marketing.getGeneratedImage(activeOrganizationId,assetId);if(activeOrgRef.current===activeOrganizationId)setImagePreviews(current=>({...current,[assetId]:'data:'+result.data.mimeType+';base64,'+result.data.base64Data}));}
    catch(err){if(activeOrgRef.current===activeOrganizationId)setError(ERROR_MESSAGE(err));}
    finally{if(activeOrgRef.current===activeOrganizationId)setImageSubmitting(false);}
  };
  const renderContent=()=> <div className="sos-mkt-root">
    <GlassCard className="sos-mkt-panel">
      <h2 className="sos-h2">AI Content Studio</h2>
      <p className="sub">Generate, edit and save channel-ready copy using the organization’s brand and Knowledge Hub context. Saved content remains a draft until an authorized publishing integration executes it.</p>
      <div className="sos-mkt-form">
        <label>Content title<input value={contentTitle} maxLength={160} onChange={e=>setContentTitle(e.target.value)} placeholder="Name this content item"/></label>
        <label>Content type<select value={contentType} onChange={e=>setContentType(e.target.value)}>{[['social_post','Social media post'],['ad_copy','Advertisement copy'],['headline','Marketing headlines'],['product_description','Product description'],['email_copy','Email copy'],['blog_article','Blog article'],['seo_content','SEO content'],['youtube_title','YouTube titles'],['youtube_description','YouTube description'],['video_script','Video script'],['short_video_script','Short-form video script'],['repurpose','Repurpose content'],['variations','Content variations']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
        <label>Channel<select value={contentChannel} onChange={e=>setContentChannel(e.target.value)}>{[['facebook','Facebook'],['instagram','Instagram'],['linkedin','LinkedIn'],['tiktok','TikTok'],['youtube','YouTube'],['email','Email'],['website_blog','Website / Blog'],['google_ads','Google Ads']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
        <label>Language<input value={contentLanguage} maxLength={80} onChange={e=>setContentLanguage(e.target.value)} placeholder="English, Sinhala, Tamil…"/></label>
        <label>Audience<input value={contentAudience} maxLength={1000} onChange={e=>setContentAudience(e.target.value)} placeholder="Who should this reach?"/></label>
        <label>Marketing objective<input value={contentObjective} maxLength={1000} onChange={e=>setContentObjective(e.target.value)} placeholder="What should the content achieve?"/></label>
        <label>Attach to campaign<select value={contentCampaignId} onChange={e=>setContentCampaignId(e.target.value)}><option value="">No campaign</option>{campaignRecords.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Attach media asset<select value={contentMediaId} onChange={e=>setContentMediaId(e.target.value)}><option value="">No media asset</option>{mediaRecords.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <label>Planning date and time<input type="datetime-local" value={contentSchedule} onChange={e=>setContentSchedule(e.target.value)}/></label>
        <label className="wide">Source text for repurposing<textarea rows={3} maxLength={8000} value={contentRepurposeSource} onChange={e=>setContentRepurposeSource(e.target.value)} placeholder="Optional source material"/></label>
        <label className="wide">Generated content<textarea rows={14} maxLength={12000} value={contentDraft} onChange={e=>setContentDraft(e.target.value)} placeholder="Generate or write content here. You can edit it before saving."/></label>
      </div>
      <div className="sos-mkt-inline-actions">
        <Button loading={contentGenerating} disabled={!canChat||!contentObjective.trim()} onClick={()=>void generateMarketingContent()}>Generate draft</Button>
        <Button variant="outline" loading={contentSaving} disabled={!canManageMarketing||!contentTitle.trim()||!contentDraft.trim()} onClick={()=>void saveMarketingContent()}>{contentSelectedId?'Save new version':'Save draft'}</Button>
        {contentSelectedId&&<Button size="sm" variant="outline" onClick={()=>{setContentSelectedId('');setContentDraft('');setContentTitle('');}}>New content</Button>}
      </div>
      <p className="sos-mkt-notice">Planning date is stored with the content and can be coordinated with its campaign. It does not publish or schedule a provider action.</p>
    </GlassCard>
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Saved content</h2>
      {contentRecords.length?contentRecords.map(item=>{const d=parseContent(item);return <div className="sos-mkt-row" key={item.id}><div><div className="sos-mkt-row-title">{item.name}</div><div className="sos-mkt-row-sub">{d.contentType||'Content'} · {d.channel||'No channel'} · {d.language||'English'} · Draft</div><div className="sos-mkt-row-sub">{(d.content||item.summary||'').slice(0,260)}{(d.content||'').length>260?'…':''}</div><div className="sos-mkt-row-sub">{d.campaignId?'Campaign linked · ':''}{d.mediaAssetId?'Media asset linked · ':''}{d.scheduledAt?'Planning date '+new Date(d.scheduledAt).toLocaleString():''}</div><details><summary>Revision history ({d.versions?.length||0})</summary>{d.versions?.map(v=><details key={v.version}><summary>Version {v.version} · {new Date(v.savedAt).toLocaleString()}</summary><pre className="sos-mkt-content-preview">{v.content}</pre></details>)}</details><StatusTag status={d.approvalStatus==='approved'?'ok':d.approvalStatus==='pending'?'wa':'off'} label={d.approvalStatus==='approved'?'Approved for use':d.approvalStatus==='pending'?'Approval pending':'Draft'}/></div><div className="sos-mkt-row-actions"><Button size="sm" variant="outline" disabled={!canManageMarketing} onClick={()=>loadMarketingContent(item)}>Edit</Button>{!d.approvalId&&<Button size="sm" variant="outline" disabled={!canManageMarketing} onClick={()=>void requestMarketingContentApproval(item)}>Request approval</Button>}{d.approvalId&&<Button size="sm" variant="outline" onClick={()=>void syncMarketingContentApproval(item)}>Sync approval</Button>}</div></div>;})
      :<EmptyState icon={<Sparkles size={20}/>} title="No saved content yet" description="Generate or write content, then save it as an editable draft."/>}
    </GlassCard>
  </div>;
  const renderItems=(items:MarketingResourceRecord[])=><div className="sos-mkt-list">{items.map(item=><div className="sos-mkt-row" key={item.id}><div><div className="sos-mkt-row-title">{item.name}</div><div className="sos-mkt-row-sub">{item.summary||'No description added.'}{item.tags.length>0?' · '+item.tags.join(', '):''}</div><div className="sos-mkt-row-sub">Updated {new Date(item.updatedAt).toLocaleDateString()}</div></div><div className="sos-mkt-row-actions"><StatusTag status={item.status==='active'?'ok':item.status==='draft'?'wa':item.status==='paused'?'wa':'off'} label={item.status}/>{item.kind==='campaign'&&<Button size="sm" variant="outline" disabled={saving||!canManageMarketing} onClick={()=>void duplicateCampaign(item)}>Duplicate</Button>}{item.kind==='campaign'&&item.status==='draft'&&<Button size="sm" variant="outline" disabled={saving||!canManageMarketing} onClick={()=>void moveCampaign(item,'planning')}>Plan</Button>}{item.kind==='campaign'&&item.status==='pending_approval'&&item.campaign?.approvalId&&<Button size="sm" variant="outline" disabled={saving||!canManageMarketing} onClick={()=>void syncCampaignApproval(item)}>Sync approval</Button>}{item.kind==='campaign'&&item.status==='planning'&&<Button size="sm" variant="outline" disabled={saving||!canManageMarketing} onClick={()=>void requestCampaignApproval(item)}>Request approval</Button>}<Button size="sm" variant="outline" disabled={saving} onClick={()=>void editResource(item)}>Edit</Button><Button size="sm" variant="outline" disabled={saving} onClick={()=>void removeResource(item)} aria-label={'Delete '+item.name}><Trash2 size={14}/></Button></div></div>)}</div>;
  const renderCreate=()=>createOpen&&<GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Create {sectionLabel.replace(/s$/,'')}</h2><div className="sos-mkt-form"><label>Name<input value={newName} maxLength={160} onChange={e=>setNewName(e.target.value)} /></label><label className="wide">Summary<textarea value={newSummary} maxLength={1000} rows={3} onChange={e=>setNewSummary(e.target.value)} /></label></div><div className="sos-mkt-inline-actions"><Button loading={saving} disabled={!newName.trim()} onClick={()=>void createResource()}>Create draft</Button><Button variant="outline" onClick={()=>setCreateOpen(false)}>Cancel</Button></div></GlassCard>;

  const renderOverview=()=> <div className="sos-mkt-root">
    <div className="sos-mkt-filterbar">
      <label>Created from<input type="date" value={fromDate} onChange={e=>setFromDate(e.target.value)}/></label>
      <label>Created to<input type="date" value={toDate} onChange={e=>setToDate(e.target.value)}/></label>
      <label>Campaign<select value={campaignFilter} onChange={e=>setCampaignFilter(e.target.value)}><option value="">All campaigns</option>{campaigns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Channel<select value={channelFilter} onChange={e=>setChannelFilter(e.target.value)}><option value="">All channels</option>{Array.from(new Set([...channelRecords.map(r=>r.name),...resources.flatMap(r=>r.tags)])).map(t=><option key={t} value={t}>{t}</option>)}</select></label>
      <Button size="sm" variant="outline" onClick={()=>{setFromDate('');setToDate('');setCampaignFilter('');setChannelFilter('');}}>Clear filters</Button>
    </div>
    <div className="sos-mkt-kpis">
      <GlassCard className="sos-mkt-kpi"><div className="sos-mkt-kpi-label">Active campaigns</div><div className="sos-mkt-kpi-value">{counts.activeCampaigns}</div></GlassCard>
      <GlassCard className="sos-mkt-kpi"><div className="sos-mkt-kpi-label">Campaign records in view</div><div className="sos-mkt-kpi-value">{counts.campaigns}</div></GlassCard>
      <GlassCard className="sos-mkt-kpi"><div className="sos-mkt-kpi-label">Lead records in view</div><div className="sos-mkt-kpi-value">{counts.leads}</div></GlassCard>
      <GlassCard className="sos-mkt-kpi"><div className="sos-mkt-kpi-label">Reach / engagement / conversion / spend</div><div className="sos-mkt-kpi-value" style={{fontSize:15}}>Not available</div></GlassCard>
    </div>
    <div className="sos-mkt-two-col">
      <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Campaign records</h2>{campaigns.length?<div className="sos-mkt-list">{campaigns.map(c=><div className="sos-mkt-row" key={c.id}><span className="sos-mkt-row-title">{c.name}</span><StatusTag status={c.status==='active'?'ok':c.status==='draft'?'wa':'off'} label={c.status}/></div>)}</div>:<p className="sub">No campaign records yet. Add a campaign to begin tracking it here.</p>}<div className="sos-mkt-notice"><BarChart3 size={15}/> Performance charts appear when the backend provides real campaign metrics.</div></GlassCard>
      <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Recent marketing activity</h2>{visible.length?renderItems(visible.slice(0,5)):<p className="sub">No matching Marketing records in this organization.</p>}<div className="sos-mkt-inline-actions"><Button size="sm" onClick={()=>goTo('campaigns')}><Plus size={15}/> New campaign</Button><Button size="sm" variant="outline" onClick={()=>goTo('content')}>Create content</Button></div></GlassCard>
    </div>
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Scheduled campaigns & pending approvals</h2><p className="sub">The current Marketing API does not expose schedules or approval queue records. No estimates are shown here.</p></GlassCard>
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">AI recommendations</h2><p className="sub">Recommendations are not available until campaign performance data is connected.</p><Button variant="outline" onClick={()=>onNavigate('ai-workspace')}><Sparkles size={15}/> Open AI Workspace</Button></GlassCard>
  </div>;


  const renderSourceRows=()=> <div className="sos-mkt-list">{brandSources.map(source=><div className="sos-mkt-row" key={source.id}><div><div className="sos-mkt-row-title">{source.title}</div><div className="sos-mkt-row-sub">{source.fileName} · {source.processingStatus}{source.errorMessage?' · '+source.errorMessage:''}</div></div><div className="sos-mkt-row-actions">{source.mimeType.startsWith('image/')&&<><Button size="sm" variant="outline" disabled={saving||!brand} onClick={()=>void updateBrandAsset(source.id,true)}>Use as logo</Button><Button size="sm" variant="outline" disabled={saving||!brand} onClick={()=>void updateBrandAsset(source.id,false)}>Add image</Button></>}</div></div>)}</div>;
  const renderBrandKnowledge=()=>!brand?<p className="sub">Loading brand and business knowledge…</p>:<div className="sos-mkt-root">
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Company and brand profile</h2><div className="sos-mkt-form">
      <label>Brand name<input maxLength={160} value={brand.brandName} onChange={e=>setBrand({...brand,brandName:e.target.value})}/></label>
      <label>Industry<input maxLength={100} value={brand.industry} onChange={e=>setBrand({...brand,industry:e.target.value})}/></label>
      <label>Website URL<input maxLength={300} placeholder="https://" value={brand.websiteUrl} onChange={e=>setBrand({...brand,websiteUrl:e.target.value})}/></label>
      <label>Tagline<input maxLength={300} value={brand.tagline} onChange={e=>setBrand({...brand,tagline:e.target.value})}/></label>
      <label className="wide">Company information<textarea maxLength={2000} rows={3} value={brand.companyDescription} onChange={e=>setBrand({...brand,companyDescription:e.target.value})}/></label>
      <label className="wide">Products and services overview<textarea maxLength={1000} rows={3} value={brand.audienceSummary} onChange={e=>setBrand({...brand,audienceSummary:e.target.value})}/></label>
      <label>Target markets<textarea rows={2} value={brand.targetMarkets.join(', ')} onChange={e=>setBrandList('targetMarkets',e.target.value)}/></label>
      <label>Customer profiles<textarea rows={2} value={brand.customerProfiles.join(', ')} onChange={e=>setBrandList('customerProfiles',e.target.value)}/></label>
      <label>Pricing information<textarea maxLength={2000} rows={3} value={brand.pricingInformation} onChange={e=>setBrand({...brand,pricingInformation:e.target.value})}/></label>
      <label>Unique selling propositions<textarea rows={3} value={brand.uniqueSellingPropositions.join(', ')} onChange={e=>setBrandList('uniqueSellingPropositions',e.target.value)}/></label>
      <label>Brand voice traits<textarea rows={2} value={brand.voiceTraits.join(', ')} onChange={e=>setBrandList('voiceTraits',e.target.value)}/></label>
      <label>Marketing restrictions<textarea rows={2} value={brand.prohibitedClaims.join(', ')} onChange={e=>setBrandList('prohibitedClaims',e.target.value)}/></label>
      <label className="wide">Brand guidelines<textarea maxLength={4000} rows={4} value={brand.brandGuidelines} onChange={e=>setBrand({...brand,brandGuidelines:e.target.value})}/></label>
      <label>Primary brand color<input type="color" value={brand.primaryColor} onChange={e=>setBrand({...brand,primaryColor:e.target.value})}/></label>
      <label>Secondary brand color<input type="color" value={brand.secondaryColor} onChange={e=>setBrand({...brand,secondaryColor:e.target.value})}/></label>
    </div><p className="sub">Logo asset: {brand.logoAssetId||'Not selected'}</p><div className="sos-mkt-inline-actions"><Button loading={saving} onClick={()=>void saveBrandProfile()}>Save brand profile</Button></div></GlassCard>
    <div className="sos-mkt-two-col">
      <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Products and services</h2><label>Name<input value={newName} maxLength={160} onChange={e=>setNewName(e.target.value)}/></label><label>Description, features and pricing<textarea value={newSummary} maxLength={1000} rows={3} onChange={e=>setNewSummary(e.target.value)}/></label><Button loading={saving} disabled={!newName.trim()} onClick={()=>void createResource('product_service')}>Add product or service</Button>{renderItems(resources.filter(r=>r.kind==='product_service'))}</GlassCard>
      <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Competitor information</h2><label>Competitor name<input value={newName} maxLength={160} onChange={e=>setNewName(e.target.value)}/></label><label>Notes<textarea value={newSummary} maxLength={1000} rows={3} onChange={e=>setNewSummary(e.target.value)}/></label><Button loading={saving} disabled={!newName.trim()} onClick={()=>void createResource('competitor')}>Add competitor</Button>{renderItems(resources.filter(r=>r.kind==='competitor'))}</GlassCard>
    </div>
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Brand documents, logo and images</h2>
      {!canViewKnowledge?<p className="sub">Knowledge Hub access is required to view reference documents and assets.</p>:!brandCollection?<><p className="sub">Marketing reference files use the existing organization Knowledge Hub collection and retrieval service.</p>{canManageKnowledge&&<Button loading={saving} onClick={()=>void createBrandCollection()}>Create Marketing reference collection</Button>}</>:<>
        {canManageKnowledge&&<div className="sos-mkt-inline-actions"><input type="file" accept=".pdf,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp" onChange={e=>setBrandAssetFile(e.target.files?.[0]||null)}/><Button loading={saving} disabled={!brandAssetFile} onClick={()=>void uploadBrandAsset()}>Upload document or image</Button></div>}
        {brandSources.length?renderSourceRows():<p className="sub">No Marketing reference files uploaded for this organization.</p>}<Button size="sm" variant="outline" onClick={()=>onNavigate('knowledge')}>Manage reference files in Knowledge Hub</Button>
        <div className="sos-mkt-filterbar"><label>Search Marketing knowledge<input value={knowledgeQuery} onChange={e=>setKnowledgeQuery(e.target.value)} placeholder="What does the brand say about…"/></label><Button loading={saving} disabled={!knowledgeQuery.trim()} onClick={()=>void findBrandKnowledge()}>Retrieve relevant passages</Button></div>
        {knowledgeHits.map(hit=><div key={hit.chunkId} className="sos-mkt-row"><div><div className="sos-mkt-row-title">{hit.sourceTitle}</div><div className="sos-mkt-row-sub">{hit.snippet}</div></div></div>)}
      </>}
    </GlassCard>
  </div>;

  const renderSettings=()=>!settings?<p className="sub">Loading organization Marketing settings…</p>:<div className="sos-mkt-two-col">
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Marketing operation</h2><label className="sos-mkt-row"><span>Marketing module enabled</span><input type="checkbox" checked={settings.enabled} onChange={e=>setSettings({...settings,enabled:e.target.checked})}/></label><label className="sos-mkt-row"><span>Require approval before external writes</span><input type="checkbox" checked={settings.approvalRequiredForExternalWrites} onChange={e=>setSettings({...settings,approvalRequiredForExternalWrites:e.target.checked})}/></label><label className="sos-mkt-filterbar">Default mode<select value={settings.defaultMode} onChange={e=>setSettings({...settings,defaultMode:e.target.value as 'assistant'|'autonomous'})}><option value="assistant">Assistant</option><option value="autonomous">Autonomous</option></select></label><p className="sub">Autonomy budget defaults remain zero until you configure them through the API. External actions still require approval.</p></GlassCard>
    <div className="sos-mkt-inline-actions"><Button loading={saving} onClick={()=>void saveSettings()}>Save Marketing settings</Button></div>
  </div>;

  const renderStrategy=()=> <div className="sos-mkt-root">
    <div className="sos-mkt-two-col">
      <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Marketing objective</h2>
        <label className="sos-mkt-strategy-field">Saved objective<select value={selectedGoalId} onChange={e=>{const id=e.target.value;setSelectedGoalId(id);setStrategyConversationId('');const selected=goalRecords.find(goal=>goal.id===id);if(selected)setStrategyGoal(selected.summary);}}><option value="">New objective</option>{goalRecords.map(goal=><option key={goal.id} value={goal.id}>{goal.name}</option>)}</select></label>
        <label className="sos-mkt-strategy-field">Objective<textarea rows={4} maxLength={1000} value={strategyGoal} onChange={e=>{const value=e.target.value;setStrategyGoal(value);setStrategyConversationId('');if(selectedStrategy&&selectedStrategy.summary!==value){setSelectedStrategyId('');setStrategyName('');setStrategyDraft('');}}} placeholder="Describe the business outcome you want to achieve"/></label>
        <label className="sos-mkt-strategy-field">Strategy name<input maxLength={160} value={strategyName} onChange={e=>setStrategyName(e.target.value)} placeholder="Optional; defaults to the objective"/></label>
        <div className="sos-mkt-two-col">
          <label className="sos-mkt-strategy-field">Planning mode<select value={strategyMode} onChange={e=>setStrategyMode(e.target.value as 'assistant'|'autonomous')}><option value="assistant">Assistant</option><option value="autonomous">Autonomous</option></select></label>
          <label className="sos-mkt-strategy-field">Planning horizon<input value={strategyTimeline} maxLength={80} onChange={e=>setStrategyTimeline(e.target.value)} placeholder="e.g. 90 days"/></label>
        </div>
        <label className="sos-mkt-strategy-field">Budget cap (${activeBundle?.profile.currency||'USD'})<input type="number" min="0" step="0.01" value={strategyBudget} onChange={e=>setStrategyBudget(e.target.value)} placeholder="Leave blank if undecided"/></label>
        {strategyMode==='autonomous'&&<p className="sos-mkt-notice">Autonomous planning requires a saved, approved objective. This flow only drafts plans; it does not launch campaigns or spend money.</p>}
        {!canChat&&<p className="sos-mkt-error">AI chat permission is required to generate or review a strategy.</p>}
        <div className="sos-mkt-inline-actions"><Button variant="outline" loading={saving} disabled={!canManageMarketing||!strategyGoal.trim()} onClick={()=>void saveGoal()}>Save objective</Button><Button loading={strategyGenerating} disabled={!canChat||saving||!strategyGoal.trim()||(strategyMode==='autonomous'&&(!selectedGoal||selectedGoal.summary!==strategyGoal.trim()))} onClick={()=>void runStrategyAi('generate')}>{strategyDraft?'Revise with AI':'Generate strategy'}</Button></div>
      </GlassCard>
      <GlassCard className="sos-mkt-panel"><div className="sos-mkt-panel-head"><h2 className="sos-h2">Saved strategies</h2><Button size="sm" variant="outline" disabled={loading} onClick={()=>setRefreshToken(value=>value+1)}><RefreshCw size={14}/> Refresh</Button></div>
        {loading?<p className="sub">Loading saved strategies…</p>:strategyRecords.length?strategyRecords.map(item=><button type="button" key={item.id} className="sos-mkt-strategy-saved" onClick={()=>loadStrategy(item)}><span><strong>{item.name}</strong><small>{item.summary}</small></span><StatusTag status={item.status==='active'?'ok':item.status==='draft'?'wa':'off'} label={item.status==='active'?'approved':item.status}/></button>):<p className="sub">No saved strategies yet. Generate and save one to begin.</p>}
      </GlassCard>
    </div>
    <GlassCard className="sos-mkt-panel"><div className="sos-mkt-panel-head"><div><h2 className="sos-h2">Strategy draft</h2><p className="sub">Uses the existing AI chat with automatic Orchestrator routing when available, plus the saved brand profile and organization Knowledge Hub. Market information without source evidence is marked as unknown or a hypothesis.</p></div><div className="sos-mkt-inline-actions">
      <Button size="sm" variant="outline" loading={strategyGenerating} disabled={!canChat||!strategyDraft.trim()} onClick={()=>void runStrategyAi('review')}>Review performance</Button>
    </div></div>
      <label className="sos-mkt-strategy-field">Editable strategy<textarea className="sos-mkt-strategy-editor" maxLength={20000} value={strategyDraft} onChange={e=>setStrategyDraft(e.target.value)} placeholder="Generate a strategy or write/edit one here. Evidence, assumptions, and unknowns should remain clearly labeled."/></label>
      <div className="sos-mkt-inline-actions"><Button loading={saving} disabled={!canManageMarketing||!strategyGoal.trim()||!strategyDraft.trim()} onClick={()=>void saveStrategy()}>Save draft</Button>{selectedStrategy&&selectedStrategy.status!=='active'&&<Button variant="outline" loading={saving} disabled={!canManageMarketing} onClick={()=>void approveStrategy()}>Approve strategy</Button>}{selectedStrategy?.status==='active'&&<StatusTag status="ok" label="Approved"/>}<Button variant="outline" loading={saving} disabled={!canManageMarketing||!selectedStrategy||selectedStrategy.status!=='active'} onClick={()=>void createCampaignFromStrategy()}>Convert to draft campaign</Button></div>
    </GlassCard>
    <GlassCard className="sos-mkt-panel"><h2 className="sos-h2">Performance review inputs</h2><p className="sub">Marketing performance endpoints are not available yet. Add actual results from your reporting tools; if left blank, the review will state that evidence is unavailable.</p><label className="sos-mkt-strategy-field">Observed results<textarea rows={3} maxLength={3000} value={performanceNotes} onChange={e=>setPerformanceNotes(e.target.value)} placeholder="Paste verified outcomes or leave blank"/></label></GlassCard>
  </div>;

  let body: ReactNode;
  if(section==='strategy')body=renderStrategy();
  else if(section==='brand')body=renderBrandKnowledge();
  else if(section==='overview')body=renderOverview();
  else if(section==='settings')body=renderSettings();
  else if(section==='content')body=renderContent();
  else if(section==='media-studio')body=<>{renderImageStudio()}{renderVideoStudio()}</>;
  else if(['youtube','workflows','analytics','manager','integrations'].includes(section))body=section==='integrations'?<GlassCard className="sos-mkt-panel"><p className="sub">Manage provider connections using the existing organization integration system.</p><Button onClick={()=>onNavigate('integrations')}>Open Integrations</Button></GlassCard>:renderUnavailable();
  else body=<div className="sos-mkt-root">
    <div className="sos-mkt-filterbar"><label>Search<input type="search" placeholder="Search name, summary, tags" value={query} onChange={e=>setQuery(e.target.value)}/></label><label>Status<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">All statuses</option>{['draft','planning','pending_approval','approved','scheduled','active','paused','completed','cancelled','failed','archived'].map(s=><option key={s}>{s}</option>)}</select></label><Button size="sm" variant="outline" onClick={()=>setRefreshToken(n=>n+1)}><RefreshCw size={14}/> Refresh</Button><Button size="sm" onClick={()=>setCreateOpen(true)}><Plus size={14}/> New {sectionLabel.replace(/s$/,'')}</Button></div>
    {renderCreate()}
    {loading?<GlassCard className="sos-mkt-panel"><p className="sub">Loading organization Marketing records…</p></GlassCard>:visible.length?renderItems(visible):<EmptyState icon={<Megaphone size={20}/>} title={'No '+sectionLabel.toLowerCase()+' yet'} description="Create a real organization Marketing record to get started." actionLabel="Create first item" onAction={()=>setCreateOpen(true)}/>}
  </div>;

  return <div className="sos-mkt-root">
    <PageHeader title={section==='overview'?'Marketing':sectionLabel} subtitle={activeBundle?.organization.name ? `Marketing workspace · ${activeBundle.organization.name}` : 'Marketing workspace'} actions={<Button size="sm" variant="outline" onClick={()=>setRefreshToken(n=>n+1)} disabled={loading}><RefreshCw size={14}/> Refresh</Button>}/>
    <nav className="sos-mkt-subnav" aria-label="Marketing sections">{SECTIONS.map(item=><button type="button" key={item.id} className={'sos-mkt-tab '+(section===item.id?'on':'')} aria-current={section===item.id?'page':undefined} onClick={()=>goTo(item.id)}>{item.label}</button>)}</nav>
    {error&&<div className="sos-mkt-error" role="alert">{error}</div>}{notice&&<div className="sos-mkt-notice" role="status">{notice}</div>}
    {!activeOrganizationId?<EmptyState title="Select an organization" description="Choose an organization workspace to view and manage Marketing records."/>:body}
  </div>;
}
