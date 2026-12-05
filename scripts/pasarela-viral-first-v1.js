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
 const privatePreparation=process.argv.includes('--isolated-acceptance');
 if(privatePreparation){
  const database=new URL(process.env.TIKTOK_MCP_DATABASE_URL||'invalid:');
  if(process.env.RAILWAY_ENVIRONMENT_NAME||!['127.0.0.1','localhost'].includes(database.hostname)||
     !/^\/pasarela_acceptance_[a-z0-9_]+$/.test(database.pathname)||database.search||
     process.env.PASARELA_PRODUCTION_ENABLED!=='yes'||
     process.env.PASARELA_VIRAL_PUBLISH_ENABLED!=='no'||process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED!=='no'||
     process.env.PASARELA_LEGACY_DISABLED_CONFIRMED==='yes'||process.env.FACEBOOK_PAGE_TOKEN){
   throw Error('ISOLATED_ACCEPTANCE_REQUIRED');
  }
  console.log(JSON.stringify({status:'ISOLATED_ACCEPTANCE',liveEnabled:false}));
  const missing=['OPENAI_API_KEY','ANTHROPIC_API_KEY','YOUTUBE_API_KEY'].filter(name=>!process.env[name]);
  if(missing.length){
   console.log(JSON.stringify({status:'ISOLATED_PROVIDER_KEYS_REQUIRED',missing,liveEnabled:false}));
   process.exitCode=1;
   return;
  }
 }
 const editorial={drafts:[]};
 let dynamicStatus='DYNAMIC_DISABLED';
 let measured={status:'DATABASE_REQUIRED',seeds:[]};
 if(process.env.TIKTOK_MCP_DATABASE_URL){
 const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_measured_health_v1 (id integer PRIMARY KEY CHECK(id=1),status text NOT NULL,measured_count integer,above_threshold integer,qualified_count integer,observed_at timestamptz NOT NULL DEFAULT now())");
 try{measured=await require('../src/services/PasarelaMeasuredViralV1').discoverMeasured({pool});}catch{measured={status:'MEASURED_DISCOVERY_FAILED',seeds:[]};}
 if(measured.status!=='ALREADY_OBSERVED')await pool.query("INSERT INTO pasarela_measured_health_v1(id,status,measured_count,above_threshold,qualified_count,observed_at) VALUES(1,$1,$2,$3,$4,now()) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,measured_count=EXCLUDED.measured_count,above_threshold=EXCLUDED.above_threshold,qualified_count=EXCLUDED.qualified_count,observed_at=EXCLUDED.observed_at",[measured.status,measured.measuredCount??null,measured.aboveThreshold??null,measured.seeds.length]);
 console.log(JSON.stringify({status:'MEASURED_RADAR',result:measured.status,measuredCount:measured.measuredCount??null,qualifiedCount:measured.seeds.length}));
 if(process.env.PASARELA_DYNAMIC_EDITORIAL_ENABLED==='yes'&&process.env.PASARELA_AI_EDITORIAL_ENABLED==='yes'){
 if(await require('../src/services/PasarelaAIEditorialV1').imageAttemptAvailable(pool,process.env,privatePreparation)){const dynamic=await require('../src/services/PasarelaDynamicEditorialV2').generate({pool,verifiedSeeds:measured.seeds});dynamicStatus=dynamic.status;editorial.drafts.push(...dynamic.drafts);}
 else {
 const env=process.env;
 const budget=require('../src/services/PasarelaProductionBudgetV1');
 if(env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED!=='yes')dynamicStatus='AI_EDITORIAL_PUBLISH_DISABLED';
 else if(!env.OPENAI_API_KEY||!env.ANTHROPIC_API_KEY)dynamicStatus='EDITORIAL_API_KEY_MISSING';
 else if(env.PASARELA_PRODUCTION_ENABLED==='yes')dynamicStatus=!budget.preparationSlot(new Date())?'OUTSIDE_PREPARATION_WINDOW':'PRODUCTION_BUDGET_CONFIG_INVALID';
 else dynamicStatus='LIVE_IMAGE_PILOT_NOT_ENABLED_OR_SPENT';
 }
 }
 }catch{dynamicStatus='DYNAMIC_GENERATION_FAILED';}finally{await pool.end();}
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
 let result={candidates:[]};
 try{result=await discover({fetchText,externalThemes:tiktok.opportunities,exploratoryThemes:tiktok.exploratory,maxThemes:4});}catch{console.log(JSON.stringify({status:'SUPPLEMENTAL_RESEARCH_FAILED'}));}
 console.log(JSON.stringify({status:'EDITORIAL_V2',dynamicStatus}));
 const {prepareTrendPreview}=require('../src/services/PasarelaTrendPreviewV1');
 let preview;
 if(process.env.PASARELA_AI_EDITORIAL_ENABLED==='yes'&&process.env.TIKTOK_MCP_DATABASE_URL){
 const {Pool}=require('pg');const photoPool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{const {renderAIEditorial}=require('../src/services/PasarelaAIEditorialV1');preview=await prepareTrendPreview(editorial,{requireMeasuredPhoto:true,requireAIEditorial:true,photoRenderer:draft=>renderAIEditorial(draft,{pool:photoPool,privatePreparation}),skipKey:async key=>{const q=await photoPool.query("SELECT key FROM pasarela_viral_outbox_v1 WHERE key=$1 AND (status<>'PREVIEW' OR feed IS NOT NULL)",[key]);return !!q.rowCount;}});}finally{await photoPool.end();}
 }else preview=await prepareTrendPreview(editorial,{requireMeasuredPhoto:true});
 console.log(JSON.stringify({status:'VISUAL_V2',photos:preview.items.filter(i=>i.feed.rights==='AI_EDITORIAL_V1').length,graphics:preview.items.filter(i=>i.feed.rights==='ORIGINAL_BRANDED_GRAPHIC').length,dynamicStatus}));
 const production={...preview,items:preview.items.map(({story,feed,...item})=>({...item,feed:{mimeType:feed.mimeType,width:feed.width,height:feed.height,rights:feed.rights,bytes:feed.buffer.length},story:{mimeType:story.mimeType,width:story.width,height:story.height,rights:story.rights,bytes:story.buffer.length}}))};
 let outbox={status:'NOT_CONFIGURED',items:[]};
 if(process.env.TIKTOK_MCP_DATABASE_URL){
 const {Pool}=require('pg');
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{const {stage}=require('../src/services/PasarelaViralOutboxV1');outbox={status:'OK',items:await stage(pool,preview)};const {planNext}=require('../src/services/PasarelaViralPublishPlanV1');outbox.publishPlan=await planNext(pool,{pageId:process.env.FACEBOOK_PAGE_ID});}catch{outbox={status:'OUTBOX_FAILED',items:[]};}finally{await pool.end();}
 }
 console.log(JSON.stringify({status:'DISCOVERY_SUMMARY',tiktokStatus:tiktok.status,googleCandidates:result.candidates.length,measuredStatus:measured.status,dynamicStatus,prepared:production.items.length,outboxStatus:outbox.status,planStatus:outbox.publishPlan?.status}));
}
main().catch(()=>{console.log(JSON.stringify({mode:'READ_ONLY',published:false,error:'DISCOVERY_FAILED'}));process.exitCode=1;});
