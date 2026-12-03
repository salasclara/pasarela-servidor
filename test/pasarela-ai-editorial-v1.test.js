'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {artBrief,evaluate,renderAIEditorial}=require('../src/services/PasarelaAIEditorialV1');
const {runSlot}=require('../src/services/PasarelaViralScheduleV1');
const {publishOne}=require('../src/services/PasarelaViralReleaseV1');
const {planNext}=require('../src/services/PasarelaViralPublishPlanV1');
const approved={match:24,editorial:24,composition:14,styling:14,lighting:9,realism:9,matchesTheme:true,editorialQuality:true,noCriticalDefects:true};
test('quality requires strict match, editorial appearance and score',()=>{assert.equal(evaluate(approved).score,94);assert.equal(evaluate({...approved,matchesTheme:false}),null);assert.equal(evaluate({...approved,editorial:20}),null);assert.equal(evaluate({...approved,match:26}),null);assert.equal(evaluate({...approved,realism:0}),null);assert.equal(evaluate({...approved,realism:7}),null);assert.equal(evaluate({...approved,noCriticalDefects:false}),null);});
test('brief preserves subject and forbids real event impersonation',()=>{assert.match(artBrief({headline:'Verde esmeralda',caption:'Vestuario',imageQuery:'emerald green'}),/Verde esmeralda/);});
test('paid provider is disabled by default',async()=>{assert.equal(await renderAIEditorial({}, {env:{OPENAI_API_KEY:'test'},fetcher:()=>{throw Error('unexpected fetch');}}),null);});
test('all publication gates require approved AI evidence, not just old photo_verified flag',async()=>{const queries=[];const pool={query:async sql=>{queries.push(sql);return {rows:[],rowCount:0};}};await runSlot({pool,now:new Date('2026-12-02T21:00:00Z'),enabled:true,legacyDisabled:true,pageId:'160291140702239',token:'test'});await planNext(pool,{pageId:'160291140702239'});await publishOne({pool,key:'a'.repeat(64),format:'feed_photo',token:'test',pageId:'160291140702239',enabled:true,fetcher:async()=>({ok:true,json:async()=>({id:'160291140702239'})})});const gates=queries.filter(x=>x.includes('photo_verified=true'));assert.equal(gates.length,3);for(const q of gates){assert.match(q,/visual_evidence->>'kind'='AI_EDITORIAL_V1'/);assert.match(q,/visual_evidence->>'score'\)::integer>=85/);}});

test('private pilot generates and reviews one image, reuses it for both formats, never repeats paid request',async()=>{
 const {createCanvas}=require('@napi-rs/canvas');
 const c=createCanvas(1024,1536),ctx=c.getContext('2d');ctx.fillStyle='#26755b';ctx.fillRect(0,0,1024,1536);
 const image=c.toBuffer('image/jpeg',95).toString('base64');
 const keys=new Set(),calls=[];
 const pool={query:async(sql,args)=>{if(sql.startsWith('INSERT')){if(keys.has(args[0]))return {rowCount:0};keys.add(args[0]);return {rowCount:1};}return {rowCount:1};}};
 const env={PASARELA_AI_EDITORIAL_ENABLED:'yes',OPENAI_API_KEY:'test',ANTHROPIC_API_KEY:'test'};
 const draft={headline:'Verde esmeralda en el vestuario',caption:'Consejo de moda',imageQuery:'emerald green formal fashion',format:'ORIGINAL_LIFESTYLE_DISCUSSION',viralEvidence:{provider:'YouTube Data API'}};
 const fetcher=async(url,opts)=>{calls.push(url);const body=JSON.parse(opts.body);if(url.includes('api.openai.com')){assert.equal(body.n,1);assert.equal(body.output_format,'jpeg');return {ok:true,json:async()=>({data:[{b64_json:image}]})};}assert.equal(body.messages[0].content[0].type,'image');return {ok:true,json:async()=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'review_digital_editorial',input:{match:28,appeal:24,composition:14,lighting:9,realism:9,technical:10,matchesTheme:true,styleFit:true,noCriticalDefects:true,notMisleading:true,explanation:'fixture',suggestion:{usable:false,headline:'',context:'',question:''}}}]})};};
 const options={pool,env,fetcher,now:new Date('2026-12-02T21:00:00Z')};
 const result=await renderAIEditorial(draft,options);
 assert.equal(result.rights,'AI_EDITORIAL_V1');assert.equal(result.visualEvidence.score,94);assert.equal(result.feed.readUInt32BE(20),1350);assert.equal(result.story.readUInt32BE(20),1920);assert.match(result.credit,/IA/);
 assert.equal(await renderAIEditorial(draft,{...options,now:new Date('2026-12-03T21:00:00Z')}),null);assert.equal(calls.length,2);assert.deepEqual([...keys],['PILOT-1']);
});

test('model diagnostic only requests metadata; no paid image request',async()=>{
 const {checkModelAccess,MODEL}=require('../src/services/PasarelaAIEditorialV1');
 assert.equal(await checkModelAccess({apiKey:'',fetcher:()=>{throw Error('unexpected');}}),'MODEL_KEY_MISSING');
 assert.equal(await checkModelAccess({apiKey:'test',fetcher:async(url,opt)=>{assert.equal(opt.method,'GET');assert.equal(url,'https://api.openai.com/v1/models/'+MODEL);return {ok:true,json:async()=>({id:MODEL})};}}),'MODEL_METADATA_OK');
 assert.equal(await checkModelAccess({apiKey:'test',fetcher:async()=>({ok:false,status:403})}),'MODEL_ACCESS_HTTP_403');
});

