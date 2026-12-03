'use strict';
// Dedicated one-shot worker; safe by default and never imports the legacy server.
const {Pool}=require('pg');
const {runSlot}=require('../src/services/PasarelaViralScheduleV1');
const {publishOne}=require('../src/services/PasarelaViralReleaseV1');
async function main(){
 const enabled=process.env.PASARELA_VIRAL_PUBLISH_ENABLED==='yes'&&process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes';
 const legacyDisabled=process.env.PASARELA_LEGACY_DISABLED_CONFIRMED==='yes';
 if(!enabled||!legacyDisabled){
 const result=await runSlot({enabled,legacyDisabled});
 console.log(JSON.stringify({mode:'DRY_RUN',...result,liveEnabled:false}));return;
 }
 if(!process.env.TIKTOK_MCP_DATABASE_URL)throw Error('DATABASE_REQUIRED');
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{
 const result=await runSlot({pool,enabled,legacyDisabled,pageId:process.env.FACEBOOK_PAGE_ID,token:process.env.FACEBOOK_PAGE_TOKEN,publish:publishOne});
 console.log(JSON.stringify({mode:'SCHEDULED_RELEASE',...result}));
 // Explicit retry signal only when no item was selected and no publish attempt was made.
 if(result.status==='NO_QUALIFIED_VIRAL_PHOTO')process.exitCode=75;
 }finally{await pool.end();}
}
main().catch(()=>{console.log(JSON.stringify({status:'WORKER_FAILED',published:null,retryAutomatically:false}));process.exitCode=1;});
