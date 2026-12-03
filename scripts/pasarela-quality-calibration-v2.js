'use strict';
const {Pool}=require('pg');
const {calibrate}=require('../src/services/PasarelaQualityCalibrationV2');
async function main(){
 if(!process.env.TIKTOK_MCP_DATABASE_URL)return;
 const pool=new Pool({connectionString:process.env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 try{console.log(JSON.stringify(await calibrate({pool})));}finally{await pool.end();}
}
main().catch(()=>{console.log(JSON.stringify({status:'CALIBRATION_FAILED_NO_RETRY'}));process.exitCode=1;});
