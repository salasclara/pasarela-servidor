'use strict';
// One-shot story test. Preview by default. Never persist the approval argument.
const {renderStoryPng}=require('../src/services/PasarelaStoryPngV1');
const PAGE='160291140702239';
async function main(){
 const token=process.env.FACEBOOK_PAGE_TOKEN;
 if(!token||process.env.FACEBOOK_PAGE_ID!==PAGE||process.env.PASARELA_VIRAL_PREVIEW!=='yes')throw Error('CONFIG');
 const headers={Authorization:'Bearer '+token};
 const base='https://graph.facebook.com/v26.0/';
 const request=async(path,opts={})=>{
  const r=await fetch(base+path,{...opts,headers:{...headers,...opts.headers},signal:AbortSignal.timeout(25000),redirect:'error'});
  const d=await r.json();
  if(!r.ok||d.error){console.log(JSON.stringify({step:path.split('/').pop(),httpStatus:r.status,errorCode:d.error?.code??null}));throw Error('API_FAILURE');}
  return d;
 };
 const who=await request('me?fields=id');
 if(who.id!==PAGE)throw Error('PAGE_MISMATCH');
 const png=await renderStoryPng('La elegancia no tiene fecha de vencimiento.');
 if(process.argv.length!==3||process.argv[2]!=='--publish-approved-pasarela-story-once'){
  console.log(JSON.stringify({mode:'DRY_RUN',pageMatches:true,bytes:png.length,published:false}));return;
 }
 const form=new FormData();
 form.append('published','false');
 form.append('source',new Blob([png],{type:'image/png'}),'pasarela-story.png');
 const photo=await request(PAGE+'/photos',{method:'POST',body:form});
 if(!photo.id)throw Error('NO_PHOTO_ID');
 console.log(JSON.stringify({step:'unpublished_photo',photoId:photo.id}));
 const story=await request(PAGE+'/photo_stories',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({photo_id:photo.id})});
 console.log(JSON.stringify({mode:'CONTROLLED_STORY_TEST',published:story.success===true,postId:story.post_id??null}));
 if(story.success!==true)process.exitCode=2;
}
main().catch(e=>{const known=['CONFIG','PAGE_MISMATCH','API_FAILURE','NO_PHOTO_ID'];const msg=String(e?.message||'');const reason=msg.startsWith('STORY_TEXT_NOT_RENDERED')?'STORY_TEXT_NOT_RENDERED':known.includes(msg)?msg:'CHECK_FAILED_OR_RESULT_UNKNOWN';console.log(JSON.stringify({ok:false,reason,retryAutomatically:false}));process.exitCode=1;});
