'use strict';
// Read-only discovery: public search trends and own-page engagement. Never publishes.
const {rankCandidates}=require('../src/services/PasarelaViralRadarV1');
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const field=(xml,name)=>(xml.match(new RegExp('<'+name+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+name+'>','i'))?.[1]||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').trim();
const entries=xml=>[...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map(x=>x[1]);
async function get(url,headers={}){
 const r=await fetch(url,{headers,signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!r.ok)throw Error('HTTP_'+r.status);
 return r;
}
// Provisional historical prior from Meta CSV Sep 1–Nov 29, 2026.
// Export page ID differs from publisher ID; advisory only, not proof of page identity.
// Mutually exclusive title-keyword groups in priority order; mixed formats.
function historicalTheme(title){
 const t=norm(title);
 const groups=[
 ['runway',/\b(nyfw|fashion week|semana de la moda|mila hoffman)\b/,20,140],
 ['pageant',/\b(miss universo|miss universe|reina|reinas|corona|certamen)\b/,24,9],
 ['models',/\b(sabrina castellanos|esmeralda chirinos|rosmary briceno|modelo|modelos|modelaje)\b/,41,7],
 ['celebrity',/\b(jennifer lopez|celebridad|celebridades|alfombra roja|red carpet)\b/,6,6.5],
 ['nostalgia',/\b(nostalgia|anos 90|anos 80|supermodelos)\b/,10,7.5]];
 const g=groups.find(x=>x[1].test(t));
 return g?{theme:g[0],sample:g[2],medianViews:g[3],advisoryOnly:true,bonus:g[0]==='runway'?15:g[0]==='pageant'?3:0}:null;
}
function selectOpportunities(ranked){
 const eligible=ranked.filter(n=>n.trendMatches.length||n.thematicMatches?.length||(n.historicalPrior?.theme==='runway'&&n.priority>=60)||(n.historicalPrior?.theme==='pageant'&&n.priority>=65));
 const tier=n=>n.trendMatches.length?2:n.thematicMatches?.length?1:0;
 const used=new Set();
 return eligible.sort((a,b)=>tier(b)-tier(a)||b.priority-a.priority).filter(n=>{if(used.has(n.url))return false;used.add(n.url);return true;}).slice(0,3).map(n=>({title:n.title,source:n.source,url:n.url,priority:n.priority,evidenceStatus:n.evidenceStatus,selectionType:tier(n)===2?'TREND_MATCH':tier(n)===1?'THEMATIC_TREND_MATCH':'HISTORICAL_EXPERIMENT',viralConfirmed:false,status:'needs_editorial_and_image_rights_review',published:false}));
}
function scoreCandidates(news,trends,posts,now=Date.now()){
 // Require an explicit fashion or beauty angle in the headline, not incidental RSS body keywords.
 const editorial=/\b(moda|fashion|pasarela|runway|vestidos?|dress|outfits?|maquillaje|makeup|belleza|beauty|supermodelos?|supermodels?|miss universo|miss universe|nyfw|semana de la moda|certamen de belleza|beauty pageant|modelos?|alfombra roja|red carpet|zapatos?|sneakers|tacones|peinados?|hairstyles?|couture|modelaje|street style)\b/;
 const excluded=/\b(gatos?|perros?|veterinari[oa]s?|mascotas?|pets?|cats?|dogs?|recibidor|mobiliario|decoracion|interiorismo|furniture|home decor|recetas?|recipes?)\b/;
 const eligible=news.filter(n=>{const t=norm(n.titulo||n.title);return editorial.test(t)&&!excluded.test(t);});
 return rankCandidates(eligible,{now}).map(n=>{
 const title=' '+norm(n.title)+' ';
 const historicalPrior=historicalTheme(n.title);
 const matches=trends.filter(t=>{const q=norm(t.term);return q.length>=5&&title.includes(' '+q+' ');});
 const thematicMatches=historicalPrior?trends.filter(t=>historicalTheme(t.term)?.theme===historicalPrior.theme):[];
 const observed=posts.filter(p=>{const words=norm(p.message).split(' ').filter(w=>w.length>=6);return [...new Set(words)].filter(w=>title.includes(' '+w+' ')).length>=2;});
 const interactions=observed.map(p=>p.interactions).filter(Number.isFinite);
 return {...n,trendMatches:matches,thematicMatches,historicalMatches:observed.length,historicalInteractions:interactions.length?Math.max(...interactions):null,historicalPrior,priority:n.score+(historicalPrior?.bonus||0)+Math.min(30,matches.length*15)+Math.min(10,thematicMatches.length*5)+Math.min(25,interactions.length?Math.log10(1+Math.max(...interactions))*8:0),evidenceStatus:matches.length?'search_trend_match':thematicMatches.length?'thematic_trend_match':interactions.length?'historical_engagement_match':'editorial_only',viralConfirmed:false};
 }).sort((a,b)=>b.priority-a.priority);
}
async function main(){
 const news=[],trends=[],posts=[],sources=[];
 for(const [name,url] of [['Vogue México','https://www.vogue.mx/feed/rss'],['Trendencias','https://www.trendencias.com/feedburner.xml'],['Vogue','https://www.vogue.com/feed/rss']]){
 try{const items=entries(await (await get(url)).text()).slice(0,30);for(const x of items)news.push({titulo:field(x,'title'),descripcion:field(x,'description'),fecha:field(x,'pubDate'),link:field(x,'link'),fuente:name});sources.push({name,count:items.length});}catch(e){sources.push({name,status:'unavailable'});}
 }
 for(const geo of ['US','MX']){
 try{const items=entries(await (await get('https://trends.google.com/trending/rss?geo='+geo)).text());for(const x of items)trends.push({term:field(x,'title'),traffic:field(x,'ht:approx_traffic')||null,geo,reference:'https://trends.google.com/trending?geo='+geo});sources.push({name:'Google Trends '+geo,count:items.length});}catch(e){sources.push({name:'Google Trends '+geo,status:'unavailable'});}
 }
 const token=process.env.FACEBOOK_PAGE_TOKEN;
 if(token&&process.env.FACEBOOK_PAGE_ID==='160291140702239'){
 const h={Authorization:'Bearer '+token},base='https://graph.facebook.com/v26.0/';
 const diagnostic=[];
 async function readGraph(label,path){
  try{
   const res=await fetch(base+path,{headers:h,signal:AbortSignal.timeout(15000),redirect:'error'});
   const d=await res.json();
   diagnostic.push({query:label,httpStatus:res.status,errorCode:d.error?.code??null,errorSubcode:d.error?.error_subcode??null,ok:res.ok&&!d.error});
   return res.ok&&!d.error?d:null;
  }catch(e){diagnostic.push({query:label,status:'network_or_parse_failure'});return null;}
 }
 const who=await readGraph('identity','me?fields=id');
 if(who?.id==='160291140702239'){
  const edge='160291140702239/posts?limit=50&fields=';
  const basic=await readGraph('basic_posts',edge+'id,message,created_time');
  if(Array.isArray(basic?.data)){
   const fields=[['reactions','id,reactions.limit(0).summary(true)'],['comments','id,comments.limit(0).summary(true)'],['shares','id,shares']];
   const maps={};
   for(const [label,field] of fields){
    const d=await readGraph(label,edge+encodeURIComponent(field));
    maps[label]=new Map((Array.isArray(d?.data)?d.data:[]).map(p=>[p.id,label==='shares'?p.shares?.count:p[label]?.summary?.total_count]));
   }
   for(const p of basic.data){
    const values=fields.map(([label])=>maps[label].get(p.id));
    const known=values.filter(Number.isFinite);
    if(known.length)posts.push({message:p.message,interactions:known.reduce((a,b)=>a+b,0),observedMetricCount:known.length});
   }
   sources.push({name:'Own Facebook posts',count:posts.length,postsRead:basic.data.length,metricCoverage:fields.map(([label])=>({metric:label,count:[...maps[label].values()].filter(Number.isFinite).length})),diagnostic});
  }else sources.push({name:'Own Facebook posts',status:'unavailable',diagnostic});
 }else sources.push({name:'Own Facebook posts',status:'identity_failed',diagnostic});
 }else sources.push({name:'Own Facebook posts',status:'not_configured'});
 const ranked=scoreCandidates(news,trends,posts);
 const opportunities=selectOpportunities(ranked);
 console.log(JSON.stringify({mode:'READ_ONLY',published:false,sources,trendCount:trends.length,newsCount:news.length,rankedCount:ranked.length,opportunityCount:opportunities.length,decision:opportunities.length?'REVIEW_OPPORTUNITIES':'NO_QUALIFIED_OPPORTUNITY',opportunities,candidates:ranked.slice(0,8).map(({title,source,url,priority,trendMatches,thematicMatches,historicalMatches,historicalInteractions,historicalPrior,evidenceStatus,viralConfirmed})=>({title,source,url,priority,trendMatches,thematicMatches,historicalMatches,historicalInteractions,historicalPrior,evidenceStatus,viralConfirmed}))},null,2));
}
if(require.main===module)main().catch(()=>{console.log('RADAR_READ_FAILED');process.exitCode=1;});
module.exports={scoreCandidates,selectOpportunities};
