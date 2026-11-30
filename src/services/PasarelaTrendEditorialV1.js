'use strict';
// Original Spanish editorial formats, no unverified news claims or third-party imagery.
const normalize=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const formats=[
 {match:/\bold money\b/,topic:'Elegancia clásica',headline:'¿La elegancia depende del precio?',context:'Un look clásico puede construirse con colores neutros, prendas de buen corte y accesorios discretos.',question:'¿Qué prefieres: elegancia discreta o un estilo llamativo?',visual:'Original editorial still life of neutral tailored garments, cream fabric and simple accessories; no logos, no identifiable people.'},
 {match:/\badvent calendar\b/,topic:'Regalos de lujo',headline:'¿Pagarías más por la presentación de un regalo?',context:'En la moda y la belleza, el diseño del empaque también forma parte de la experiencia de regalar.',question:'¿Prefieres un regalo espectacular por fuera o más útil por dentro?',visual:'Original editorial still life of a generic elegant gift box, ribbon and festive warm light; no brand logos or imitation products.'}
];
function draftTrendEditorial({opportunities=[],now=Date.now()}={}){
 const seen=new Set(),drafts=[];
 for(const x of opportunities){
 if(x.brand!=='pasarela'||x.priority!=='RESEARCH_NOW'||!x.signals?.some(s=>s.provider==='TikTok Social MCP'&&s.evidence==='GENERAL_TREND_LIST'))continue;
 const age=now-Date.parse(x.observedAt);if(!Number.isFinite(age)||age<0||age>86400000)continue;
 const f=formats.find(y=>y.match.test(normalize(x.term)));if(!f||seen.has(f.topic))continue;
 seen.add(f.topic);
 drafts.push({theme:x.term,observedAt:x.observedAt,editorialTopic:f.topic,format:'ORIGINAL_LIFESTYLE_DISCUSSION',headline:f.headline,caption:[f.headline,f.context,f.question].join('\n\n'),storyText:f.headline,visualPrompt:f.visual,evidence:x.signals,views:null,socialViralityConfirmed:false,requiresNewsVerification:false,visualRights:'NOT_ACQUIRED',status:'TEXT_PREVIEW',published:false});
 }
 return {mode:'DRY_RUN',published:false,drafts};
}
module.exports={draftTrendEditorial};
