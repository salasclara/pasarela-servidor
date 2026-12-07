'use strict';
const {buildAutoDailyDraft}=require('./AutoDailyDraftV1');
const {previewAutoRadar,allowedSource}=require('./AutoRadarPreviewV1');
const {buildAutoEditorialDraft}=require('./AutoEditorialDraftV1');
// Preview only. No network, scheduler, database or publishing side effects.
async function previewAutoPipeline({items=[],signals=[],sourcesByTopic={},usedTopics=[],dayIndex=0,now=Date.now(),generate}={}){
 const radar=previewAutoRadar({items,signals,seen:usedTopics,now});
 const plan=buildAutoDailyDraft({dayIndex,usedTopics});
 const slots=[];
 for(const slot of plan.slots){
  if(!slot.topic){slots.push(slot);continue;}
  const sources=Object.hasOwn(sourcesByTopic,slot.topic)?sourcesByTopic[slot.topic]:[];
  if(!Array.isArray(sources)||!sources.length||sources.some(s=>!s||!allowedSource(s.url)||typeof s.excerpt!=='string'||!s.excerpt.trim())){
   slots.push({...slot,status:'blocked_missing_evidence'});continue;
  }
  try{
   const editorial=await buildAutoEditorialDraft({topic:slot.topic,sources,generate});
   slots.push({...slot,status:'needs_editorial_verification',editorial,visual:{status:'not_generated',brief:editorial.draft.visualBrief,feed:{width:1080,height:1350},story:{width:1080,height:1920}},social:{status:'blocked',published:false}});
  }catch{
   slots.push({...slot,status:'blocked_editorial_error'});
  }
 }
 return {brand:plan.brand,mode:'DRY_RUN',enabled:false,published:false,approvalRequired:true,timezone:plan.timezone,radar,slots};
}
module.exports={previewAutoPipeline};
