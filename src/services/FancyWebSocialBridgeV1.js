'use strict';
// Fancy web-first bridge. No scheduler or server.js imports.
// Editorial-feed is the source; only independently reviewed, verified, expressly
// social-approved articles are eligible. Never auto-retry ambiguous Meta outcomes.
const {prepareFacebookJob,createFacebookLinkAdapter}=require('./FancyFacebookDistributorV1');
const {createFancyDistributionStore}=require('./FancyDistributionStoreV1');
const {createFancyFacebookWorkflow}=require('./FancyFacebookWorkflowV1');
const {stageFromReviewedFeed}=require('./FancyWebSocialStagingPreviewV1');
const ORIGIN='https://www.fancybyroxette.com';
const FEED=ORIGIN+'/editorial-feed.json';
const PAGE='2645809545432358';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function eligible(entry) {
  if(!entry||entry.status!=='published'||entry.distributionApproved!==true||
    entry.category!=='HOME'||typeof entry.slug!=='string'||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug)||
    typeof entry.title!=='string'||!entry.title.trim()||
    typeof entry.summary!=='string'||!entry.summary.trim()||
    typeof entry.reviewed_by!=='string'||!entry.reviewed_by.trim()||
    typeof entry.approved_at!=='string'||!Number.isFinite(Date.parse(entry.approved_at))||
    !Number.isSafeInteger(entry.revision)||entry.revision<1) return false;
  return entry.url===ORIGIN+'/home/'+entry.slug+'/';
}
function asArticle(e) {
  return {status:'published',distributionApproved:true,revision:e.revision,
    category:'HOME',slug:e.slug,title:e.title,summary:e.summary,publishedUrl:e.url};
}
async function safeFetch(fetchImpl,url) {
  const r=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error('Public source unavailable: HTTP '+r.status);
  return r;
}
async function readFeed(fetchImpl) {
  const r=await safeFetch(fetchImpl,FEED);
  const f=await r.json();
  if(f?.schema_version!==1||f.category!=='HOME'||!Array.isArray(f.articles))
    throw new Error('Unrecognized Fancy editorial feed');
  return f.articles.slice(0,100);
}
async function verifyArticle(fetchImpl,entry) {
  const html=await (await safeFetch(fetchImpl,entry.url)).text();
  if(!html.includes('<title>'+esc(entry.title)+' | Fancy By Roxette</title>')||
     !html.includes('rel="canonical" href="'+entry.url+'"'))
    throw new Error('Article title/canonical not verified: '+entry.slug);
}
async function runBridge({fetchImpl=globalThis.fetch,store=null,adapter=null,publicationObserver=null,
  dryRun=true,autoSend=false,limit=5}={}) {
  if(typeof fetchImpl!=='function'||!Number.isInteger(limit)||limit<1||limit>25)
    throw new Error('Invalid bridge configuration');
  if(!dryRun&&(!store||!adapter))throw new Error('Live bridge requires PostgreSQL store and Facebook adapter');
  if(dryRun&&autoSend)throw new Error('Cannot send during dry run');
  const entries=await readFeed(fetchImpl);
  const results=[];
  let handled=0;
  for(const e of entries) {
    if(handled>=limit)break;
    if(!eligible(e))continue;
    const job=prepareFacebookJob(asArticle(e));
    if(dryRun){
      await verifyArticle(fetchImpl,e);
      results.push({slug:e.slug,state:'DRY_RUN',wouldStage:true,wouldPost:false});
      handled++;
      continue;
    }
    let staged;
    try{
      // Validates the public, reviewed image hash and stages independent
      // Facebook/Instagram queue jobs. Instagram stays pending review here.
      staged=await stageFromReviewedFeed({entry:e,store,fetchImpl});
    }catch(error){
      results.push({slug:e.slug,state:'image_or_review_blocked',posted:false,
        reason:String(error.message||error).slice(0,200)});
      continue;
    }
    const state=await store.get(job.idempotencyKey);
    const instagramState=await store.get(staged.instagramKey);
    if(!state||!instagramState)throw new Error('Distribution job missing after staging: '+e.slug);
    const instagram={state:instagramState.state,queued:staged.instagram.inserted};
    // Terminal Facebook jobs are diagnostic only. A newly queued Instagram job
    // still consumes the article slot, but is never approved or sent here.
    if(['published','outcome_unknown','sending','failed'].includes(state.state)){
      results.push({slug:e.slug,state:state.state,posted:false,instagram});
      if(staged.instagram.inserted)handled++;
      continue;
    }
    if(!autoSend){
      if(staged.facebook.inserted||staged.instagram.inserted){
        results.push({slug:e.slug,state:state.state,posted:false,instagram});
        handled++;
      }
      continue;
    }
    const flow=createFancyFacebookWorkflow({store,adapter});
    if(state.state==='pending_review')await flow.approve(job.idempotencyKey);
    const sent=await flow.send(job,{explicitAuthorization:true});
    let analyticsRecorded=false;
    if(sent.sent&&publicationObserver){
      try{
        await publicationObserver.observeFacebookPublication({category:'HOME',headline:e.title,
          visualStrategy:e.visual?.artStyle||e.visual?.strategy||null,
          externalPostId:sent.externalPostId,articleSlug:e.slug});
        analyticsRecorded=true;
      }catch(_error){}
    }
    results.push({slug:e.slug,state:sent.sent?'published':'not_sent',
      posted:sent.sent===true,analyticsRecorded,instagram});
    handled++;
  }
  return {mode:dryRun?'DRY_RUN':autoSend?'LIVE_SEND':'LIVE_STAGE',
    processed:handled,results};
}
module.exports={FEED,eligible,readFeed,verifyArticle,runBridge};
