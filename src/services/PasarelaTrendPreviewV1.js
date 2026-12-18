'use strict';
const {renderStoryPng}=require('./PasarelaStoryPngV1');
const {createHash}=require('node:crypto');
// Produce original branded typography, not third-party photos. Never publish.
async function prepareTrendPreview(editorial,{render=renderStoryPng,photoRenderer,skipKey=async()=>false,requireMeasuredPhoto=false,requireAIEditorial=false}={}){
 const items=[];
 for(let draft of editorial.drafts||[]){
 // Approved AI editorial photos without YouTube evidence also count as editorial reserve (radar can return 0 candidates).
 const reserve=process.env.PASARELA_EDITORIAL_RESERVE_ENABLED==='yes'&&draft.editorialReserve===true&&!draft.viralEvidence;
 if(requireMeasuredPhoto&&!draft.viralEvidence&&!reserve)continue;
 if(draft.status!=='TEXT_PREVIEW'||draft.published!==false||!draft.storyText)continue;
 let key=draft.contentKey||createHash('sha256').update('pasarela:'+draft.editorialTopic).digest('hex');
 if(await skipKey(key))continue;
 let photo=null;
 if(photoRenderer&&draft.imageQuery){try{photo=await photoRenderer(draft);}catch{console.log(JSON.stringify({status:'PHOTO_FALLBACK',reason:'PHOTO_UNAVAILABLE'}));}}
 if(photo?.recoveredDraft){const recovered=photo.recoveredDraft;
 if(!recovered.contentKey||recovered.published!==false||recovered.status!=='TEXT_PREVIEW'||recovered.viralEvidence?.source!==draft.viralEvidence?.source||recovered.theme!==draft.theme)continue;
 draft=recovered;key=draft.contentKey;if(await skipKey(key))continue;
 }
 if(requireMeasuredPhoto&&!photo)continue;
 if(requireAIEditorial&&(!photo||photo.rights!=='AI_EDITORIAL_V1'||photo.visualEvidence?.approved!==true||!Number.isInteger(photo.visualEvidence?.score)||photo.visualEvidence.score<85))continue;
 const buffer=photo?photo.story:await render(draft.storyText);
 if(!Buffer.isBuffer(buffer)||buffer.length<1000||buffer.toString('hex',0,8)!=='89504e470d0a1a0a'||buffer.readUInt32BE(16)!==1080||buffer.readUInt32BE(20)!==1920)throw Error('INVALID_STORY_PNG');
 const {renderPhotoVariants}=require('./PasarelaPhotoVariantsV1');
 const variants=photo||await renderPhotoVariants(buffer,{approved:true,kind:'owned',evidence:'Locally rendered original Pasarela typography graphic'});
 const feed=variants.feed;
 items.push({key,visualEvidence:(reserve||(process.env.PASARELA_EDITORIAL_RESERVE_ENABLED==='yes'&&!draft.viralEvidence))&&photo?.visualEvidence?.approved===true?{...photo.visualEvidence,editorialReserve:true}:photo?.visualEvidence||null,viralEvidence:draft.viralEvidence||null,theme:draft.theme,caption:photo?draft.caption+'\n\n'+photo.credit+(photo.source?' — '+photo.source:''):draft.caption,storyText:draft.storyText,feed:{buffer:feed,mimeType:'image/png',width:1080,height:1350,rights:photo?(photo.rights||'PEXELS_ILLUSTRATIVE_LICENSE'):'ORIGINAL_BRANDED_GRAPHIC'},story:{buffer,mimeType:'image/png',width:1080,height:1920,rights:photo?(photo.rights||'PEXELS_ILLUSTRATIVE_LICENSE'):'ORIGINAL_BRANDED_GRAPHIC'},status:'PREVIEW_READY',published:false});
 }
 return {mode:'DRY_RUN',published:false,items};
}
module.exports={prepareTrendPreview};
