'use strict';
const config=require('../data/auto-intelligence-v1.json');
// Pure preview adapter: no network, credentials, scheduler or publishing.
function buildAutoDailyDraft({dayIndex=0,usedTopics=[]}={}){
 if(!Number.isSafeInteger(dayIndex)||dayIndex<0) throw new TypeError('Invalid dayIndex');
 if(!Array.isArray(usedTopics)) throw new TypeError('Invalid usedTopics');
 const normalize=s=>String(s).normalize('NFKC').trim().toLowerCase();
 const used=new Set(usedTopics.map(normalize));
 const topics=config.reserveTopics;
 const rotated=topics.map((_,i)=>topics[(i+(dayIndex%topics.length)*3)%topics.length]);
 const eligible=rotated.filter(t=>!used.has(normalize(t)));
 return {brand:config.brand,mode:'DRY_RUN',enabled:false,published:false,approvalRequired:true,timezone:config.timezone,slots:config.schedule.map((time,i)=>{
 const topic=eligible[i];
 return topic?{time,topic,evidence:'ORIGINAL_EDITORIAL_RESERVE',status:'needs_source_verification',article:{status:'not_generated',published:false},image:{status:'not_generated'},social:{status:'blocked',published:false}}:{time,status:'skipped',reason:'no_unused_topic'};
 })};
}
module.exports={buildAutoDailyDraft};
