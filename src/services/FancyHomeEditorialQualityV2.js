'use strict';
// Fancy HOME adapter for Digital Magazine Quality V2. Separate visual quality from editorial match.
const RUBRIC=Object.freeze({match:30,appeal:25,composition:15,lighting:10,realism:10,technical:10});
const FLAGS=Object.freeze(['matchesTheme','styleFit','noCriticalDefects','notMisleading','materialFidelity']);
const VERSION='FANCY_HOME_DIGITAL_MAGAZINE_V2';
function assessHomeReview(raw){
 if(!raw||typeof raw!=='object')return {version:VERSION,approved:false,reason:'INVALID_REVIEW'};
 const criteria={};
 for(const [key,max] of Object.entries(RUBRIC)){
  if(!Number.isInteger(raw[key])||raw[key]<0||raw[key]>max)return {version:VERSION,approved:false,reason:'INVALID_SCORE'};
  criteria[key]=raw[key];
 }
 if(!FLAGS.every(key=>typeof raw[key]==='boolean'))return {version:VERSION,approved:false,reason:'INVALID_FLAGS'};
 const flags=Object.fromEntries(FLAGS.map(k=>[k,raw[k]]));
 const visualScore=criteria.appeal+criteria.composition+criteria.lighting+criteria.realism+criteria.technical;
 const matchScore=criteria.match,score=visualScore+matchScore;
 const visualPass=visualScore>=57&&criteria.appeal>=19&&criteria.realism>=8&&criteria.technical>=7&&flags.styleFit&&flags.noCriticalDefects&&flags.materialFidelity;
 const matchPass=matchScore>=25&&flags.matchesTheme&&flags.notMisleading;
 const approved=visualPass&&matchPass&&score>=85;
 const suggestion=normalizeSuggestion(raw.suggestion);
 return {version:VERSION,approved,score,visualScore,matchScore,criteria,flags,visualPass,matchPass,
  reason:approved?'APPROVED':!visualPass?'VISUAL_QUALITY_OR_DEFECT':!matchPass?'EDITORIAL_MATCH_OR_MISLEADING':'TOTAL_BELOW_85',
  explanation:typeof raw.explanation==='string'?raw.explanation.slice(0,600):'',suggestion};
}
function normalizeSuggestion(value){
 if(!value||value.usable!==true)return null;
 const clean=v=>typeof v==='string'?v.trim().replace(/\s+/g,' ').slice(0,500):'';
 const headline=clean(value.headline),context=clean(value.context),question=clean(value.question);
 if(headline.length<15||context.length<30||question.length<10)return null;
 return {usable:true,headline,context,question};
}
module.exports={RUBRIC,FLAGS,VERSION,assessHomeReview,normalizeSuggestion};
