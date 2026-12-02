'use strict';
// Single explicitly authorized diagnostic. Never enters the publishable queue.
const {createHash}=require('node:crypto');
const {decodeEditorialJPEG}=require('./PasarelaJPEGDecodeV1');
const {composeEditorialLayout:compose}=require('./PasarelaEditorialLayoutV2');
const {MODEL}=require('./PasarelaAIEditorialV1');
const ID='PILOT-3-JPEG';
const KEY=createHash('sha256').update('pasarela:'+ID).digest('hex');
const HEADLINE='Verde esmeralda: elegancia coordinada en pareja';
const CREDIT='Imagen editorial ilustrativa generada con IA';
const PROMPT='Original international luxury fashion magazine editorial photograph. Two fictional adult fashion models, one in a contemporary tailored deep emerald green evening suit and one in a sophisticated emerald green silk evening gown. Both garments visibly emerald green, coordinated without being identical. Refined elegant poses, modern minimalist architectural set in warm stone, carefully directed soft studio lighting, rich fabric textures, realistic anatomy, editorial campaign composition, portrait photograph, balanced quiet space at bottom for headline. No writing, logos, brands or watermarks. Not a real event or real people.';
async function runIsolatedPilot({pool,env=process.env,fetcher=fetch,decode=decodeEditorialJPEG,render=compose}={}){
 if(env.PASARELA_AI_JPEG_RETRY_ENABLED!=='yes'||env.PASARELA_AI_EDITORIAL_ENABLED!=='yes'||env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes'||!env.OPENAI_API_KEY||!pool)return {status:'ISOLATED_DISABLED'};
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_ai_editorial_attempts_v1 (day text PRIMARY KEY,status text NOT NULL,created_at timestamptz DEFAULT now())");
 const lock=await pool.query("INSERT INTO pasarela_ai_editorial_attempts_v1(day,status) SELECT $1,'ISOLATED_REQUEST_STARTED' WHERE EXISTS(SELECT 1 FROM pasarela_ai_editorial_attempts_v1 WHERE day='PILOT-2-IMAGE-ONLY' AND status LIKE 'ISOLATED_DECODE_ERROR%') ON CONFLICT DO NOTHING RETURNING day",[ID]);
 if(!lock.rowCount)return {status:'ISOLATED_NOT_RESERVED'};
 let step='REQUEST',httpStatus=null,requestId='';
 const set=async status=>{
  const detail=[status,httpStatus===null?'':'HTTP_'+httpStatus,requestId?'REQ_'+requestId:''].filter(Boolean).join(' · ');
  await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET status=$2 WHERE day=$1',[ID,detail]);
  console.log(JSON.stringify({status,httpStatus,requestId:requestId||undefined}));return {status};
 };
 try{
  const res=await fetcher('https://api.openai.com/v1/images/generations',{method:'POST',redirect:'error',signal:AbortSignal.timeout(240000),headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:MODEL,prompt:PROMPT,n:1,size:'1024x1536',quality:'high',output_format:'jpeg',output_compression:95,background:'opaque'})});
  httpStatus=res.status;
  const rid=res.headers?.get?.('x-request-id');if(typeof rid==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(rid))requestId=rid;
  step='RESPONSE_JSON';
  const data=await res.json();
  if(!res.ok){const code=typeof data.error?.code==='string'&&/^[a-zA-Z0-9_]{1,80}$/.test(data.error.code)?'_'+data.error.code:'';return await set('ISOLATED_API_ERROR'+code);}
  step='RESPONSE_FORMAT';
  const b64=data.data?.[0]?.b64_json;
  if(typeof b64!=='string'||!b64.length||b64.length>24000000)return await set('ISOLATED_BASE64_MISSING_OR_OVERSIZE');
  const bytes=Buffer.from(b64,'base64');
  step='RAW_STORAGE';
  await pool.query('ALTER TABLE pasarela_ai_editorial_attempts_v1 ADD COLUMN IF NOT EXISTS raw_image bytea');
  await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET raw_image=$2 WHERE day=$1',[ID,bytes]);
  if(bytes.length<24||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return await set('ISOLATED_INVALID_JPEG');
  step='DECODE';const image=await decode(bytes);
  const w=image.width,h=image.height;
  if(w<800||h<1000||w>4096||h>4096||w*h>12000000)return await set('ISOLATED_INVALID_SIZE');
  step='COMPOSITION';const photo={image,credit:CREDIT};
  const feed=render(photo,HEADLINE,1080,1350),story=render(photo,HEADLINE,1080,1920);
  step='STORAGE';
  await pool.query("CREATE TABLE IF NOT EXISTS pasarela_viral_outbox_v1 (key text PRIMARY KEY,theme text NOT NULL,caption text NOT NULL,story bytea NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL DEFAULT 'PREVIEW',external_id text)");
  await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS feed bytea');
  await pool.query("INSERT INTO pasarela_viral_outbox_v1(key,theme,caption,story,feed,status) VALUES($1,$2,$3,$4,$5,'VISUAL_TEST') ON CONFLICT DO NOTHING",[KEY,'PRUEBA PRIVADA · Editorial IA',HEADLINE+'\n\n'+CREDIT+'\n\nMuestra de diagnóstico, sin evaluación Claude ni autorización de publicación.',story,feed]);
  return await set('ISOLATED_IMAGE_READY');
 }catch(e){const kind=e?.name==='TimeoutError'||e?.name==='AbortError'?'TIMEOUT':e?.name==='TypeError'?'TYPE_ERROR':'ERROR';return await set('ISOLATED_'+step+'_'+kind);}
}
module.exports={runIsolatedPilot,ID};
