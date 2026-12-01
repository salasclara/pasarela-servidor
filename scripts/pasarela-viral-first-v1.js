'use strict';
const {discover}=require('../src/services/ViralFirstDiscoveryV1');
async function fetchText(url){
 const allowed=new Set(['news.google.com','trends.google.com']);
 let current=new URL(url);
 for(let i=0;i<5;i++){
 if(current.protocol!=='https:'||!allowed.has(current.hostname)||current.username||current.password||current.port)throw Error('REDIRECT_BLOCKED');
 const res=await fetch(current,{signal:AbortSignal.timeout(12000),redirect:'manual',headers:{'User-Agent':'Mozilla/5.0 (compatible; PasarelaEditorialRadar/1.0)','Accept':'application/rss+xml, application/xml, text/xml'}});
 if([301,302,303,307,308].includes(res.status)){
 const location=res.headers.get('location');if(!location)throw Error('REDIRECT_BLOCKED');
 current=new URL(location,current);await res.body?.cancel();continue;
 }
 if(!res.ok)throw Error('HTTP_'+res.status);
 const text=await res.text();if(text.length>4000000)throw Error('RESPONSE_TOO_LARGE');return text;
 }
 throw Error('REDIRECT_BLOCKED');
}
async function main(){
 if(process.env.OPENAI_API_KEY&&process.env.TIKTOK_MCP_DATABASE_URL&&process.env.PASARELA_PREVIEW_PASSWORD){
 const {Pool}=require('pg');const aiPool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{const {makeAISample}=require('../src/services/PasarelaAISampleV3');console.log(JSON.stringify(await makeAISample(aiPool)));}catch{console.log(JSON.stringify({status:'AI_SAMPLE_FAILED'}));}finally{await aiPool.end();}
 }
 if(process.env.PEXELS_API_KEY&&process.env.TIKTOK_MCP_DATABASE_URL&&process.env.PASARELA_PREVIEW_PASSWORD){
 const {Pool}=require('pg');const samplePool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{const {makeSample}=require('../src/services/PasarelaVisualSampleV2');console.log(JSON.stringify(await makeSample(samplePool)));}catch{console.log(JSON.stringify({status:'VISUAL_SAMPLE_FAILED'}));}finally{await samplePool.end();}
 }
 const {classifyTikTok}=require('../src/services/TikTokTrendEvidenceV1');
 let tiktok={status:'NOT_CONFIGURED',published:false,opportunities:[],exploratory:[]};
 if(process.env.TIKTOK_MCP_BOOTSTRAP&&process.env.TIKTOK_MCP_DATABASE_URL&&process.env.TIKTOK_MCP_ENABLED==='yes'){
 const {Pool}=require('pg');
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{
 const {collect}=require('../src/services/TikTokRenewableDiscoveryV1');
 const snapshot=await collect({pool,bootstrap:process.env.TIKTOK_MCP_BOOTSTRAP});
 tiktok={status:snapshot.results.some(x=>x.ok)?'OK':'NO_SUCCESSFUL_QUERIES',...classifyTikTok(snapshot.results,{observedAt:snapshot.observedAt})};
 }catch(e){const msg=String(e?.message||'');tiktok.status=/^(HTTP_\d{3}|REFRESH_FAILED|INVALID_BOOTSTRAP|INVALID_TOKEN_ENDPOINT)$/.test(msg)?msg:'TIKTOK_DISCOVERY_FAILED';}
 finally{await pool.end();}
 }else if(process.env.TIKTOK_MCP_BOOTSTRAP){tiktok.status='WAITING_FOR_PRIVATE_DATABASE_AND_ENABLE_FLAG';}
 const result=await discover({fetchText,externalThemes:tiktok.opportunities,exploratoryThemes:tiktok.exploratory});
 const {draftTrendEditorial}=require('../src/services/PasarelaTrendEditorialV1');
 const editorial=draftTrendEditorial({opportunities:tiktok.opportunities,candidates:result.candidates});
 let dynamicStatus='DYNAMIC_DISABLED';
 if(process.env.PASARELA_DYNAMIC_EDITORIAL_ENABLED==='yes'&&process.env.TIKTOK_MCP_DATABASE_URL){
 const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{const {generate}=require('../src/services/PasarelaDynamicEditorialV2');const dynamic=await generate({pool,opportunities:tiktok.opportunities,candidates:result.candidates});dynamicStatus=dynamic.status;editorial.drafts.push(...dynamic.drafts);}catch{dynamicStatus='DYNAMIC_GENERATION_FAILED';}finally{await pool.end();}
 }
 console.log(JSON.stringify({status:'EDITORIAL_V2',dynamicStatus}));
 const {prepareTrendPreview}=require('../src/services/PasarelaTrendPreviewV1');
 let preview;
 if(process.env.PEXELS_API_KEY&&process.env.TIKTOK_MCP_DATABASE_URL){
 const {Pool}=require('pg');const photoPool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{const {renderEditorialPhoto}=require('../src/services/PasarelaEditorialPhotoV2');preview=await prepareTrendPreview(editorial,{photoRenderer:draft=>renderEditorialPhoto(draft,{pool:photoPool}),skipKey:async key=>{const q=await photoPool.query("SELECT key FROM pasarela_viral_outbox_v1 WHERE key=$1 AND (status<>'PREVIEW' OR feed IS NOT NULL)",[key]);return !!q.rowCount;}});}finally{await photoPool.end();}
 }else preview=await prepareTrendPreview(editorial);
 console.log(JSON.stringify({status:'VISUAL_V2',photos:preview.items.filter(i=>i.feed.rights==='PEXELS_ILLUSTRATIVE_LICENSE').length,graphics:preview.items.filter(i=>i.feed.rights==='ORIGINAL_BRANDED_GRAPHIC').length,dynamicStatus}));
 const production={...preview,items:preview.items.map(({story,feed,...item})=>({...item,feed:{mimeType:feed.mimeType,width:feed.width,height:feed.height,rights:feed.rights,bytes:feed.buffer.length},story:{mimeType:story.mimeType,width:story.width,height:story.height,rights:story.rights,bytes:story.buffer.length}}))};
 let outbox={status:'NOT_CONFIGURED',items:[]};
 if(process.env.TIKTOK_MCP_DATABASE_URL){
 const {Pool}=require('pg');
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{const {stage}=require('../src/services/PasarelaViralOutboxV1');outbox={status:'OK',items:await stage(pool,preview)};const {planNext}=require('../src/services/PasarelaViralPublishPlanV1');outbox.publishPlan=await planNext(pool,{pageId:process.env.FACEBOOK_PAGE_ID});}catch{outbox={status:'OUTBOX_FAILED',items:[]};}finally{await pool.end();}
 }
 console.log(JSON.stringify({...result,tiktok,editorial,production,outbox},null,2));
}
main().catch(()=>{console.log(JSON.stringify({mode:'READ_ONLY',published:false,error:'DISCOVERY_FAILED'}));process.exitCode=1;});
