'use strict';
// Cost-gated, one-attempt-per-draft Fancy HOME visual generation.
// Stores attempt evidence in Fancy's own PostgreSQL table; never calls Pasarela's renderer.
const {createHash}=require('node:crypto');
const {decodeEditorialJPEG}=require('./FancyHomeJPEGDecodeV1');
const {buildFancyHomeImagePrompt,evaluateHomeVisual,selectHomeArtDirection,productImagePolicy}=require('./FancyHomeArtDirectionV1');
const {composeFancyHomeLayout}=require('./FancyHomeEditorialLayoutV1');
const productionBudget=require('./FancyHomeProductionBudgetV1');
const MODEL='gpt-image-2.5-flare';
function sha(bytes){return createHash('sha256').update(bytes).digest('hex');}
async function renderFancyHomeVisual(draft,{pool,env=process.env,fetcher=fetch,budgetId}={}){
 if(env.FANCY_HOME_AI_VISUAL_ENABLED!=='yes')return {status:'DISABLED'};
 if(!pool||!env.OPENAI_API_KEY||!env.ANTHROPIC_API_KEY)return {status:'CONFIGURATION_REQUIRED'};
 if(env.FANCY_HOME_PRODUCTION_BUDGET_ENABLED!=='yes'||!budgetId)return {status:'BLOCKED_PRODUCTION_BUDGET_RESERVATION_REQUIRED'};
 if(!draft||draft.category!=='HOME'||typeof draft.slug!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug))return {status:'INVALID_HOME_DRAFT'};
 const retail=/\b(?:amazon|affiliate|product recommendation|buy this|shop this|product link|producto recomendado|enlace de compra)\b/i.test([draft.title,draft.visualBrief,...(draft.sections||[]).map(s=>s.body)].join(' '));
 const productPolicy=productImagePolicy({hasSpecificRetailProduct:retail,authorizedProductImage:draft.authorizedProductImage===true});
 if(!productPolicy.allowed)return {status:productPolicy.reason};
 const direction=selectHomeArtDirection({title:draft.title,visualBrief:draft.visualBrief});
 const prompt=buildFancyHomeImagePrompt({title:draft.title,visualBrief:draft.visualBrief,artStyle:direction.id});
 if(!prompt.allowed)return {status:prompt.reason,artStyle:direction.id};
 await pool.query("CREATE TABLE IF NOT EXISTS fancy_home_ai_visual_attempts_v1 (draft_slug text PRIMARY KEY, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), art_style text NOT NULL, review_diagnostic jsonb, raw_image bytea, feed_image bytea, story_image bytea, visual_metadata jsonb)");
 await pool.query('ALTER TABLE fancy_home_ai_visual_attempts_v1 ADD COLUMN IF NOT EXISTS feed_image bytea, ADD COLUMN IF NOT EXISTS story_image bytea, ADD COLUMN IF NOT EXISTS visual_metadata jsonb');
 const reserved=await pool.query("INSERT INTO fancy_home_ai_visual_attempts_v1(draft_slug,status,art_style) VALUES($1,'REQUEST_STARTED',$2) ON CONFLICT DO NOTHING RETURNING draft_slug",[draft.slug,direction.id]);
 if(!reserved.rowCount)return {status:'ATTEMPT_ALREADY_RESERVED'};
 const set=async(status,diagnostic=null)=>{await pool.query('UPDATE fancy_home_ai_visual_attempts_v1 SET status=$2,review_diagnostic=$3::jsonb WHERE draft_slug=$1',[draft.slug,status,diagnostic?JSON.stringify(diagnostic):null]);};
 let stage='IMAGE_REQUEST';
 try{
  if(!await productionBudget.beginPaid(pool,budgetId))return {status:'BLOCKED_PRODUCTION_BUDGET'};
  const response=await fetcher('https://api.openai.com/v1/images/generations',{method:'POST',redirect:'error',signal:AbortSignal.timeout(240000),headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:MODEL,n:1,size:'1024x1536',quality:'high',output_format:'jpeg',output_compression:95,background:'opaque',prompt:prompt.prompt})});
  if(!response.ok){await set('IMAGE_HTTP_'+response.status);return {status:'IMAGE_HTTP_'+response.status};}
  const data=await response.json();
  if(!await productionBudget.finishPaid(pool,budgetId,'openai-image-2.5-flare',data.usage))throw Error('IMAGE_USAGE_UNKNOWN_OR_OVER_RESERVE');
  const b64=data.data?.[0]?.b64_json;
  if(typeof b64!=='string'||b64.length>24000000)throw Error('INVALID_IMAGE_RESPONSE');
  const bytes=Buffer.from(b64,'base64');
  await pool.query('UPDATE fancy_home_ai_visual_attempts_v1 SET raw_image=$2 WHERE draft_slug=$1',[draft.slug,bytes]);
  stage='IMAGE_DECODE';
  const image=await decodeEditorialJPEG(bytes);
  stage='VISION_REVIEW';
  const small=require('@napi-rs/canvas').createCanvas(640,960);
  small.getContext('2d').drawImage(image,0,0,640,960);
  if(!await productionBudget.beginPaid(pool,budgetId))return {status:'BLOCKED_PRODUCTION_BUDGET'};
  const review=await reviewImage({draft,style:direction,bytes:small.toBuffer('image/png'),apiKey:env.ANTHROPIC_API_KEY,fetcher});
  if(!review.ok){await set('REVIEW_HTTP_'+review.status);return {status:'REVIEW_HTTP_'+review.status};}
  const result=await review.json();
  if(!await productionBudget.finishPaid(pool,budgetId,'claude-sonnet-4-6',result.usage))throw Error('REVIEW_USAGE_UNKNOWN_OR_OVER_RESERVE');
  const raw=result.content?.find(x=>x.type==='tool_use'&&x.name==='review_home_image')?.input;
  const assessment=evaluateHomeVisual(raw);
  const evidence=assessment?.approved?assessment:null;
  const imageSha256=sha(bytes);
  const diagnostic={score:assessment?.score??null,visualScore:assessment?.visualScore??null,matchScore:assessment?.matchScore??null,visualPass:assessment?.visualPass===true,matchPass:assessment?.matchPass===true,criteria:assessment?.criteria??null,flags:assessment?.flags??null,artStyle:direction.id,approved:!!evidence,reviewVersion:'FANCY_HOME_DIGITAL_MAGAZINE_V2',reason:assessment?.reason??'INVALID_REVIEW',suggestion:assessment?.suggestion??null,explanation:assessment?.explanation??'',imageSha256};
  await set(evidence?'AI_EDITORIAL_APPROVED':'AI_EDITORIAL_REJECTED',diagnostic);
  if(!evidence)return {status:'AI_EDITORIAL_REJECTED',visualEvidence:diagnostic,reviewImage:{imageBase64:bytes.toString('base64'),imageSha256,mimeType:'image/jpeg'}};
  stage='COMPOSITION';
  const feed=composeFancyHomeLayout({image},draft.title,1080,1350),story=composeFancyHomeLayout({image},draft.title,1080,1920);
  const visualHashes={imageSha256:sha(bytes),feedSha256:sha(feed),storySha256:sha(story),mimeType:'image/jpeg',feedMimeType:'image/png',storyMimeType:'image/png'};
  await pool.query('UPDATE fancy_home_ai_visual_attempts_v1 SET feed_image=$2,story_image=$3,visual_metadata=$4::jsonb WHERE draft_slug=$1',[draft.slug,feed,story,JSON.stringify(visualHashes)]);
  return {status:'AI_EDITORIAL_APPROVED',artStyle:direction.id,aiDisclosure:'Imagen ilustrativa generada con IA',visualEvidence:{...evidence,imageSha256:sha(bytes)},visual:{
   imageBase64:bytes.toString('base64'),imageSha256:sha(bytes),mimeType:'image/jpeg',
   feedBase64:feed.toString('base64'),feedSha256:sha(feed),feedMimeType:'image/png',
   storyBase64:story.toString('base64'),storySha256:sha(story),storyMimeType:'image/png'
  }};
 }catch(error){
  const kind=error?.name==='TimeoutError'||error?.name==='AbortError'?'TIMEOUT':'ERROR';
  await set('UNCERTAIN_'+stage+'_'+kind);
  return {status:'UNCERTAIN_'+stage+'_'+kind};
 }
}
async function reviewImage({draft,style,bytes,apiKey,fetcher}){
 const MAX=require('./FancyHomeArtDirectionV1').REVIEW_MAX;
 const properties=Object.fromEntries(Object.entries(MAX).map(([k,max])=>[k,{type:'integer',minimum:0,maximum:max}]));
 for(const k of ['matchesTheme','styleFit','noCriticalDefects','notMisleading','materialFidelity'])properties[k]={type:'boolean'};
 properties.suggestion={type:'object',properties:{usable:{type:'boolean'},headline:{type:'string'},context:{type:'string'},question:{type:'string'}},required:['usable','headline','context','question'],additionalProperties:false};
 properties.explanation={type:'string'};
 return fetcher('https://api.anthropic.com/v1/messages',{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{'x-api-key':apiKey,'anthropic-version':'2023-06-01','Content-Type':'application/json'},body:JSON.stringify({
  model:'claude-sonnet-4-6',max_tokens:1200,system:'You are the strict digital magazine photo editor for Fancy By Roxette HOME. Score match 0-30, appeal 0-25, composition 0-15, lighting 0-10, realism 0-10, technical quality 0-10. Assess visual quality separately from match. Require style fit, faithful materials, correct topic, no misleading claim and no critical defect. Reject implausible geometry, changed textures/colors, text/logos, fake retail products and synthetic before-after scenes. If the image is strong but only the headline fit is weak, optionally suggest a precise Spanish angle faithful to the same topic and visible image; never change the topic, invent results, or request another image. Use the tool only.',
  tools:[{name:'review_home_image',description:'Strict Fancy HOME visual review. Scores must follow maxima.',input_schema:{type:'object',properties,required:[...Object.keys(MAX),'matchesTheme','styleFit','noCriticalDefects','notMisleading','materialFidelity','suggestion','explanation'],additionalProperties:false}}],
  tool_choice:{type:'tool',name:'review_home_image',disable_parallel_tool_use:true},
  messages:[{role:'user',content:[{type:'image',source:{type:'base64',media_type:'image/png',data:bytes.toString('base64')}},{type:'text',text:JSON.stringify({headline:draft.title,visualBrief:draft.visualBrief,artStyle:style.id})}]}]
 })});
}
module.exports={renderFancyHomeVisual,MODEL,reviewImage};
