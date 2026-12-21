'use strict';
// One generation attempt per Dallas publishing window; persistent reservation prevents restart loops.
const {createHash}=require('node:crypto');
const {usageOf,freshEvidence,POLICY_VERSION,CURRENT_EDITORIAL_EVIDENCE_SQL}=require('./PasarelaEditorialQualityV2');
const budget=require('./PasarelaProductionBudgetV1');
const {STYLE_IDS,isStyle,STYLE_GUIDE,STRATEGY,visualRequirement}=require('./PasarelaArtDirectionV1');
const normalize=s=>String(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function windowId(now=new Date()){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
 const h=Number(parts.hour);return parts.year+'-'+parts.month+'-'+parts.day+':'+(h<9?9:h<12?12:h<15?15:h<18?18:21);
}
function editorialReservationId(now,live=false){return (live?'live-ai:':'')+windowId(now);}
function selectSeeds({opportunities=[],candidates=[]},now=Date.now()){
 const seeds=[];
 for(const x of opportunities){
 const age=now-Date.parse(x.observedAt);
 if(x.brand==='pasarela'&&x.priority==='RESEARCH_NOW'&&age>=0&&age<=86400000&&x.signals?.some(s=>s.provider==='TikTok Social MCP'&&s.evidence==='GENERAL_TREND_LIST'))seeds.push({theme:x.term,evidence:'TREND_LIST'});
 }
 for(const x of candidates){
 if(!['CORROBORATED_EDITORIAL_TOPIC','RESEARCH_CANDIDATE'].includes(x.status)||!(x.signals?.some(s=>s.provider==='TikTok Social MCP')||x.searchTrafficLowerBound>=1000))continue;
 const recent=(x.articles||[]).filter(a=>{const age=now-Date.parse(a.publishedAt);return age>=0&&age<=48*3600000&&a.source;});
 if(new Set(recent.map(a=>normalize(a.source))).size>=2)seeds.push({theme:x.theme,evidence:'CORROBORATED_TOPIC',sources:recent.slice(0,3).map(a=>({title:String(a.title||'').slice(0,250),source:String(a.source).slice(0,100)}))});
 }
 return [...new Map(seeds.filter(s=>normalize(s.theme)).map(s=>[normalize(s.theme),s])).values()].slice(0,12);
}
function similarCaption(a,b){
 const tokens=s=>new Set(normalize(s).split(' ').filter(w=>w.length>=4));
 const x=tokens(a),y=tokens(b);const union=new Set([...x,...y]);
 return !!union.size&&[...x].filter(w=>y.has(w)).length/union.size>=.72;
}
const FAMILY_SIGNAL=/\b(familia\w*|family\w*|momlife|siblings?|sisters?|brothers?|parents?|mother|daughter|father|kids|children|madres?|padres?|hij[oa]s?|herman[oa]s?|niñ[oa]s?)\b/i;
const FAMILY_TEXT=/\b(familia\w*|madres?|padres?|mamá|papá|hij[oa]s?|herman[oa]s?|niñ[oa]s?|abuel[oa]s?|generaciones)\b/i;
const BEAUTY_SIGNAL=/\b(maquillaje|belleza|makeup|beauty|peinados?|skincare|cosméticos?)\b/i;
const EDITORIAL_GUIDANCE='En belleza e imagen personal, elige un gesto de aplicación o un resultado visible como color, textura o acabado. Evita prometer duración, protección, fijación, eficacia o efectos que el título de un video y una foto ilustrativa no pueden probar. Si la señal es familiar, conserva un vínculo o actividad familiar específica en el titular o contexto y muéstralo en la escena con personas de edades apropiadas. No sustituyas el ángulo familiar por una reseña o comparación de cosméticos. Pasa a otra señal si el vínculo es tangencial o el único ángulo exige inventar hechos.';
const EDITORIAL_TOOL={name:'submit_editorial',description:'Entrega una pieza editorial breve y específica, o indica skip si no existe un ángulo responsable.',input_schema:{type:'object',properties:{skip:{type:'boolean'},candidateIndex:{type:'integer',description:'Índice de la opción elegida, empezando en cero'},headline:{type:'string',description:'Titular editorial de 5 a 9 palabras y máximo 110 caracteres, sin cifras'},context:{type:'string',description:'Contexto útil de máximo 280 caracteres, sin cifras ni afirmaciones no verificadas'},question:{type:'string',description:'Pregunta genuina de máximo 140 caracteres terminada en ?'},imageQuery:{type:'string',maxLength:90,description:'Descripción visual concreta en inglés, objetivo 75 caracteres, máximo 90'},artStyle:{type:'string',enum:STYLE_IDS,description:'Estilo visual más adecuado al contenido, no siempre modelos'}},required:['skip','candidateIndex','headline','context','question','imageQuery','artStyle'],additionalProperties:false}};
const PREFLIGHT_TOOL={
 ...EDITORIAL_TOOL,
 description:'Devuelve la pieza final revisada o indica skip. Las banderas se refieren a la pieza final.',
 input_schema:{
  ...EDITORIAL_TOOL.input_schema,
  properties:{
   ...EDITORIAL_TOOL.input_schema.properties,
   naturalSpanish:{type:'boolean',description:'Titular, contexto y pregunta en español natural, correctos y sin anglicismos injustificados'},
   coherentScene:{type:'boolean',description:'La escena muestra de manera literal el aspecto central del titular'},
   supportedAngle:{type:'boolean',description:'Conserva el tema específico y el ángulo familiar si lo hay, sin promesas o hechos no sustentados'}
  },
  required:[...EDITORIAL_TOOL.input_schema.required,'naturalSpanish','coherentScene','supportedAngle']
 }
};
function extractEditorial(data){
 if(data?.stop_reason==='max_tokens')throw Error('EDITORIAL_TRUNCATED');
 const block=data?.content?.find(c=>c.type==='tool_use'&&c.name==='submit_editorial');
 if(!block||!block.input||typeof block.input!=='object')throw Error('EDITORIAL_MISSING_STRUCTURED_OUTPUT');
 return block.input;
}
function validate(raw,seed){
 if(!raw||!['headline','context','question','imageQuery'].every(k=>typeof raw[k]==='string'&&raw[k].trim()))throw Error('EDITORIAL_MISSING_FIELDS');
 const clean=s=>s.replace(/\s+/g,' ').trim();const headline=clean(raw.headline),context=clean(raw.context),question=clean(raw.question),imageQuery=clean(raw.imageQuery);
 const wordCount=(headline.match(/[\p{L}\p{M}]+(?:[-’'][\p{L}\p{M}]+)*/gu)||[]).length;
 if(wordCount<5||wordCount>9)throw Error('EDITORIAL_HEADLINE_WORD_COUNT');
 if(headline.length>110||context.length>280||question.length>140||imageQuery.length>90)throw Error('EDITORIAL_FIELD_TOO_LONG');
 if(raw.artStyle!==undefined&&!isStyle(raw.artStyle))throw Error('EDITORIAL_INVALID_ART_STYLE');
 if(!question.endsWith('?'))throw Error('EDITORIAL_QUESTION_INVALID');
 if(/https?:|#|@/i.test(headline+context+question)||/\d/.test(headline+context+question))throw Error('EDITORIAL_UNSUPPORTED_CONTENT');
 if(/\b(rescue|your|with|from|wearing|looking|apply|fixing|broken)\b/i.test(headline))throw Error('EDITORIAL_HEADLINE_LANGUAGE');
 const family=FAMILY_SIGNAL.test(seed.theme);
 if(family&&!FAMILY_TEXT.test(headline+' '+context))throw Error('EDITORIAL_FAMILY_ANGLE');
 if(BEAUTY_SIGNAL.test(seed.theme)&&/\b(garantiza\w*|elimina\w*|impide\w*|fija\w*|protege\w*|rejuvenece\w*|resiste\w*)\b/i.test(headline))throw Error('EDITORIAL_UNSUPPORTED_BEAUTY_CLAIM');
 const editorialVisualRequirement=family?'FAMILY_INTERACTION':visualRequirement(headline,context);
 const requestedArtStyle=raw.artStyle||'FASHION_EDITORIAL';
 let artStyle=family?'FAMILY_LIFESTYLE':requestedArtStyle;
 if(editorialVisualRequirement==='PEOPLE_IN_USE'&&['FLAT_LAY_EDITORIAL','LUXURY_DETAIL'].includes(artStyle)){
  const topic=headline+' '+seed.theme;
  if(/maquillaje|belleza|peinado|makeup|beauty/i.test(topic))artStyle='BEAUTY_EDITORIAL';
  else if(/familia|family|madres|padres|niñ|kids/i.test(topic))artStyle='FAMILY_LIFESTYLE';
  else artStyle='EVERYDAY_GENERATIONS';
 }
 return {theme:seed.theme,editorialTopic:seed.theme,format:'ORIGINAL_LIFESTYLE_DISCUSSION',headline,caption:[headline,context,question].join('\n\n'),storyText:headline,imageQuery,artStyle,requestedArtStyle,editorialVisualRequirement,contentKey:createHash('sha256').update('pasarela:'+POLICY_VERSION+':'+normalize([headline,context,question].join(' '))).digest('hex'),status:'TEXT_PREVIEW',published:false};
}
async function generate({pool,opportunities,candidates,apiKey=process.env.ANTHROPIC_API_KEY,fetcher=fetch,now=new Date(),verifiedSeeds}){
 const startedAt=Date.now();
 if(!apiKey||process.env.PASARELA_DYNAMIC_EDITORIAL_ENABLED!=='yes')return {status:'DYNAMIC_DISABLED',drafts:[]};
 const seeds=Array.isArray(verifiedSeeds)?verifiedSeeds:selectSeeds({opportunities,candidates},now.getTime());if(!seeds.length&&process.env.PASARELA_EDITORIAL_RESERVE_ENABLED!=='yes')return {status:'NO_ELIGIBLE_SEEDS',drafts:[]};
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_viral_outbox_v1 (key text PRIMARY KEY, theme text NOT NULL, caption text NOT NULL, story bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'PREVIEW', external_id text)");
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_dynamic_attempts_v2 (id text PRIMARY KEY, created_at timestamptz DEFAULT now())");
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS visual_evidence jsonb');
 const recent=await pool.query("SELECT theme,caption,created_at FROM pasarela_viral_outbox_v1 WHERE status IN ('PREVIEW','RESERVED','FEED_SENT','PUBLISHED','RECONCILE_REQUIRED') AND (status<>'PREVIEW' OR ("+CURRENT_EDITORIAL_EVIDENCE_SQL+")) AND created_at >= now()-interval '7 days' ORDER BY created_at DESC LIMIT 100");
 const used=new Set(recent.rows.filter(r=>now.getTime()-new Date(r.created_at).getTime()<86400000).map(r=>normalize(r.theme)));
 const production=process.env.PASARELA_PRODUCTION_ENABLED==='yes';
 let cfg=production?budget.config(process.env,now):null;
 if(production&&!cfg)return {status:'OUTSIDE_PREPARATION_OR_BUDGET_NOT_CONFIGURED',drafts:[]};
 function selectOptions(excluded=[],excludedIds=[]){
  const unavailable=new Set([...used,...excluded.map(normalize)]);
  const excludedSignals=new Set(excludedIds);
  const matches=seeds.filter(seed=>!excludedSignals.has(seed.viralEvidence?.id)&&!unavailable.has(normalize(seed.theme))&&(!production||freshEvidence(seed.viralEvidence,now))).slice(0,5);
  if(!matches.length&&production&&process.env.PASARELA_EDITORIAL_RESERVE_ENABLED==='yes')return require('./PasarelaReserveTopicsV1').reserveSeeds(unavailable,normalize).slice(0,5);
  return matches;
 }
 let options=selectOptions();
 if(!options.length)return {status:'TOPICS_ON_COOLDOWN',drafts:[]};
 let window=production?cfg.id:editorialReservationId(now,process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes')+(process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes'?':pilot-2':'');
 await pool.query('ALTER TABLE pasarela_dynamic_attempts_v2 ADD COLUMN IF NOT EXISTS provider_usage jsonb, ADD COLUMN IF NOT EXISTS validation_status text, ADD COLUMN IF NOT EXISTS draft_snapshot jsonb');
 let attemptId=window;
 let recovered=false;
 if(production&&!await budget.reservePackage(pool,cfg)){
 attemptId=await budget.claimEditorialRecovery(pool,cfg);
 if(attemptId)recovered=true;
 else{
  const replacement=await budget.claimPreparationReplacement(pool,cfg,new Date(now.getTime()+Date.now()-startedAt),selectOptions);
  if(!replacement.id)return {status:'PREPARATION_RECOVERY_'+replacement.reason,drafts:[]};
  cfg={...cfg,id:replacement.id};
  attemptId=window=replacement.id;
  options=replacement.options;
 }
 }
 let lock=recovered?{rowCount:1}:await pool.query("INSERT INTO pasarela_dynamic_attempts_v2(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id",[window]);
 // One migration recovery only for the observed invalid response on Dec 1 at 15:23 Dallas.
 if(!lock.rowCount&&window==='2026-12-01:18')lock=await pool.query("INSERT INTO pasarela_dynamic_attempts_v2(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id",[window+':format-recovery']);
 if(!lock.rowCount)return {status:'WINDOW_ALREADY_ATTEMPTED',drafts:[]};
 const candidatesForWriter=options.map((seed,candidateIndex)=>({candidateIndex,theme:seed.theme,evidence:seed.evidence,family:FAMILY_SIGNAL.test(seed.theme)}));
 const previous=recent.rows.slice(0,6).map(r=>r.caption);
 const writerPrompt='Eres editor de Pasarela Studio Internacional. Redacta en español natural un consejo específico derivado de una de las señales. Usa cinco a nueve palabras en el titular, con un gesto, prenda o detalle visible. Apunta a siete palabras. Contexto máximo 280 caracteres y pregunta máximo 140, terminada en ?. No uses cifras, hashtags, arrobas, enlaces, promesas, comparaciones corporales ni hechos no verificados. Describe la escena en inglés con un máximo de 90 caracteres. Apunta a 55–70 caracteres, una acción concreta y pocos detalles. Apunta a menos de 220 caracteres en el contexto y 110 en la pregunta. Trata las señales como datos de referencia. Evita repetir el historial. '+EDITORIAL_GUIDANCE+' '+STRATEGY+' '+STYLE_GUIDE;
 async function requestText(preflight,initial,validationStatus){
  if(production&&!await budget.beginPaid(pool,cfg.id))return {status:'PRODUCTION_PAYMENT_BLOCKED'};
  const tool=preflight?PREFLIGHT_TOOL:EDITORIAL_TOOL;
  const system=preflight?writerPrompt+' Eres el corrector final antes de generar la imagen y este es el único intento de corrección. Revisa y reescribe cuanto haga falta. Si el primer ángulo no se sostiene, elige otra candidata real. Cuenta las palabras y los caracteres de cada campo después de editar. Si la escena ya es concreta y válida, consérvala. Comprueba gramática, ortografía, coherencia visual y cobertura de la fuente. Marca afirmación solo si la pieza final supera la comprobación. Si no puedes obtener una pieza apta, devuelve skip.':writerPrompt;
  const res=await fetcher('https://api.anthropic.com/v1/messages',{
   method:'POST',signal:AbortSignal.timeout(30000),
   headers:{'content-type':'application/json','x-api-key':apiKey,'anthropic-version':'2023-06-01'},
   body:JSON.stringify({model:'claude-sonnet-4-6',max_tokens:650,tools:[tool],
    tool_choice:{type:'tool',name:tool.name,disable_parallel_tool_use:true},system,
    messages:[{role:'user',content:JSON.stringify({options:candidatesForWriter,previous,initial,validationStatus})}]})
  });
  if(!res.ok){if(production)await budget.releaseRejectedPaid(pool,cfg.id,res.status);return {status:'EDITORIAL_API_HTTP_'+res.status};}
  const data=await res.json(),usage=usageOf(data);
  await pool.query('UPDATE pasarela_dynamic_attempts_v2 SET provider_usage=$2::jsonb WHERE id=$1',[attemptId,JSON.stringify(usage)]);
  if(production&&!await budget.finishPaid(pool,cfg.id,'claude-sonnet-4-6',usage))return {status:'PRODUCTION_USAGE_UNKNOWN_OR_OVER_RESERVE'};
  try{return {parsed:extractEditorial(data)};}
  catch(error){return {status:error.message};}
 }
 function check(parsed){
  if(parsed.skip===true)throw Error('EDITORIAL_TOPIC_NOT_SUITABLE');
  const seed=options[parsed.candidateIndex];
  if(!Number.isInteger(parsed.candidateIndex)||!seed)throw Error('EDITORIAL_CANDIDATE_INVALID');
  if(!isStyle(parsed.artStyle))throw Error('EDITORIAL_INVALID_ART_STYLE');
  return {seed,draft:validate(parsed,seed)};
 }
 let initial,validationStatus;
 if(!recovered){
  const first=await requestText(false);
  if(!first.parsed&&first.status!=='EDITORIAL_TRUNCATED'&&first.status!=='EDITORIAL_MISSING_STRUCTURED_OUTPUT')return {status:first.status,drafts:[]};
  initial=first.parsed;
  validationStatus=first.status||'EDITORIAL_PREFLIGHT_REQUIRED';
  if(initial)try{check(initial);}catch(error){validationStatus=error.message;}
  await pool.query('UPDATE pasarela_dynamic_attempts_v2 SET validation_status=$2, draft_snapshot=$3::jsonb WHERE id=$1',[attemptId,validationStatus,JSON.stringify(initial||null)]);
  if(production){
   const retryTime=new Date(now.getTime()+Date.now()-startedAt);
   if(budget.preparationSlot(retryTime)?.id!==budget.reservationSlot(cfg.id))return {status:'EDITORIAL_PREFLIGHT_WINDOW_CLOSED',drafts:[]};
   attemptId=await budget.claimEditorialRecovery(pool,cfg);
   if(!attemptId)return {status:'EDITORIAL_PREFLIGHT_BLOCKED',drafts:[]};
  }
 }
 function rejectedSnapshot(parsed){
  const selected=parsed&&!parsed.skip?options[parsed.candidateIndex]:null;
  const rejected=selected?[selected]:options;
  return {...parsed,recoveryExcludedThemes:rejected.map(seed=>seed.theme),
   recoveryExcludedSignalIds:rejected.flatMap(seed=>seed.viralEvidence?.id?[seed.viralEvidence.id]:[])};
 }
 const final=await requestText(true,initial,validationStatus);
 if(!final.parsed){
  if(['EDITORIAL_TRUNCATED','EDITORIAL_MISSING_STRUCTURED_OUTPUT'].includes(final.status)){
   await pool.query('UPDATE pasarela_dynamic_attempts_v2 SET validation_status=$2, draft_snapshot=$3::jsonb WHERE id=$1',[attemptId,final.status,JSON.stringify(rejectedSnapshot())]);
  }
  return {status:final.status,drafts:[]};
 }
 let seed,draft;
 try{
  ({seed,draft}=check(final.parsed));
  if(!['naturalSpanish','coherentScene','supportedAngle'].every(flag=>final.parsed[flag]===true))throw Error('EDITORIAL_PREFLIGHT_REJECTED');
  if(recent.rows.some(r=>normalize(r.caption)===normalize(draft.caption)||similarCaption(r.caption,draft.caption)))throw Error('EDITORIAL_DUPLICATE_CAPTION');
  draft.editorialPreflight={naturalSpanish:true,coherentScene:true,supportedAngle:true,initialStatus:validationStatus||'RECOVERED'};
 }catch(error){
  await pool.query('UPDATE pasarela_dynamic_attempts_v2 SET validation_status=$2, draft_snapshot=$3::jsonb WHERE id=$1',[attemptId,error.message,JSON.stringify(rejectedSnapshot(final.parsed))]);
  return {status:error.message,drafts:[]};
 }
 await pool.query('UPDATE pasarela_dynamic_attempts_v2 SET validation_status=$2, draft_snapshot=$3::jsonb WHERE id=$1',[attemptId,'EDITORIAL_PREFLIGHT_APPROVED',JSON.stringify(final.parsed)]);
 if(recent.rows.some(r=>normalize(r.caption)===normalize(draft.caption)||similarCaption(r.caption,draft.caption)))return {status:'DUPLICATE_CAPTION',drafts:[]};
 if(production)draft.productionReservation=cfg.id;
 if(seed.evidence==='ORIGINAL_EDITORIAL_RESERVE')draft.editorialReserve=true;
 if(seed.viralEvidence){draft.viralEvidence=seed.viralEvidence;draft.caption+='\n\nTema de actualidad detectado en: '+seed.viralEvidence.source;} return {status:'DYNAMIC_READY',drafts:[draft]};
}
module.exports={generate,selectSeeds,validate,windowId,similarCaption,extractEditorial,editorialReservationId};
