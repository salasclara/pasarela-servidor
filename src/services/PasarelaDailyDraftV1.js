'use strict';
const {previewPlan}=require('./PasarelaViralRadarV1');
const {draftText}=require('./PasarelaTextDraftsV1');
// No I/O or publishing. A plan is not an approval to publish.
function buildDailyDraft({items=[],now=Date.now(),dayIndex=0,seen=[],usedTopics=[]}={}){
 const plan=previewPlan(items,{now,seen});
 const news=plan.slots[0].candidate;
 const text=draftText({dayIndex,usedTopics});
 const photo={status:'awaiting_original_visual',theme:text?.topic || 'moda',imageUrl:null,imageRights:'unverified',published:false};
 return {mode:'DRY_RUN',published:false,timezone:'America/Chicago',slots:[
 {hour:9,type:'news',status:news?'needs_editorial_verification':'skipped',source:news?{title:news.title,name:news.source,url:news.url}:null,story:news?{text:news.title,status:'needs_verification',format:'9:16'}:null},
 {hour:15,type:'text',status:text?'draft_only':'skipped',draft:text,story:text?.story||null},
 {hour:21,type:'photo',status:photo.status,draft:photo,story:null}
 ],liveMetricsAvailable:false,approvalRequired:true};
}
module.exports={buildDailyDraft};
