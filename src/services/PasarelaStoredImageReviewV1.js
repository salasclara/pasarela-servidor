'use strict';
// Review the already paid JPEG. No image generation; never creates a publishable row.
const {createHash}=require('node:crypto');
const {createCanvas}=require('@napi-rs/canvas');
const {decodeEditorialJPEG}=require('./PasarelaJPEGDecodeV1');
const {composeEditorialLayout:compose}=require('./PasarelaEditorialLayoutV2');
const {requestVisionReview,evaluate}=require('./PasarelaAIEditorialV1');
const ID='PILOT-3-REVIEW';
const SOURCE='PILOT-3-JPEG';
const KEY=createHash('sha256').update('pasarela:'+SOURCE).digest('hex');
const HEADLINE='Verde esmeralda: elegancia coordinada en pareja';
const CREDIT='Imagen editorial ilustrativa generada con IA';
const draft={headline:HEADLINE,imageQuery:'Two fictional adult fashion models, visibly emerald green tailored suit and emerald green silk evening gown, sophisticated luxury editorial styling'};
async function reviewStoredImage({pool,env=process.env,fetcher=fetch,decode=decodeEditorialJPEG,render=compose}={}){
 if(!pool||env.PASARELA_AI_EDITORIAL_ENABLED!=='yes'||env.PASARELA_AI_JPEG_RETRY_ENABLED!=='yes'||env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes'||!env.ANTHROPIC_API_KEY)return {status:'STORED_REVIEW_DISABLED'};
 const existing=(await pool.query("SELECT raw_image FROM pasarela_ai_editorial_attempts_v1 WHERE day=$1",[SOURCE])).rows[0]?.raw_image;
 if(!Buffer.isBuffer(existing)||existing.length<24||existing.length>18000000||existing[0]!==255||existing[1]!==216||existing[2]!==255)return {status:'STORED_IMAGE_UNAVAILABLE'};
 await pool.query('ALTER TABLE pasarela_ai_editorial_attempts_v1 ADD COLUMN IF NOT EXISTS review_evidence jsonb');
 const previous=(await pool.query('SELECT status,review_evidence FROM pasarela_ai_editorial_attempts_v1 WHERE day=$1',[ID])).rows[0];
 const hash=createHash('sha256').update(existing).digest('hex');
 const saved=previous?.review_evidence;
 const canResume=!!saved&&saved.approved===true&&saved.kind==='AI_EDITORIAL_V1'&&saved.score>=85&&saved.imageSha256===hash&&/^STORED_(COMPOSITION_ERROR|COMPOSITION_TYPE_ERROR|PREVIEW_STORAGE_ERROR|REVIEW_APPROVED_\d+_COMPOSITION_PENDING)/.test(previous.status||'');
 if(previous&&!canResume)return {status:'STORED_REVIEW_ALREADY_RESERVED'};
 const lock=canResume?await pool.query("UPDATE pasarela_ai_editorial_attempts_v1 SET status='STORED_COMPOSITION_RESUMED' WHERE day=$1 AND status=$2 RETURNING day",[ID,previous.status]):await pool.query("INSERT INTO pasarela_ai_editorial_attempts_v1(day,status) VALUES($1,'STORED_REVIEW_STARTED') ON CONFLICT DO NOTHING RETURNING day",[ID]);
 if(!lock.rowCount)return {status:'STORED_REVIEW_ALREADY_RESERVED'};
 const set=async status=>{await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET status=$2 WHERE day=$1',[ID,status]);console.log(JSON.stringify({status}));return {status};};
 let stage='VISION_REQUEST',evidence=canResume?saved:null;
 try{
  if(!evidence){
  // Use the saved JPEG itself when small enough; no dependence on local decoding for vision.
  let imageBytes=existing,mediaType='image/jpeg';
  if(existing.length>4000000){stage='VISION_RESIZE';const image=await decode(existing);const c=createCanvas(640,960);c.getContext('2d').drawImage(image,0,0,640,960);imageBytes=c.toBuffer('image/jpeg',90);}
  stage='VISION_REQUEST';
  const response=await requestVisionReview({draft,apiKey:env.ANTHROPIC_API_KEY,fetcher,imageBytes,mediaType});
  if(!response.ok)return await set('STORED_REVIEW_HTTP_'+response.status);
  stage='VISION_RESPONSE';const data=await response.json();
  evidence=data.stop_reason==='max_tokens'?null:evaluate(data.content?.find(x=>x.type==='tool_use'&&x.name==='review_image')?.input);
  if(!evidence)return await set('STORED_REVIEW_REJECTED_OR_INVALID');
  evidence.imageSha256=createHash('sha256').update(existing).digest('hex');
  stage='EVIDENCE_STORAGE';
  await pool.query('ALTER TABLE pasarela_ai_editorial_attempts_v1 ADD COLUMN IF NOT EXISTS review_evidence jsonb');
  await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET review_evidence=$2::jsonb,status=$3 WHERE day=$1',[ID,JSON.stringify(evidence),'STORED_REVIEW_APPROVED_'+evidence.score+'_COMPOSITION_PENDING']);
  }
  stage='COMPOSITION';
  const image=await decode(existing);
  if(image.width<800||image.height<1000||image.width>4096||image.height>4096||image.width*image.height>12000000)throw Error('INVALID_DIMENSIONS');
  const photo={image,credit:CREDIT},feed=render(photo,HEADLINE,1080,1350),story=render(photo,HEADLINE,1080,1920);
  stage='PREVIEW_STORAGE';
  const caption=HEADLINE+'\n\n'+CREDIT+'\n\nEvaluación automática Claude: '+evidence.score+'/100. Prueba privada, no autorizada para publicación.';
  await pool.query("INSERT INTO pasarela_viral_outbox_v1(key,theme,caption,story,feed,status) VALUES($1,$2,$3,$4,$5,'VISUAL_TEST') ON CONFLICT(key) DO UPDATE SET caption=EXCLUDED.caption,story=EXCLUDED.story,feed=EXCLUDED.feed WHERE pasarela_viral_outbox_v1.status='VISUAL_TEST'",[KEY,'PRUEBA PRIVADA · Editorial IA evaluada',caption,story,feed]);
  return await set('STORED_REVIEW_AND_COMPOSITION_READY_'+evidence.score);
 }catch(e){const kind=e?.name==='TimeoutError'||e?.name==='AbortError'?'TIMEOUT':e?.name==='TypeError'?'TYPE_ERROR':'ERROR';return await set('STORED_'+stage+'_'+kind+(evidence?'_REVIEW_SCORE_'+evidence.score:''));}
}
module.exports={reviewStoredImage,ID};
