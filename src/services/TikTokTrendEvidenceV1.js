'use strict';
// Shared TikTok evidence adapter. No credentials, publishing or network.
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const profiles=Object.freeze({
 pasarela:{match:/\b(moda|fashion|zara|old money|louis vuitton|miss universe|miss universo|red carpet|alfombra roja|beauty|belleza|runway|makeup|vestidos?|outfits?)\b/,exclude:/\b(gta|fortnite|gaming|hotel|resort|coupon|nfl)\b/},
 fancy:{match:/\b(home decor|home organization|kitchen organization|pantry|cleaning hacks|home reset|storage ideas|interior design|organizacion del hogar|decoracion|old money|zara|fashion)\b/,exclude:/\b(gta|fortnite|gaming|hotel|resort)\b/},
 fancy_home:{match:/\b(home decor|home organization|kitchen organization|pantry organization|cleaning hacks|home reset|storage ideas|small space organization|closet organization|laundry room|home improvement|organizacion del hogar|organizacion de cocina|despensa|limpieza del hogar|decoracion del hogar|organizar espacios)\b/,exclude:/\b(gta|fortnite|gaming|hotel|resort|fashion|moda|makeup|maquillaje|beauty|belleza|zara|old money|miss universe)\b/}
});
function unpack(row){
 if(!row?.ok||row.truncated)return [];
 let payload=row.data;
 if(Array.isArray(payload)){const block=payload.find(x=>x.type==='text');try{payload=JSON.parse(block?.text||'');}catch{return [];}}
 if(payload?.code!==0||!Array.isArray(payload.data?.search_keywords))return [];
 return payload.data.search_keywords.filter(x=>typeof x==='string'&&x.trim()&&x.length<=255).slice(0,20);
}
function classifyTikTok(results,{brand='pasarela',observedAt,now=Date.now()}={}){
 const profile=profiles[brand];if(!profile)throw Error('UNKNOWN_BRAND');
 const age=now-Date.parse(observedAt);if(!Number.isFinite(age)||age<0||age>24*3600000)throw Error('STALE_OR_INVALID_OBSERVATION');
 const map=new Map();
 for(const row of results||[]){
 const general=row.query==='general_trends';
 for(const [index,term] of unpack(row).entries()){
 const key=normalize(term);if(!profile.match.test(key)||profile.exclude.test(key))continue;
 const prior=map.get(key)||{term,brand,observedAt,signals:[],views:null,engagement:null,socialViralityConfirmed:false};
 prior.signals.push({provider:'TikTok Social MCP',tool:general?'discovery_search':'discovery_search_recommend_get',query:row.query,listPosition:index+1,evidence:general?'GENERAL_TREND_LIST':'RELATED_KEYWORD',reference:'https://www.tiktok.com/search?q='+encodeURIComponent(term)});
 map.set(key,prior);
 }
 }
 const rows=[...map.values()].map(x=>({...x,priority:x.signals.some(s=>s.evidence==='GENERAL_TREND_LIST')?'RESEARCH_NOW':'EXPLORATORY_ONLY',published:false}));
 return {brand,mode:'READ_ONLY',published:false,opportunities:rows.filter(x=>x.priority==='RESEARCH_NOW'),exploratory:rows.filter(x=>x.priority==='EXPLORATORY_ONLY')};
}
module.exports={classifyTikTok,profiles};
