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
function researchUrl(theme,brand=PASARELA){
 const q='"'+theme.term.replace(/["\r\n]/g,' ')+'" ('+brand.angle+') when:2d';
 return 'https://news.google.com/rss/search?'+new URLSearchParams({q,hl:'es',gl:'US',ceid:'US:es'});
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
async function discover({brand=PASARELA,fetchText,now=Date.now(),maxThemes=20}){
 const signals=[],diagnostic=[];
 for(const geo of brand.regions){try{const rows=parseTrends(await fetchText('https://trends.google.com/trending/rss?geo='+geo),geo,now);signals.push(...rows);diagnostic.push({provider:'Google Trends',geo,count:rows.length});}catch{diagnostic.push({provider:'Google Trends',geo,status:'unavailable'});}}
 const themes=selectThemes(signals,maxThemes),researched=[];
 // Query each already-trending topic with the brand angle; do not start from generic articles.
 for(let i=0;i<themes.length;i+=4){await Promise.all(themes.slice(i,i+4).map(async theme=>{try{researched.push(qualify(theme,parseResearch(await fetchText(researchUrl(theme,brand)),theme,brand,now)));}catch{researched.push({...qualify(theme,[]),status:'RESEARCH_UNAVAILABLE'});}}));}
 const candidates=researched.filter(r=>r.status==='RESEARCH_CANDIDATE').sort((a,b)=>b.searchTrafficLowerBound-a.searchTrafficLowerBound).slice(0,3);
 return {mode:'READ_ONLY',strategy:'VIRAL_FIRST',brand:brand.id,published:false,diagnostic,signalCount:signals.length,themesInvestigated:themes.length,candidates,researched:researched.map(({theme,status,sourceCount,searchTrafficLowerBound})=>({theme,status,sourceCount,searchTrafficLowerBound})),decision:candidates.length?'REVIEW_RESEARCH_CANDIDATES':'NO_QUALIFIED_CURRENT_TOPIC'};
}
module.exports={PASARELA,parseTraffic,parseTrends,selectThemes,researchUrl,parseResearch,qualify,discover};