test('live budget is one total reservation, never replenished by the calendar',async()=>{
 const {imageAttemptKey,imageAttemptAvailable}=require('../src/services/PasarelaAIEditorialV1');
 const env={PASARELA_AI_EDITORIAL_ENABLED:'yes',PASARELA_AI_EDITORIAL_PUBLISH_ENABLED:'yes',OPENAI_API_KEY:'test',ANTHROPIC_API_KEY:'test'};
 assert.equal(imageAttemptKey(env),'LIVE-PILOT-2');
 assert.equal(imageAttemptKey({...env,PASARELA_AI_EDITORIAL_PUBLISH_ENABLED:'no'}),'PILOT-1');
 let used=false,calls=0;
 const pool={query:async(sql,args)=>{if(sql.startsWith('SELECT status'))return {rows:[{status:'AI_EDITORIAL_REJECTED'}]};if(sql.startsWith('SELECT day'))return {rowCount:used?1:0};if(sql.startsWith('INSERT')){assert.equal(args[0],'LIVE-PILOT-2');if(used)return {rowCount:0};used=true;}return {rowCount:1};}};
 assert.equal(await imageAttemptAvailable(pool,env),true);
 const draft={headline:'Moda de invierno',caption:'Texto',imageQuery:'winter clothing',format:'ORIGINAL_LIFESTYLE_DISCUSSION',viralEvidence:{provider:'YouTube Data API'}};
 const fetcher=async()=>{calls++;return {ok:false,status:429,json:async()=>({error:{code:'rate_limit'}})};};
 assert.equal(await renderAIEditorial(draft,{pool,env,fetcher,now:new Date('2026-12-02T23:00:00Z')}),null);
 assert.equal(await imageAttemptAvailable(pool,env),false);
 assert.equal(await renderAIEditorial(draft,{pool,env,fetcher,now:new Date('2026-12-03T23:00:00Z')}),null);
 assert.equal(calls,1);
});

test('visual rejection is explainable without weakening the approval gate',()=>{
 const {reviewDiagnostic}=require('../src/services/PasarelaAIEditorialV1');
 const result=raw=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'review_image',input:raw}]});
 assert.equal(reviewDiagnostic(result(approved)).reason,'APPROVED');
 const d=reviewDiagnostic(result({...approved,match:18,matchesTheme:false}));
 assert.match(d.reason,/THEME_MISMATCH/);assert.match(d.reason,/MATCH_BELOW_22/);
 assert.equal(evaluate({...approved,match:18,matchesTheme:false}),null);
 assert.equal(reviewDiagnostic({stop_reason:'max_tokens'}).reason,'REVIEW_TRUNCATED');
 assert.equal(reviewDiagnostic({content:[]}).reason,'REVIEW_MISSING_STRUCTURED_OUTPUT');
});

test('each art direction uses matching generation and review instructions without relaxing thresholds',async()=>{
 const {STYLE_IDS}=require('../src/services/PasarelaArtDirectionV1');
 const {requestVisionReview}=require('../src/services/PasarelaAIEditorialV1');
 assert.equal(STYLE_IDS.length,7);
 assert.ok(STYLE_IDS.includes('FAMILY_LIFESTYLE'));
 assert.ok(STYLE_IDS.includes('EVERYDAY_GENERATIONS'));
 for(const artStyle of STYLE_IDS){
  const draft={headline:'Moda',caption:'Combinación',imageQuery:'navy outfit',artStyle};
  assert.ok(artBrief(draft).includes(artStyle));
  await requestVisionReview({draft,apiKey:'test',imageBytes:Buffer.from('sample'),mediaType:'image/jpeg',fetcher:async(url,opts)=>{
   const body=JSON.parse(opts.body);
   assert.ok(body.system.includes(artStyle));
   assert.equal(JSON.parse(body.messages[0].content[1].text).artStyle,artStyle);
   if(artStyle==='FLAT_LAY_EDITORIAL')assert.match(body.system,/absence of a model is not a defect/);
   return {ok:true};
  }});
 }
 assert.equal(evaluate({...approved,editorial:21}),null);
 assert.equal(evaluate({...approved,noCriticalDefects:false}),null);
});

test('second live attempt cannot run unless first was explicitly rejected',async()=>{
 const {imageAttemptAvailable}=require('../src/services/PasarelaAIEditorialV1');
 const env={PASARELA_AI_EDITORIAL_ENABLED:'yes',PASARELA_AI_EDITORIAL_PUBLISH_ENABLED:'yes',OPENAI_API_KEY:'test',ANTHROPIC_API_KEY:'test'};
 for(const status of ['REQUEST_STARTED','AI_EDITORIAL_APPROVED','AI_EDITORIAL_IMAGE_REQUEST_TIMEOUT_UNCERTAIN',undefined]){
 const pool={query:async(sql)=>{if(sql.startsWith('SELECT status'))return {rows:status?[{status}]:[]};if(sql.startsWith('CREATE'))return {};throw Error('unexpected reservation');}};
 assert.equal(await imageAttemptAvailable(pool,env),false);
 assert.equal(await renderAIEditorial({format:'ORIGINAL_LIFESTYLE_DISCUSSION',viralEvidence:{provider:'YouTube Data API'}},{pool,env,fetcher:async()=>{throw Error('unexpected paid request');}}),null);
 }
});
