'use strict';
// Stores Smart Recovery as a separate, private, unapproved review record.
const REVIEW_BRANCH='fancy-editorial-drafts';
const REPO='salasclara/fancy-by-roxette-web';
function validProposal(p){
 return p?.status==='RECOVERY_PROPOSED_REQUIRES_EDITORIAL_REVIEW'&&
  typeof p.sourceDraftSlug==='string'&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.sourceDraftSlug)&&
  typeof p.imageSha256==='string'&&/^[a-f0-9]{64}$/.test(p.imageSha256)&&
  p.webApproved===false&&p.distributionApproved===false&&p.requiresNewVisual===false;
}
function createFancyHomeRecoveryReviewStore({token,fetchImpl=globalThis.fetch,dryRun=true}={}){
 if(typeof fetchImpl!=='function')throw TypeError('fetch required');
 const root='https://api.github.com/repos/'+REPO,headers={Authorization:'Bearer '+(token||''),Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'FancyHomeRecoveryReview'};
 function pathFor(p){
  if(!validProposal(p))throw Error('Invalid Fancy HOME recovery proposal');
  return 'editorial-drafts/recoveries/'+p.sourceDraftSlug+'-'+p.imageSha256.slice(0,12)+'.json';
 }
 async function canSave(proposal){
  if(!token)return {ok:false,reason:'REVIEW_TOKEN_REQUIRED'};
  let path;try{path=pathFor(proposal)}catch{return {ok:false,reason:'INVALID_RECOVERY_PROPOSAL'};}
  const b=await fetchImpl(root+'/branches/'+REVIEW_BRANCH,{headers});
  if(!b.ok)return {ok:false,reason:'PRIVATE_REVIEW_BRANCH_UNAVAILABLE'};
  const f=await fetchImpl(root+'/contents/'+path+'?ref='+encodeURIComponent(REVIEW_BRANCH),{headers});
  if(f.status!==404)return {ok:false,reason:'RECOVERY_PATH_EXISTS_OR_UNVERIFIABLE'};
  return {ok:true,path,branch:REVIEW_BRANCH};
 }
 async function save(proposal){
  const path=pathFor(proposal);
  if(dryRun)return {saved:false,dryRun:true,path,branch:REVIEW_BRANCH};
  const available=await canSave(proposal);
  if(!available.ok)throw Error(available.reason);
  const response=await fetchImpl(root+'/contents/'+path,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({
   branch:REVIEW_BRANCH,message:'Stage Fancy HOME editorial recovery for review: '+proposal.sourceDraftSlug,
   content:Buffer.from(JSON.stringify(proposal,null,2)+'\n','utf8').toString('base64')
  })});
  if(!response.ok)throw Error('RECOVERY_REVIEW_SAVE_FAILED');
  return {saved:true,dryRun:false,path,branch:REVIEW_BRANCH};
 }
 return Object.freeze({canSave,save,pathFor});
}
module.exports={REVIEW_BRANCH,validProposal,createFancyHomeRecoveryReviewStore};
