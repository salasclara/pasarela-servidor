'use strict';
const {Pool}=require('pg');
const {collect}=require('../src/services/PasarelaFacebookAnalyticsV1');
async function main(){
 if(process.env.PASARELA_FACEBOOK_ANALYTICS_ENABLED!=='yes'||!process.env.TIKTOK_MCP_DATABASE_URL)return;
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{console.log(JSON.stringify(await collect({pool})));}finally{await pool.end();}
}
main().catch(()=>{console.log(JSON.stringify({status:'ANALYTICS_SCAN_FAILED'}));process.exitCode=1;});
