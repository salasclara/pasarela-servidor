'use strict';
const config=require('../data/auto-intelligence-v1.json');
const {evaluateSignal}=require('./PasarelaTrendSignalsV1');
function allowedSource(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&config.sourceAllowlist.some(h=>u.hostname===h||u.hostname==='www.'+h)?u.href:null;}catch{return null;}
}
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const terms=['seguro de auto','seguros de auto','auto insurance','car insurance','deducible','deductible','auto coverage','cobertura de auto','responsabilidad civil','liability coverage'];
function previewAutoRadar({items=[],signals=[],seen=[],now=Date.now()}={}){
 const used=new Set(seen.map(normalize));const candidates=[];
 for(const item of items){
 if(!item||typeof item!=='object')continue;
 const url=allowedSource(item.url);const title=String(item.title||'').trim();const key=normalize(title);
 const time=Date.parse(item.publishedAt||'');const age=(now-time)/3600000;
 if(!url||!title||used.has(key)||!Number.isFinite(age)||age<0||age>72)continue;
 const relevance=terms.filter(t=>normalize(title+' '+(item.description||'')).includes(t)).length;
 if(!relevance)continue;
 used.add(key);candidates.push({title,url,publishedAt:new Date(time).toISOString(),score:Math.min(60,relevance*20)+Math.round(40*(1-age/72)),scoreType:'editorial_proxy',status:'needs_source_verification',viralConfirmed:false});
 }
 return {mode:'DRY_RUN',published:false,candidates:candidates.sort((a,b)=>b.score-a.score),observations:signals.map(s=>evaluateSignal(s,now)).filter(Boolean),approvalRequired:true};
}
module.exports={allowedSource,previewAutoRadar};
