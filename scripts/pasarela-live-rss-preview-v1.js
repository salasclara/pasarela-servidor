'use strict';
// Standalone read-only RSS smoke test. Never imports server.js or uses credentials.
const {buildDailyDraft}=require('../src/services/PasarelaDailyDraftV1');
const sources=[['Vogue México','https://www.vogue.mx/feed/rss'],['Trendencias','https://www.trendencias.com/feedburner.xml'],['Vogue','https://www.vogue.com/feed/rss']];
function field(xml,name){
 const m=xml.match(new RegExp('<'+name+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+name+'>','i'));
 return (m?.[1]||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').trim();
}
async function main(){
 const items=[];const observations=[];
 for(const [fuente,url] of sources){
  try{
   const res=await fetch(url,{signal:AbortSignal.timeout(12000),headers:{'User-Agent':'PasarelaEditorialPreview/1.0'}});
   if(!res.ok)throw Error('HTTP '+res.status);
   const xml=await res.text();
   const entries=[...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].slice(0,15);
   for(const [,entry] of entries)items.push({titulo:field(entry,'title'),descripcion:field(entry,'description'),fuente,link:field(entry,'link'),fecha:field(entry,'pubDate')});
   observations.push({fuente,items:entries.length});
  }catch(e){observations.push({fuente,error:e.message});}
 }
 const plan=buildDailyDraft({items});
 console.log(JSON.stringify({observations,received:items.length,ranked:plan.slots[0].source?1:0,mode:plan.mode,published:plan.published,slots:plan.slots.map(s=>({hour:s.hour,type:s.type,status:s.status,source:s.source||null}))},null,2));
 if(!plan.slots[0].source)process.exitCode=2;
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
