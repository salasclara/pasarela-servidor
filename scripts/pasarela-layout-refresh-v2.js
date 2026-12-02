'use strict';
const {Pool}=require('pg');
const {refreshApprovedLayout}=require('../src/services/PasarelaLayoutRefreshV2');
async function main(){
 if(!process.env.TIKTOK_MCP_DATABASE_URL||process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes')return;
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{console.log(JSON.stringify(await refreshApprovedLayout({pool})));}finally{await pool.end();}
}
main().catch(()=>{console.log(JSON.stringify({status:'LAYOUT_V2_REFRESH_ERROR'}));process.exitCode=1;});
