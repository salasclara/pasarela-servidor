'use strict';
const {renderStoryPng}=require('./PasarelaStoryPngV1');
const {createHash}=require('node:crypto');
// Produce original branded typography, not third-party photos. Never publish.
async function prepareTrendPreview(editorial,{render=renderStoryPng}={}){
 const items=[];
 for(const draft of editorial.drafts||[]){
 if(draft.status!=='TEXT_PREVIEW'||draft.published!==false||!draft.storyText)continue;
 const buffer=await render(draft.storyText);
 if(!Buffer.isBuffer(buffer)||buffer.length<1000||buffer.toString('hex',0,8)!=='89504e470d0a1a0a'||buffer.readUInt32BE(16)!==1080||buffer.readUInt32BE(20)!==1920)throw Error('INVALID_STORY_PNG');
 const {renderPhotoVariants}=require('./PasarelaPhotoVariantsV1');
 const variants=await renderPhotoVariants(buffer,{approved:true,kind:'owned',evidence:'Locally rendered original Pasarela typography graphic'});
 const feed=variants.feed;
 const key=draft.contentKey||createHash('sha256').update('pasarela:'+draft.editorialTopic).digest('hex');
 items.push({key,theme:draft.theme,caption:draft.caption,storyText:draft.storyText,feed:{buffer:feed,mimeType:'image/png',width:1080,height:1350,rights:'ORIGINAL_BRANDED_GRAPHIC'},story:{buffer,mimeType:'image/png',width:1080,height:1920,rights:'ORIGINAL_BRANDED_GRAPHIC'},status:'PREVIEW_READY',published:false});
 }
 return {mode:'DRY_RUN',published:false,items};
}
module.exports={prepareTrendPreview};
