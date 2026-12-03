'use strict';
// One bounded private review of the already paid second image. Never publishes or generates.
const {createHash}=require('node:crypto');
const {assess,requestDigitalReview,usageOf}=require('./PasarelaEditorialQualityV2');
const ID='CALIBRATION-V2-LIVE-PILOT-2';
async function calibrate({pool,env=process.env,fetcher=fetch}={}){
 if(!pool||env.PASARELA_AI_EDITORIAL_ENABLED!=='yes'||!env.ANTHROPIC_API_KEY)return {status:'CALIBRATION_DISABLED'};
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_quality_calibration_v2(id text PRIMARY KEY,status text NOT NULL,created_at timestamptz DEFAULT now(),image_sha256 text NOT NULL,diagnostic jsonb,provider_usage jsonb)");
 const prev=(await pool.query("SELECT status FROM pasarela_quality_calibration_v2 WHERE id=$1",[ID])).rows[0];
 if(prev)return {status:'CALIBRATION_ALREADY_RESERVED'};
 const row=(await pool.query("SELECT status,raw_image,draft_summary FROM pasarela_ai_editorial_attempts_v1 WHERE day='LIVE-PILOT-2'")).rows[0];
 const raw=row?.raw_image,d=row?.draft_summary;
 if(row?.status!=='AI_EDITORIAL_REJECTED'||!Buffer.isBuffer(raw)||raw.length<24||raw.length>4000000||raw[0]!==255||raw[1]!==216||raw[2]!==255||!d?.headline||!d?.subject||!d?.artStyle)return {status:'CALIBRATION_INPUT_UNAVAILABLE'};
 const hash=createHash('sha256').update(raw).digest('hex');
 const lock=await pool.query("INSERT INTO pasarela_quality_calibration_v2(id,status,image_sha256) VALUES($1,'REVIEW_RESERVED',$2) ON CONFLICT DO NOTHING RETURNING id",[ID,hash]);
 if(!lock.rowCount)return {status:'CALIBRATION_ALREADY_RESERVED'};
 const save=async(status,diagnostic=null,usage=null)=>{await pool.query("UPDATE pasarela_quality_calibration_v2 SET status=$2,diagnostic=$3::jsonb,provider_usage=$4::jsonb WHERE id=$1",[ID,status,JSON.stringify(diagnostic),JSON.stringify(usage)]);return {status};};
 try{
 const response=await requestDigitalReview({draft:{headline:d.headline,imageQuery:d.subject,artStyle:d.artStyle},apiKey:env.ANTHROPIC_API_KEY,fetcher,imageBytes:raw,allowSuggestion:false});
 if(!response.ok)return await save('CALIBRATION_HTTP_'+response.status);
 const data=await response.json(),review=assess(data);
 return await save(review.approved?'CALIBRATION_APPROVED_PRIVATE_ONLY':'CALIBRATION_REJECTED_PRIVATE_ONLY',review,usageOf(data));
 }catch{return await save('CALIBRATION_UNCERTAIN_NO_RETRY');}
}
module.exports={calibrate,ID};
