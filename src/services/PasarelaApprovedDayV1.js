'use strict';
// Integration boundary: no network or publishing. Reject incomplete or unapproved daily packages.
const {renderStoryPng}=require('./PasarelaStoryPngV1');
const {renderPhotoVariants}=require('./PasarelaPhotoVariantsV1');
async function prepareApprovedDay({date,news,text,photo}={}){
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('DATE_REQUIRED');
 const clean=v=>typeof v==='string'&&v.trim().length>0;
 if(!news?.approved||!clean(news.caption)||!clean(news.headline)||!clean(news.source)||!clean(news.url))throw Error('NEWS_APPROVAL_REQUIRED');
 const u=new URL(news.url);if(u.protocol!=='https:'||u.username||u.password)throw Error('INVALID_SOURCE_URL');
 if(!text?.approved||!clean(text.caption)||!clean(text.headline))throw Error('TEXT_APPROVAL_REQUIRED');
 if(!photo?.approved||!clean(photo.caption))throw Error('PHOTO_APPROVAL_REQUIRED');
 const newsVisual=await renderPhotoVariants(news.buffer,news.rights);
 const photoVisual=await renderPhotoVariants(photo.buffer,photo.rights);
 const storyText=await renderStoryPng(text.headline);
 const newsStory=await renderStoryPng(news.headline);
 const make=(hour,kind,caption,buffer)=>({key:date+':'+hour+':'+kind,hour,kind,caption,buffer});
 return {mode:'DRY_RUN',published:false,timezone:'America/Chicago',date,items:[
 make(9,'feed_photo',news.caption+'\n\nFuente: '+news.source+' — '+u.href,newsVisual.feed),
 make(9,'story',null,newsStory),
 make(15,'feed_text',text.caption,null),
 make(15,'story',null,storyText),
 make(21,'feed_photo',photo.caption,photoVisual.feed),
 make(21,'story',null,photoVisual.story)
 ]};
}
module.exports={prepareApprovedDay};
