'use strict';
const {Pool}=require('pg');
const {reviewStoredImage}=require('../src/services/PasarelaStoredImageReviewV1');
async function main(){
 if(process.env.PASARELA_AI_EDITORIAL_ENABLED!=='yes'||process.env.PASARELA_AI_JPEG_RETRY_ENABLED!=='yes'||process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes'||!process.env.TIKTOK_MCP_DATABASE_URL)return;
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{console.log(JSON.stringify(await reviewStoredImage({pool})));}finally{await pool.end();}
}
main().catch(()=>{console.log(JSON.stringify({status:'STORED_REVIEW_WORKER_ERROR'}));process.exitCode=1;});
