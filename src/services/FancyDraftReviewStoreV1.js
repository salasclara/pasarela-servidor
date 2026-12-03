'use strict';
// Stage HOME drafts and all reviewed image variants on Fancy's private review branch only.
const {normalizeDraft}=require('./FancyWebPublisherV1');
const {createHash}=require('node:crypto');
const REVIEW_BRANCH='fancy-editorial-drafts';
function createFancyDraftReviewStore({token,fetchImpl=globalThis.fetch,dryRun=true}={}){
 if(typeof fetchImpl!=='function')throw TypeError('fetch required');
 const base='https://api.github.com/repos/salasclara/fancy-by-roxette-web';
 const headers={'Authorization':'Bearer '+(token||''),'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'FancyEditorialDraftReview'};
 async function canSave(proposal){
  if(!token)return {ok:false,reason:'REVIEW_TOKEN_REQUIRED'};
  if(proposal?.status!=='draft'||proposal.requiresEditorialReview!==true||proposal.distributionApproved!==false||proposal.draft?.category!=='HOME')return {ok:false,reason:'INVALID_REVIEW_PROPOSAL'};
  const draft=normalizeDraft(proposal.draft),relative='editorial-drafts/'+draft.slug+'.json';
  const branchResp=await fetchImpl(base+'/branches/'+REVIEW_BRANCH,{headers});
  if(!branchResp.ok)return {ok:false,reason:'PRIVATE_REVIEW_BRANCH_UNAVAILABLE'};
  const paths=[relative,'editorial-drafts/assets/'+draft.slug+'-web.jpg','editorial-drafts/assets/'+draft.slug+'-feed.png','editorial-drafts/assets/'+draft.slug+'-story.png'];
  for(const item of paths){
   const response=await fetchImpl(base+'/contents/'+item+'?ref='+encodeURIComponent(REVIEW_BRANCH),{headers});
   if(response.status!==404)return {ok:false,reason:'REVIEW_PATH_ALREADY_EXISTS_OR_UNVERIFIABLE'};
  }
  return {ok:true,path:relative,branch:REVIEW_BRANCH};
 }
 async function save(proposal){
  if(proposal?.status!=='draft'||proposal.requiresEditorialReview!==true||proposal.distributionApproved!==false||proposal.draft?.category!=='HOME')throw Error('Only unapproved HOME proposals can be saved');
  const draft=normalizeDraft(proposal.draft),relative='editorial-drafts/'+draft.slug+'.json';
  if(dryRun)return {saved:false,dryRun:true,path:relative,branch:REVIEW_BRANCH};
  if(!token)throw Error('GitHub review token required');
  const branchResp=await fetchImpl(base+'/branches/'+REVIEW_BRANCH,{headers});
  if(!branchResp.ok)throw Error('Dedicated review branch not available');
  const path=base+'/contents/'+relative,existing=await fetchImpl(path+'?ref='+encodeURIComponent(REVIEW_BRANCH),{headers});
  if(existing.status!==404)throw Error('Draft already exists or GitHub access denied; refusing overwrite');
  let savedProposal=proposal;const savedAssets={};
  const visual=proposal.visual;
  if(visual){
   const specs=[
    ['imageBase64','imageSha256','image/jpeg','-web.jpg',2000,10000000],
    ['feedBase64','feedSha256','image/png','-feed.png',100,10000000],
    ['storyBase64','storySha256','image/png','-story.png',100,12000000]
   ];
   for(const [dataKey,hashKey,mime,suffix,min,max] of specs){
    if(typeof visual[dataKey]!=='string')continue;
    const bytes=Buffer.from(visual[dataKey],'base64');
    if(bytes.length<min||bytes.length>max||createHash('sha256').update(bytes).digest('hex')!==visual[hashKey])throw Error('Review image payload is invalid: '+dataKey);
    if(mime==='image/jpeg'&&!(bytes[0]===255&&bytes[1]===216&&bytes[2]===255))throw Error('Review JPEG signature is invalid');
    if(mime==='image/png'&&!(bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71))throw Error('Review PNG signature is invalid');
    const assetPath='editorial-drafts/assets/'+draft.slug+suffix,assetApi=base+'/contents/'+assetPath;
    const assetExisting=await fetchImpl(assetApi+'?ref='+encodeURIComponent(REVIEW_BRANCH),{headers});
    if(assetExisting.status!==404)throw Error('Review image already exists or absence cannot be verified; refusing overwrite');
    const uploaded=await fetchImpl(assetApi,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({branch:REVIEW_BRANCH,message:'Stage Fancy HOME visual for editorial review: '+draft.slug+' '+suffix,content:bytes.toString('base64')})});
    if(!uploaded.ok)throw Error('Review image upload failed: HTTP '+uploaded.status);
    savedAssets[dataKey.replace('Base64','Path')]=assetPath;
   }
   const {imageBase64,feedBase64,storyBase64,...metadata}=visual;
   savedProposal={...proposal,visual:{...metadata,...savedAssets}};
  }
  const result=await fetchImpl(path,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({branch:REVIEW_BRANCH,message:'Stage Fancy HOME draft for editorial review: '+draft.slug,content:Buffer.from(JSON.stringify(savedProposal,null,2)+'\n','utf8').toString('base64')})});
  if(!result.ok)throw Error('Draft review branch write failed: HTTP '+result.status);
  return {saved:true,dryRun:false,path:relative,assets:savedAssets,branch:REVIEW_BRANCH};
 }
 return {save,canSave};
}
module.exports={REVIEW_BRANCH,createFancyDraftReviewStore};
