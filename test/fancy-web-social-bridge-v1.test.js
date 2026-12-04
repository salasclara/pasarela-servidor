'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {eligible,runBridge,FEED}=require('../src/services/FancyWebSocialBridgeV1');
const URL='https://www.fancybyroxette.com/home/orden-sin-desorden/';
const imageBytes=Buffer.from('ffd8ffe000010203','hex');
const imageHash=crypto.createHash('sha256').update(imageBytes).digest('hex');
const imageUrl='https://www.fancybyroxette.com/images/home/orden-sin-desorden.jpg';
const good={slug:'orden-sin-desorden',category:'HOME',status:'published',
  title:'Orden sin desorden',summary:'Una prueba de integración editorial.',
  url:URL,reviewed_by:'editor',approved_at:'2026-11-12T16:00:00Z',
  revision:1,distributionApproved:true,
  visual:{url:imageUrl,sha256:imageHash,rightsReviewed:true,reviewedBy:'editor',
    reviewedAt:'2026-11-12T16:00:00Z'}};
const next={...good,slug:'cocina-en-calma',title:'Cocina en calma',
  url:'https://www.fancybyroxette.com/home/cocina-en-calma/',
  visual:{...good.visual,url:'https://www.fancybyroxette.com/images/home/cocina-en-calma.jpg'}};
const feed=articles=>({schema_version:1,category:'HOME',articles});
function mockedFetch(articles,wrong=false) {
  const pages=new Map(articles.map(a=>[a.url,
    '<html><head><link rel="canonical" href="'+a.url+'"><title>'+
    (wrong?'Wrong':a.title+' | Fancy By Roxette')+'</title></head></html>']));
  const images=new Set(articles.map(a=>a.visual?.url).filter(Boolean));
  return async url=>{
    if(url===FEED)return {ok:true,json:async()=>feed(articles)};
    if(pages.has(url))return {ok:true,text:async()=>pages.get(url)};
    if(images.has(url))return new Response(imageBytes,{headers:{'content-type':'image/jpeg'}});
    throw Error('Unexpected URL '+url);
  };
}
function fakeStore(){
  const jobs=new Map();
  return {
    jobs,
    async enqueue(j){if(jobs.has(j.idempotencyKey))return {inserted:false};
      jobs.set(j.idempotencyKey,{state:'pending_review',payload:j});return {inserted:true};},
    async get(k){return jobs.get(k)||null;},
    async approve(k){const v=jobs.get(k);if(v.state==='pending_review')v.state='approved';return v;},
    async reserve(k){const v=jobs.get(k);if(v.state!=='approved')return null;v.state='sending';return v;},
    async markPublished(k,id){const v=jobs.get(k);v.state='published';v.external_post_id=id;return v;},
    async markUnknown(k){const v=jobs.get(k);v.state='outcome_unknown';return v;}
  };
}
async function main(){
  assert.equal(eligible(good),true);
  assert.equal(eligible({...good,distributionApproved:false}),false);
  assert.equal(eligible({...good,reviewed_by:null}),false);
  assert.equal(eligible({...good,url:'https://other.example/home/orden-sin-desorden/'}),false);
  assert.equal(eligible({...good,status:'draft'}),false);
  assert.equal(eligible({...good,revision:0}),false);
  const store=fakeStore();let sends=0;
  const adapter={async publish(){sends++;return {posted:true,externalPostId:'page_'+sends};}};
  let observed=0;
  const publicationObserver={async observeFacebookPublication(){observed++;}};
  const dry=await runBridge({fetchImpl:mockedFetch([good]),dryRun:true,publicationObserver});
  assert.equal(dry.mode,'DRY_RUN');assert.equal(dry.results[0].wouldPost,false);assert.equal(observed,0);
  assert.equal(store.jobs.size,0);
  const blockedImage=fakeStore();
  const blockedPreview=await runBridge({fetchImpl:mockedFetch([{...good,visual:null}]),
    store:blockedImage,adapter,dryRun:false,autoSend:false});
  assert.equal(blockedPreview.results[0].state,'image_or_review_blocked');
  assert.equal(blockedImage.jobs.size,0,'unreviewed image stages neither platform');
  const staged=await runBridge({fetchImpl:mockedFetch([good,{...good,slug:'unreviewed',
      url:'https://www.fancybyroxette.com/home/unreviewed/',distributionApproved:false}]),
    store,adapter,dryRun:false,autoSend:false});
  assert.equal(staged.mode,'LIVE_STAGE');assert.equal(staged.results[0].state,'pending_review');
  assert.equal(staged.results[0].instagram.state,'pending_review');
  assert.equal(staged.results[0].instagram.queued,true);
  assert.equal(sends,0);assert.equal(observed,0);
  const sent=await runBridge({fetchImpl:mockedFetch([good]),store,adapter,publicationObserver,
    dryRun:false,autoSend:true});
  assert.equal(sent.results[0].state,'published');assert.equal(sends,1);
  assert.equal(sent.results[0].instagram.state,'pending_review');
  assert.equal(observed,1);assert.equal(sent.results[0].analyticsRecorded,true);
  const rerun=await runBridge({fetchImpl:mockedFetch([good]),store,adapter,dryRun:false,autoSend:true});
  assert.equal(rerun.results[0].posted,false);assert.equal(sends,1);

  // An old published feed item with its existing IG queue cannot consume the
  // new slot's capacity or prevent one later approved article being handled.
  const mixed=fakeStore();
  mixed.jobs.set('fancy-v1:facebook:HOME:orden-sin-desorden:1',{state:'published'});
  mixed.jobs.set('fancy-v1:instagram:HOME:orden-sin-desorden:1',{state:'pending_review'});
  const before=sends;
  const oneSlot=await runBridge({fetchImpl:mockedFetch([good,next]),store:mixed,adapter,
    dryRun:false,autoSend:true,limit:1});
  assert.equal(oneSlot.processed,1);
  assert.equal(oneSlot.results.find(x=>x.slug===next.slug).posted,true);
  assert.equal(oneSlot.results.find(x=>x.slug===next.slug).instagram.state,'pending_review');
  assert.equal(sends,before+1,'at most one new Facebook article is sent in a slot');
  const repeat=await runBridge({fetchImpl:mockedFetch([good,next]),store:mixed,adapter,
    dryRun:false,autoSend:true,limit:1});
  assert.equal(repeat.results.find(x=>x.slug===next.slug).posted,false);
  assert.equal(sends,before+1,'rerun cannot duplicate the published article');

  const blocked=fakeStore();
  blocked.jobs.set('fancy-v1:facebook:HOME:orden-sin-desorden:1',{state:'outcome_unknown'});
  const bad=await runBridge({fetchImpl:mockedFetch([good]),store:blocked,adapter,
    dryRun:false,autoSend:true});
  assert.equal(bad.results[0].state,'outcome_unknown');
  await assert.rejects(runBridge({fetchImpl:mockedFetch([good],true),dryRun:true}),/not verified/);
  await assert.rejects(runBridge({fetchImpl:mockedFetch([good]),dryRun:true,autoSend:true}),/dry run/);
  console.log('Fancy web-social bridge: reviewed FB/IG queue staging and duplicate protection passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
