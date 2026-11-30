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
function scoreCandidates(news,trends,posts,now=Date.now()){
 // Require an explicit fashion or beauty angle in the headline, not incidental RSS body keywords.
 const editorial=/\b(moda|fashion|pasarela|runway|vestidos?|dress|outfits?|maquillaje|makeup|belleza|beauty|supermodelos?|supermodels?|miss universo|miss universe|alfombra roja|red carpet|zapatos?|sneakers|tacones|peinados?|hairstyles?|couture|modelaje|street style)\b/;
 const excluded=/\b(gatos?|perros?|veterinari[oa]s?|mascotas?|pets?|cats?|dogs?|recibidor|mobiliario|decoracion|interiorismo|furniture|home decor|recetas?|recipes?)\b/;
 const eligible=news.filter(n=>{const t=norm(n.titulo||n.title);return editorial.test(t)&&!excluded.test(t);});
 return rankCandidates(eligible,{now}).map(n=>{
 const title=' '+norm(n.title)+' ';
 const matches=trends.filter(t=>{const q=norm(t.term);return q.length>=5&&title.includes(' '+q+' ');});
 const observed=posts.filter(p=>{const words=norm(p.message).split(' ').filter(w=>w.length>=6);return [...new Set(words)].filter(w=>title.includes(' '+w+' ')).length>=2;});
 const interactions=observed.map(p=>p.interactions).filter(Number.isFinite);
 return {...n,trendMatches:matches,historicalMatches:observed.length,historicalInteractions:interactions.length?Math.max(...interactions):null,priority:n.score+Math.min(30,matches.length*15)+Math.min(25,interactions.length?Math.log10(1+Math.max(...interactions))*8:0),evidenceStatus:matches.length?'search_trend_match':interactions.length?'historical_engagement_match':'editorial_only',viralConfirmed:false};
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
 try{const h={Authorization:'Bearer '+token};const base='https://graph.facebook.com/v26.0/';const who=await(await get(base+'me?fields=id',h)).json();if(who.id!=='160291140702239')throw Error('PAGE');const d=await(await get(base+'160291140702239/posts?limit=50&fields=message,created_time,shares,reactions.limit(0).summary(true),comments.limit(0).summary(true)',h)).json();if(!Array.isArray(d.data))throw Error('DATA');for(const p of d.data){const r=p.reactions?.summary?.total_count,c=p.comments?.summary?.total_count,s=p.shares?.count;if(Number.isFinite(r)&&Number.isFinite(c))posts.push({message:p.message,interactions:r+c+(Number.isFinite(s)?s:0)});}sources.push({name:'Own Facebook posts',count:posts.length});}catch(e){sources.push({name:'Own Facebook posts',status:'unavailable'});}
 }else sources.push({name:'Own Facebook posts',status:'not_configured'});
 const ranked=scoreCandidates(news,trends,posts);
 console.log(JSON.stringify({mode:'READ_ONLY',published:false,sources,trendCount:trends.length,newsCount:news.length,rankedCount:ranked.length,candidates:ranked.slice(0,8).map(({title,source,url,priority,trendMatches,historicalMatches,historicalInteractions,evidenceStatus,viralConfirmed})=>({title,source,url,priority,trendMatches,historicalMatches,historicalInteractions,evidenceStatus,viralConfirmed}))},null,2));
}
if(require.main===module)main().catch(()=>{console.log('RADAR_READ_FAILED');process.exitCode=1;});
module.exports={scoreCandidates};
