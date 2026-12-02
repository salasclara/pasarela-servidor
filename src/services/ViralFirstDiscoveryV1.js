'use strict';
// Shared trend-first pipeline. Read-only, no credentials, no publishing.
// Brand-specific queries are supplied by configuration, never by a publishing scheduler.
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const field=(xml,name)=>(xml.match(new RegExp('<'+name+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+name+'>','i'))?.[1]||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim();
const entries=xml=>[...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map(x=>x[1]);
const PASARELA=Object.freeze({id:'pasarela',regions:['US','MX'],angle:'fashion OR moda OR vestido OR belleza OR "red carpet" OR "Miss Universe" OR "Fashion Week"',niche:/\b(fashion|moda|vestidos?|dress|belleza|beauty|pasarela|runway|red carpet|alfombra roja|miss universo|miss universe|fashion week|maquillaje|couture|modelaje)\b/});
function parseTraffic(value){const m=String(value||'').replace(/,/g,'').match(/^(\d+(?:\.\d+)?)\s*([KM])?\+?$/i);return m?Number(m[1])*(m[2]?.toUpperCase()==='K'?1000:m[2]?.toUpperCase()==='M'?1000000:1):null;}
function parseTrends(xml,geo,now=Date.now()){
 return entries(xml).map(x=>({term:field(x,'title'),traffic:parseTraffic(field(x,'ht:approx_traffic')),geo,publishedAt:field(x,'pubDate'),reference:'https://trends.google.com/trending?geo='+geo})).filter(t=>t.term&&t.traffic!==null&&t.traffic>=1000&&Number.isFinite(Date.parse(t.publishedAt))&&now-Date.parse(t.publishedAt)>=0&&now-Date.parse(t.publishedAt)<=48*3600000);
}
function selectThemes(trends,max=20){
 const map=new Map();
 for(const t of trends){const key=normalize(t.term);if(!key)continue;const old=map.get(key);if(old){old.signals.push(t);old.traffic=Math.max(old.traffic,t.traffic);}else map.set(key,{term:t.term,traffic:t.traffic,signals:[t]});}
 return [...map.values()].sort((a,b)=>b.traffic-a.traffic).slice(0,max);
}
function researchUrl(theme,brand=PASARELA,attempt=0){
 const term='"'+theme.term.replace(/["\r\n]/g,' ')+'"';
 const q=attempt===0?term+' ('+brand.angle+') when:2d':term+' when:2d';
 return 'https://news.google.com/rss/search?'+new URLSearchParams({q,hl:attempt===0?'es':'en-US',gl:attempt===0?'MX':'US',ceid:attempt===0?'MX:es':'US:en'});
}
function parseResearch(xml,theme,brand=PASARELA,now=Date.now()){
 const key=' '+normalize(theme.term)+' ';
 return entries(xml).map(x=>({title:field(x,'title'),source:field(x,'source'),url:field(x,'link'),publishedAt:field(x,'pubDate')})).filter(a=>{
 const title=' '+normalize(a.title)+' ';let url;try{url=new URL(a.url);}catch{return false;}
 const age=now-Date.parse(a.publishedAt);
 return url.protocol==='https:'&&!url.username&&!url.password&&a.source&&title.includes(key)&&brand.niche.test(title)&&Number.isFinite(age)&&age>=0&&age<=48*3600000;
 });
}
function qualify(theme,articles){
 const distinct=new Set(articles.map(a=>normalize(a.source)));
 return {theme:theme.term,searchTrafficLowerBound:theme.traffic,signals:theme.signals,articles:articles.slice(0,5),sourceCount:distinct.size,status:distinct.size>=2?'RESEARCH_CANDIDATE':'INSUFFICIENT_CORROBORATION',socialViralityConfirmed:false,published:false};
}
async function discover({brand=PASARELA,fetchText,now=Date.now(),maxThemes=20,externalThemes=[],exploratoryThemes=[],measuredThemes=[]}){
 const signals=[],diagnostic=[];
 for(const geo of brand.regions){try{const rows=parseTrends(await fetchText('https://trends.google.com/trending/rss?geo='+geo),geo,now);signals.push(...rows);diagnostic.push({provider:'Google Trends',geo,count:rows.length});}catch{diagnostic.push({provider:'Google Trends',geo,status:'unavailable'});}}
 const excluded=brand.id==='pasarela'?/\b(fortnite|videojuegos?|gaming|cupon|coupon|free coffee|dunkin|war|guerra|futbol|football|nba|nfl|cook islands|new york times|dof)\b/:/$a/;
 const googleThemes=selectThemes(signals,maxThemes);
 const measured=(measuredThemes||[]).filter(x=>{
  const e=x?.viralEvidence,age=now-Date.parse(e?.observedAt);
  return typeof x.theme==='string'&&brand.niche.test(x.theme)&&e?.provider==='YouTube Data API'&&
   /^[\\w-]{11}$/.test(e.id||'')&&Number.isFinite(e.views)&&e.views>=100000&&
   Number.isFinite(e.viewsGrowth)&&e.viewsGrowth>0&&Number.isFinite(e.engagementGrowth)&&e.engagementGrowth>0&&
   Number.isFinite(age)&&age>=0&&age<=24*3600000;
 }).slice(0,5).map(x=>({term:x.theme,traffic:null,signals:[{
  provider:'YouTube Data API',evidence:'MEASURED_VIDEO_GROWTH',reference:'https://www.youtube.com/watch?v='+x.viralEvidence.id,
  observedAt:x.viralEvidence.observedAt,views:x.viralEvidence.views,engagement:x.viralEvidence.engagement,
  viewsGrowth:x.viralEvidence.viewsGrowth,engagementGrowth:x.viralEvidence.engagementGrowth
 }]}));
 const external=externalThemes.filter(t=>t?.priority==='RESEARCH_NOW'&&t.brand===brand.id&&typeof t.term==='string'&&t.signals?.some(s=>s.provider==='TikTok Social MCP'&&s.evidence==='GENERAL_TREND_LIST')&&Number.isFinite(Date.parse(t.observedAt))&&now-Date.parse(t.observedAt)>=-60000&&now-Date.parse(t.observedAt)<=86400000).slice(0,10).map(t=>({term:t.term,traffic:null,signals:t.signals}));
 const combined=new Map();
 for(const t of [...external,...measured,...googleThemes]){const k=normalize(t.term),old=combined.get(k);if(old){old.signals.push(...t.signals);if(t.traffic!==null)old.traffic=Math.max(old.traffic||0,t.traffic);}else combined.set(k,{...t,signals:[...t.signals]});}
 const exploratory=exploratoryThemes.filter(t=>t?.brand===brand.id&&t.priority==='EXPLORATORY_ONLY'&&typeof t.term==='string'&&t.signals?.some(s=>s.evidence==='RELATED_KEYWORD'&&s.provider==='TikTok Social MCP')&&Number.isFinite(Date.parse(t.observedAt))&&now-Date.parse(t.observedAt)>=0&&now-Date.parse(t.observedAt)<=86400000).filter(t=>/\b(miss universe|miss universo|red carpet|fashion show|fashion week|old money)\b/.test(normalize(t.term))).slice(0,5);
 for(const t of exploratory){const k=normalize(t.term);if(!combined.has(k))combined.set(k,{term:t.term,traffic:null,signals:t.signals,exploratoryOnly:true});}
 const allThemes=[...combined.values()].sort((a,b)=>Number(!!a.exploratoryOnly)-Number(!!b.exploratoryOnly)).slice(0,maxThemes);
 diagnostic.push({provider:'TikTok Social MCP',count:external.length,exploratoryCount:exploratory.length});\n diagnostic.push({provider:'YouTube Data API',measuredGrowthTopics:measured.length});
 const themes=allThemes.filter(t=>!excluded.test(normalize(t.term))),researched=[];
 const excludedThemes=allThemes.filter(t=>excluded.test(normalize(t.term))).map(t=>t.term);
 // Query each already-trending topic with the brand angle; do not start from generic articles.
 for(let i=0;i<themes.length;i+=4){await Promise.all(themes.slice(i,i+4).map(async theme=>{
 const attempts=[],articles=new Map();
 for(let attempt=0;attempt<2;attempt++){
 try{
 const xml=await fetchText(researchUrl(theme,brand,attempt));
 if(!/<rss\b/i.test(xml))throw Error('NOT_RSS');
 const rawCount=entries(xml).length;
 const rows=parseResearch(xml,theme,brand,now);
 for(const row of rows)articles.set(row.url,row);
 attempts.push({attempt,rawCount,matched:rows.length,status:rawCount?'RSS_OK':'NO_RESULTS'});
 if(qualify(theme,[...articles.values()]).sourceCount>=2)break;
 }catch(e){const msg=String(e?.message||'');attempts.push({attempt,status:/^HTTP_\d{3}$/.test(msg)?msg:msg==='NOT_RSS'?'NOT_RSS':msg==='REDIRECT_BLOCKED'?'REDIRECT_BLOCKED':'NETWORK_OR_PARSE_ERROR'});}
 }
 const result=qualify(theme,[...articles.values()]);
 if(theme.exploratoryOnly&&result.status==='RESEARCH_CANDIDATE')result.status='CORROBORATED_EDITORIAL_TOPIC';
 if(!attempts.some(x=>x.status==='RSS_OK'||x.status==='NO_RESULTS'))result.status='RESEARCH_UNAVAILABLE';
 else if(!articles.size)result.status='NO_RELEVANT_ARTICLES';
 researched.push({...result,attempts});
 }));}

 const candidates=researched.filter(r=>['RESEARCH_CANDIDATE','CORROBORATED_EDITORIAL_TOPIC'].includes(r.status)).sort((a,b)=>b.searchTrafficLowerBound-a.searchTrafficLowerBound).slice(0,3);
 return {mode:'READ_ONLY',strategy:'VIRAL_FIRST',brand:brand.id,published:false,diagnostic,signalCount:signals.length+external.length,themesInvestigated:themes.length,excludedThemes,candidates,researched:researched.map(({theme,status,sourceCount,searchTrafficLowerBound,attempts})=>({theme,status,sourceCount,searchTrafficLowerBound,attempts})),decision:candidates.length?'REVIEW_RESEARCH_CANDIDATES':'NO_QUALIFIED_CURRENT_TOPIC'};
}
module.exports={PASARELA,parseTraffic,parseTrends,selectThemes,researchUrl,parseResearch,qualify,discover};
