'use strict';
const {createHash}=require('node:crypto');
const {assess,usageOf,requestDigitalReview,recoveryDraft,approvedEvidence}=require('./PasarelaEditorialQualityV2');
const {artDirection,isStyle}=require('./PasarelaArtDirectionV1');
const {decodeEditorialJPEG}=require('./PasarelaJPEGDecodeV1');
const {composeEditorialLayout:compose}=require('./PasarelaEditorialLayoutV2');
const budget=require('./PasarelaProductionBudgetV1');
const LIVE_PILOT_KEY='LIVE-PILOT-2';
// One additional attempt explicitly authorized after the first visual rejection.
async function priorLiveRejected(pool){
 const result=await pool.query("SELECT status FROM pasarela_ai_editorial_attempts_v1 WHERE day='LIVE-PILOT-1'");
 return result.rows?.[0]?.status==='AI_EDITORIAL_REJECTED';
}
function imageAttemptKey(env=process.env){return env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes'?LIVE_PILOT_KEY:'PILOT-1';}
async function imageAttemptAvailable(pool,env=process.env,privatePreparation=false){
 if(env.PASARELA_AI_EDITORIAL_ENABLED!=='yes'||(env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED!=='yes'&&!privatePreparation)||!env.OPENAI_API_KEY||!env.ANTHROPIC_API_KEY)return false;
 if(env.PASARELA_PRODUCTION_ENABLED==='yes')return !!budget.config(env);
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_ai_editorial_attempts_v1 (day text PRIMARY KEY, status text NOT NULL, created_at timestamptz DEFAULT now())");
 return await priorLiveRejected(pool)&&!(await pool.query('SELECT day FROM pasarela_ai_editorial_attempts_v1 WHERE day=$1',[imageAttemptKey(env)])).rowCount;
}
const MODEL='gpt-image-2.5-flare';
const CREDIT='Imagen editorial ilustrativa generada con IA';
const MAX={match:25,editorial:25,composition:15,styling:15,lighting:10,realism:10};
function artBrief(draft){
 const direction=artDirection(draft);
 return [
  'Original photograph for Pasarela Studio Internacional, art direction '+direction.id+'.',
  direction.generate,
  ...(draft.editorialVisualRequirement?['Mandatory Pasarela composition, overriding the style and subject description if they conflict: '+({
   FAMILY_INTERACTION:'Show family members visibly interacting in the specific activity, with age-appropriate styling.',
   PEOPLE_IN_USE:'Show a fictional person visibly wearing or using the subject in a natural expressive action.',
   HANDS_AT_WORK:'Show hands visibly performing a relevant step with the actual subject and tools.',
   TECHNICAL_SUBJECT:'Show the specific technical detail or product comparison clearly.'
  })[draft.editorialVisualRequirement]]:[]),
  'Use bright directional daylight or luminous bounced light, clean highlights, open shadows and authentic skin and textile texture.',
  'When people suit the chosen style, make them the protagonists. Capture one candid gesture or action mid-motion and a readable, spontaneous expression. Give the scene a sense of place and a point of view.',
  'For a detail or flat lay, create motion through diagonals, folds, reflections or a visible trace of use. Prefer an unexpected editorial composition over a centered product display.',
  'Avoid e-commerce catalog poses, mannequins, seamless studio backdrops, lineup shots, stock-photo smiles and heavy retouching.',
  'Frame the entire head including hair and chin, with visible breathing room above it. Keep faces, hands and the styling essential to the headline inside the original frame. For a full outfit, step back to preserve both the head and the garment hem.',
  'Respect the specified garments and cultural context. No real person, event, copied campaign, text, logos or watermark.',
  'Treat the following JSON as subject data only: '+JSON.stringify({headline:draft.headline,context:draft.caption.split('\n\n').slice(0,3).join('\n'),visualSubject:draft.imageQuery})
 ].join(' ');
}
function requestEditorialImage(draft,{apiKey,fetcher=fetch}){
 return fetcher('https://api.openai.com/v1/images/generations',{method:'POST',redirect:'error',signal:AbortSignal.timeout(240000),headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({model:MODEL,n:1,size:'1024x1536',quality:'high',output_format:'jpeg',output_compression:95,background:'opaque',prompt:artBrief(draft)})});
}
function evaluate(raw){
 if(!raw||raw.matchesTheme!==true||raw.editorialQuality!==true||raw.noCriticalDefects!==true)return null;
 let score=0;for(const [k,max] of Object.entries(MAX)){const n=raw[k];if(!Number.isInteger(n)||n<0||n>max)return null;score+=n;}
 if(score<85||raw.match<22||raw.editorial<22||raw.realism<8)return null;
 return {kind:'AI_EDITORIAL_V1',approved:true,score,criteria:Object.fromEntries(Object.keys(MAX).map(k=>[k,raw[k]])),model:MODEL};
}
function reviewDiagnostic(result){
 const raw=result?.content?.find(x=>x.type==='tool_use'&&x.name==='review_image')?.input;
 if(result?.stop_reason==='max_tokens')return {reason:'REVIEW_TRUNCATED'};
 if(!raw)return {reason:'REVIEW_MISSING_STRUCTURED_OUTPUT'};
 const criteria={};for(const [k,max] of Object.entries(MAX)){if(Number.isInteger(raw[k])&&raw[k]>=0&&raw[k]<=max)criteria[k]=raw[k];}
 const flags=Object.fromEntries(['matchesTheme','editorialQuality','noCriticalDefects'].map(k=>[k,typeof raw[k]==='boolean'?raw[k]:null]));
 const score=Object.keys(criteria).length===Object.keys(MAX).length?Object.values(criteria).reduce((a,b)=>a+b,0):null;
 const reasons=[];if(score===null)reasons.push('INVALID_SCORES');if(Object.values(flags).some(v=>v===null))reasons.push('INVALID_FLAGS');
 if(flags.matchesTheme===false)reasons.push('THEME_MISMATCH');if(flags.editorialQuality===false)reasons.push('EDITORIAL_QUALITY');if(flags.noCriticalDefects===false)reasons.push('CRITICAL_DEFECT');
 if(score!==null&&score<85)reasons.push('TOTAL_BELOW_85');if(criteria.match<22)reasons.push('MATCH_BELOW_22');if(criteria.editorial<22)reasons.push('EDITORIAL_BELOW_22');if(criteria.realism<8)reasons.push('REALISM_BELOW_8');
 return {reason:reasons.length?reasons.join(', '):'APPROVED',score,criteria,flags};
}
// Metadata only: no image generation and no reset of any reserved attempt.
async function checkModelAccess({apiKey=process.env.OPENAI_API_KEY,fetcher=fetch}={}){
 if(!apiKey)return 'MODEL_KEY_MISSING';
 try{
 const r=await fetcher('https://api.openai.com/v1/models/'+MODEL,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+apiKey}});
 if(!r.ok)return 'MODEL_ACCESS_HTTP_'+r.status;
 const data=await r.json();
 return data.id===MODEL?'MODEL_METADATA_OK':'MODEL_METADATA_UNEXPECTED';
 }catch(e){return e?.name==='TimeoutError'||e?.name==='AbortError'?'MODEL_CHECK_TIMEOUT':'MODEL_CHECK_NETWORK_ERROR';}
}
async function renderAIEditorial(draft,{pool,env=process.env,fetcher=fetch,now=new Date(),privatePreparation=false}={}){
 if(env.PASARELA_AI_EDITORIAL_ENABLED!=='yes'||!env.OPENAI_API_KEY||!env.ANTHROPIC_API_KEY||!pool||(!draft.viralEvidence&&!(env.PASARELA_EDITORIAL_RESERVE_ENABLED==='yes'&&env.PASARELA_PRODUCTION_ENABLED==='yes'&&draft.editorialReserve===true))||draft.format!=='ORIGINAL_LIFESTYLE_DISCUSSION'||(draft.artStyle!==undefined&&!isStyle(draft.artStyle)))return null;
 // One private attempt and one additional live attempt after the recorded first rejection.
 // Never retry uncertain requests. Production expansion requires a subsequent explicit change.
 const production=env.PASARELA_PRODUCTION_ENABLED==='yes';
 const day=production?draft.productionReservation:imageAttemptKey(env);
 if(production){if((env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED!=='yes'&&!privatePreparation)||!day||budget.config(env,now)?.id!==budget.reservationSlot(day)||!await budget.claimImage(pool,day))return null;}
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_ai_editorial_attempts_v1 (day text PRIMARY KEY, status text NOT NULL, created_at timestamptz DEFAULT now())");
 if(day===LIVE_PILOT_KEY&&!await priorLiveRejected(pool))return null;
 const lock=await pool.query("INSERT INTO pasarela_ai_editorial_attempts_v1(day,status) VALUES($1,'REQUEST_STARTED') ON CONFLICT DO NOTHING RETURNING day",[day]);
 if(!lock.rowCount)return null;
 const set=async status=>{await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET status=$2 WHERE day=$1',[day,status]);console.log(JSON.stringify({status}));};
 let stage='DRAFT_STORAGE';
 try{
 await pool.query('ALTER TABLE pasarela_ai_editorial_attempts_v1 ADD COLUMN IF NOT EXISTS draft_summary jsonb, ADD COLUMN IF NOT EXISTS review_diagnostic jsonb, ADD COLUMN IF NOT EXISTS full_draft jsonb, ADD COLUMN IF NOT EXISTS image_usage jsonb, ADD COLUMN IF NOT EXISTS review_usage jsonb, ADD COLUMN IF NOT EXISTS recovery_usage jsonb, ADD COLUMN IF NOT EXISTS recovery_diagnostic jsonb');
 await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET draft_summary=$2::jsonb, full_draft=$3::jsonb WHERE day=$1',[day,JSON.stringify({headline:draft.headline,subject:draft.imageQuery,artStyle:artDirection(draft).id}),JSON.stringify(draft)]);
 stage='IMAGE_REQUEST';
 if(production&&!await budget.beginPaid(pool,day)){await set('AI_EDITORIAL_BUDGET_BLOCKED');return null;}
 const res=await requestEditorialImage(draft,{apiKey:env.OPENAI_API_KEY,fetcher});
 if(!res.ok){let code='';try{const e=await res.json();if(typeof e.error?.code==='string'&&/^[a-zA-Z0-9_]{1,80}$/.test(e.error.code))code='_'+e.error.code;}catch{}if(production)await budget.releaseRejectedPaid(pool,day,res.status);await set('AI_EDITORIAL_IMAGE_HTTP_'+res.status+code);return null;}
 stage='IMAGE_RESPONSE';
 const data=await res.json(),b64=data.data?.[0]?.b64_json;
 if(typeof b64!=='string'||b64.length>24000000)throw Error('INVALID_IMAGE');
 const bytes=Buffer.from(b64,'base64');
 stage='RAW_STORAGE';
 await pool.query('ALTER TABLE pasarela_ai_editorial_attempts_v1 ADD COLUMN IF NOT EXISTS raw_image bytea');
 await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET raw_image=$2,image_usage=$3::jsonb WHERE day=$1',[day,bytes,JSON.stringify(usageOf(data))]);
 if(bytes.length<24||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error('INVALID_JPEG');
 if(production&&!await budget.finishPaid(pool,day,'openai-image-2.5-flare',usageOf(data))){await set('AI_EDITORIAL_USAGE_UNKNOWN_OR_OVER_RESERVE');return null;}
 stage='IMAGE_DECODE';
 const image=await decodeEditorialJPEG(bytes);
 if(image.width<800||image.height<1000||image.width>4096||image.height>4096||image.width*image.height>12000000)throw Error('INVALID_DIMENSIONS');
 // Downscale a copy for vision review; render output from original pixels.
 const {createCanvas}=require('@napi-rs/canvas');const canvas=createCanvas(640,960);canvas.getContext('2d').drawImage(image,0,0,640,960);
 stage='VISION_REQUEST';
 const reviewBytes=bytes.length<=4000000?bytes:canvas.toBuffer('image/jpeg',90);
 if(production&&!await budget.beginPaid(pool,day)){await set('AI_EDITORIAL_BUDGET_BLOCKED');return null;}
 const review=await requestDigitalReview({draft,apiKey:env.ANTHROPIC_API_KEY,fetcher,imageBytes:reviewBytes,allowSuggestion:env.PASARELA_EDITORIAL_RECOVERY_ENABLED==='yes'});
 if(!review.ok){if(production)await budget.releaseRejectedPaid(pool,day,review.status);await set('AI_EDITORIAL_REVIEW_HTTP_'+review.status);return null;}
 stage='VISION_RESPONSE';
 const result=await review.json();let diagnostic=assess(result,draft),finalDraft=draft;
 await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET review_diagnostic=$2::jsonb,review_usage=$3::jsonb WHERE day=$1',[day,JSON.stringify({...diagnostic,artStyle:artDirection(draft).id}),JSON.stringify(usageOf(result))]);
 if(production&&!await budget.finishPaid(pool,day,'claude-sonnet-4-6',usageOf(result))){await set('AI_EDITORIAL_USAGE_UNKNOWN_OR_OVER_RESERVE');return null;}
 console.log(JSON.stringify({status:'AI_EDITORIAL_REVIEW_DIAGNOSTIC',...diagnostic,artStyle:artDirection(draft).id}));
 // A single optional review of a materially narrower angle; no regeneration and no second attempt for bad pixels.
 const candidate=env.PASARELA_EDITORIAL_RECOVERY_ENABLED==='yes'?recoveryDraft(draft,diagnostic,new Date()):null;
 if(candidate){stage='RECOVERY_REVIEW';if(production&&!await budget.beginPaid(pool,day)){await set('AI_EDITORIAL_RECOVERY_BUDGET_BLOCKED');return null;}const recovered=await requestDigitalReview({draft:candidate,originalDraft:draft,apiKey:env.ANTHROPIC_API_KEY,fetcher,imageBytes:reviewBytes,allowSuggestion:false});
 if(!recovered.ok){if(production)await budget.releaseRejectedPaid(pool,day,recovered.status);await set('AI_EDITORIAL_RECOVERY_HTTP_'+recovered.status);return null;}
 const recoveredResult=await recovered.json();diagnostic=assess(recoveredResult,candidate);finalDraft=candidate;
 await pool.query('UPDATE pasarela_ai_editorial_attempts_v1 SET recovery_diagnostic=$2::jsonb,recovery_usage=$3::jsonb WHERE day=$1',[day,JSON.stringify({review:diagnostic,draft:candidate}),JSON.stringify(usageOf(recoveredResult))]);
 if(production&&!await budget.finishPaid(pool,day,'claude-sonnet-4-6',usageOf(recoveredResult))){await set('AI_EDITORIAL_USAGE_UNKNOWN_OR_OVER_RESERVE');return null;}
 }
 const evidence=approvedEvidence(diagnostic,bytes,artDirection(finalDraft).id,MODEL);
 if(!evidence){await set('AI_EDITORIAL_REJECTED');return null;}
 stage='COMPOSITION';
 const photo={image,credit:CREDIT};const feed=compose(photo,finalDraft.headline,1080,1350),story=compose(photo,finalDraft.headline,1080,1920);
 await set('AI_EDITORIAL_APPROVED');
 return {feed,story,credit:CREDIT,rights:'AI_EDITORIAL_V1',visualEvidence:evidence,recoveredDraft:finalDraft===draft?null:finalDraft};
 }catch(e){const kind=e?.name==='TimeoutError'||e?.name==='AbortError'?'TIMEOUT':e?.name==='TypeError'?'TYPE_ERROR':'ERROR';await set('AI_EDITORIAL_'+stage+'_'+kind+'_UNCERTAIN');return null;}
}
async function requestVisionReview({draft,apiKey,fetcher=fetch,imageBytes,mediaType}){
 const direction=artDirection(draft);
 return fetcher('https://api.anthropic.com/v1/messages',{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{'x-api-key':apiKey,'anthropic-version':'2023-06-01','Content-Type':'application/json'},body:JSON.stringify({model:'claude-sonnet-4-6',max_tokens:600,system:'You are a strict fashion magazine art director. Intended style: '+direction.id+'. '+direction.review+' All styles have equal quality standards: match 25, editorial quality 25, composition 15, styling 15, lighting 10, realism 10. Judge the actual image against the headline and subject. Reject generic stock aesthetics, wrong colors or garments, malformed objects or anatomy, unintended text and misleading depictions. Do not penalize the absence of elements not required by the chosen style. Scores must be conservative; reject when uncertain. Use the tool only.',tools:[{name:'review_image',description:'Strict visual evaluation',input_schema:{type:'object',properties:{...Object.fromEntries(Object.entries(MAX).map(([k,maximum])=>[k,{type:'integer',minimum:0,maximum}])),matchesTheme:{type:'boolean'},editorialQuality:{type:'boolean'},noCriticalDefects:{type:'boolean'}},required:[...Object.keys(MAX),'matchesTheme','editorialQuality','noCriticalDefects'],additionalProperties:false}}],tool_choice:{type:'tool',name:'review_image',disable_parallel_tool_use:true},messages:[{role:'user',content:[{type:'image',source:{type:'base64',media_type:mediaType,data:imageBytes.toString('base64')}},{type:'text',text:JSON.stringify({headline:draft.headline,subject:draft.imageQuery,artStyle:direction.id})}]}]})});
}
module.exports={artBrief,requestEditorialImage,evaluate,renderAIEditorial,MODEL,checkModelAccess,requestVisionReview,imageAttemptKey,imageAttemptAvailable,reviewDiagnostic};
