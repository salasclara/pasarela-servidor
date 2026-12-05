'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {validate,generate}=require('../src/services/PasarelaDynamicEditorialV2');
const {assess,approvedEvidence,POLICY_VERSION}=require('../src/services/PasarelaEditorialQualityV2');
const {runSlot}=require('../src/services/PasarelaViralScheduleV1');
const {planNext}=require('../src/services/PasarelaViralPublishPlanV1');
const {publishOne}=require('../src/services/PasarelaViralReleaseV1');
const {spawnSync}=require('node:child_process');

const input={headline:'Vestido formal: cómo elegir el largo y la silueta',
 context:'La caída de la prenda se aprecia cuando caminas.',question:'¿Qué prefieres?',
 imageQuery:'Three isolated gowns',artStyle:'FLAT_LAY_EDITORIAL'};
const review=(flags)=>({content:[{type:'tool_use',name:'review_digital_editorial',input:{
 match:26,appeal:22,composition:13,lighting:9,realism:9,technical:9,
 matchesTheme:true,styleFit:true,noCriticalDefects:true,notMisleading:true,...flags
}}]});

test('editorial decisions default to people for wardrobe, beauty and family',()=>{
 for(const [headline,theme,style] of [
  [input.headline,'Formal wear','EVERYDAY_GENERATIONS'],
  ['Un delineado ciruela en movimiento','Maquillaje','BEAUTY_EDITORIAL'],
  ['Abrigos ligeros para un paseo familiar','Moda familiar','FAMILY_LIFESTYLE']
 ]){
  const draft=validate({...input,headline},{theme});
  assert.equal(draft.artStyle,style);
  assert.equal(draft.requestedArtStyle,'FLAT_LAY_EDITORIAL');
  const requirement=style==='FAMILY_LIFESTYLE'?'FAMILY_INTERACTION':'PEOPLE_IN_USE';
  assert.equal(draft.editorialVisualRequirement,requirement);
  const rejected=assess(review({strategyFit:true,[requirement]:false}),draft);
  assert.equal(rejected.score,88);
  assert.equal(rejected.reason,'EDITORIAL_STRATEGY_MISMATCH');
  assert.equal(approvedEvidence(rejected,Buffer.from('image'),style,'model'),null);
  assert.equal(approvedEvidence(assess(review({strategyFit:true,[requirement]:true}),draft),
   Buffer.from('image'),style,'model').editorialPolicyVersion,POLICY_VERSION);
 }
});

test('practical repair requires hands and a technical comparison must show its subject',()=>{
 for(const [headline,context,requirement] of [
  ['Maquillaje roto: cómo recuperarlo sin tirarlo','Repara el compacto con ayuda de una espátula.','HANDS_AT_WORK'],
  ['Dos fórmulas de maquillaje frente a frente','Compara las fórmulas en una superficie neutra.','TECHNICAL_SUBJECT']
 ]){
  const draft=validate({...input,headline,context},{theme:'Maquillaje'});
  assert.equal(draft.artStyle,'FLAT_LAY_EDITORIAL');
  assert.equal(draft.editorialVisualRequirement,requirement);
  assert.equal(assess(review({strategyFit:true}),draft).approved,false);
  assert.equal(assess(review({strategyFit:true,[requirement]:true}),draft).approved,true);
  assert.equal(assess(review({strategyFit:false,[requirement]:true}),draft).approved,false);
 }
});

test('plan, schedule and direct release require current strategy evidence',async()=>{
 const pageId='160291140702239',now=new Date('2026-12-05T18:01:00Z');
 const checked=[];
 const pool={query:async(sql)=>{
  if(sql.includes('photo_verified=true AND')){
   assert.ok(sql.includes(POLICY_VERSION));
   assert.match(sql,/editorialPolicyPassed'='true'/);
   checked.push(sql);
  }
  return {rows:[]};
 }};
 assert.equal((await planNext(pool,{pageId,now})).status,'NO_FRESH_PREVIEW');
 assert.equal((await runSlot({pool,pageId,now,token:'unused',enabled:true,legacyDisabled:true,
  publish:()=>assert.fail('legacy photo must not be sent')})).status,'NO_QUALIFIED_VIRAL_PHOTO');
 let requests=0;
 const direct=await publishOne({pool,pageId,key:'a'.repeat(64),format:'feed_photo',token:'unused',enabled:true,
  fetcher:async(url,options)=>{
   requests++;
   assert.match(url,/me\?fields=id$/);
   assert.equal(options.method,undefined);
   return {ok:true,json:async()=>({id:pageId})};
  }});
 assert.equal(direct.status,'NOT_RESERVED');
 assert.equal(requests,1);
 assert.equal(checked.length,3);
});

test('isolated acceptance rejects a live or remote configuration before work starts',()=>{
 const base={...process.env,RAILWAY_ENVIRONMENT_NAME:'',PASARELA_PRODUCTION_ENABLED:'yes',
  PASARELA_VIRAL_PUBLISH_ENABLED:'no',PASARELA_AI_EDITORIAL_PUBLISH_ENABLED:'no',
  PASARELA_LEGACY_DISABLED_CONFIRMED:'no',FACEBOOK_PAGE_TOKEN:''};
 for(const env of [
  {...base,TIKTOK_MCP_DATABASE_URL:'postgresql://remote/pasarela_acceptance_test'},
  {...base,TIKTOK_MCP_DATABASE_URL:'postgresql://localhost/pasarela_acceptance_test',PASARELA_VIRAL_PUBLISH_ENABLED:'yes'}
 ]){
  const child=spawnSync(process.execPath,['scripts/pasarela-viral-first-v1.js','--isolated-acceptance'],{env,encoding:'utf8'});
  assert.equal(child.status,1);
  assert.doesNotMatch(child.stdout,/liveEnabled|MEASURED_RADAR/);
 }
});
test('length correction immediately uses one existing reservation and leaves the next window available',async()=>{
 const vars={
  PASARELA_DYNAMIC_EDITORIAL_ENABLED:'yes',PASARELA_PRODUCTION_ENABLED:'yes',
  PASARELA_API_MONTHLY_BUDGET_CENTS:'2000',PASARELA_API_BUDGET_MONTH:'2026-12',
  PASARELA_API_MONTH_OPENING_CENTS:'0',PASARELA_PACKAGE_RESERVE_CENTS:'30',
  PASARELA_PRODUCTION_MAX_PACKAGES:'155'
 };
 const previous=Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]]));
 Object.assign(process.env,vars);
 const packages=new Set(),attempts=new Set(),calls=[],validations=new Map();
 const query=async(sql,args=[])=>{
  if(sql.startsWith('SELECT theme,caption')){
   assert.match(sql,/status<>'PREVIEW'/);
   assert.ok(sql.includes(POLICY_VERSION));
   return {rows:[]};
  }
  if(sql.startsWith('SELECT ceil(coalesce'))return {rows:[{total:0,daily:packages.size,same:packages.has(args[2])?1:0,packages:packages.size,exceptions:0}]};
  if(sql.startsWith('INSERT INTO pasarela_production_budget_v1'))packages.add(args[0]);
  if(sql.startsWith('SELECT b.id'))return {rowCount:['EDITORIAL_HEADLINE_WORD_COUNT','EDITORIAL_PREFLIGHT_REQUIRED'].includes(validations.get(args[0]))?1:0};
  if(sql.startsWith('INSERT INTO pasarela_dynamic_attempts_v2')){
   if(attempts.has(args[0]))return {rowCount:0};
   attempts.add(args[0]);
  }
  if(sql.includes('SET validation_status='))validations.set(args[0],args[1]);
  if(sql.includes('SET cost_unknown=true'))calls.push(args[0]);
  return {rowCount:1,rows:[{within_reserve:true}]};
 };
 const pool={query,connect:async()=>({query,release(){}})};
 const seed=(now)=>({theme:'Formal wear',evidence:'MEASURED_SOCIAL_VIDEO',viralEvidence:{
  provider:'YouTube Data API',id:'abcdefghijk',source:'https://www.youtube.com/watch?v=abcdefghijk',
  title:'Formal wear',publishedAt:new Date(now.getTime()-3600000).toISOString(),
  observedAt:now.toISOString(),views:180000,viewsGrowth:1000,engagementGrowth:20
 }});
 const replies=['Un titular demasiado largo para elegir hoy tu vestido formal',input.headline,input.headline,input.headline];
 const fetcher=async(url,options)=>{
  assert.equal(url,'https://api.anthropic.com/v1/messages');
  if(calls.length===2)assert.match(JSON.parse(options.body).system,/único intento de corrección/);
  return {ok:true,json:async()=>({usage:{input_tokens:1000,output_tokens:250},
   content:[{type:'tool_use',name:'submit_editorial',input:{...input,headline:replies.shift(),skip:false,candidateIndex:0,naturalSpanish:true,coherentScene:true,supportedAngle:true}}]})};
 };
 const prepare=(now)=>generate({pool,now,verifiedSeeds:[seed(now)],apiKey:'test',fetcher});
 try{
  const first=await prepare(new Date('2026-12-05T16:40:00Z'));
  assert.equal(first.status,'DYNAMIC_READY');
  assert.equal(first.drafts[0].headline,input.headline);
  assert.deepEqual(calls,['PROD:2026-12-05:12','PROD:2026-12-05:12']);
  assert.equal(packages.size,1);
  assert.ok(attempts.has('PROD:2026-12-05:12:editorial-recovery-v1'));
  assert.equal((await prepare(new Date('2026-12-05T19:40:00Z'))).status,'DYNAMIC_READY');
  assert.equal(calls.at(-1),'PROD:2026-12-05:15');
  assert.equal(packages.size,2);
 }finally{
  for(const [key,value] of Object.entries(previous)){
   if(value===undefined)delete process.env[key];
   else process.env[key]=value;
  }
 }
});
test('editorial text rejects an English verb, unsupported beauty promises and lost family angles before rendering',()=>{
 assert.throws(()=>validate({...input,headline:'Maquillaje roto: cómo rescue tu sombra favorita'},{theme:'Maquillaje roto'}),/EDITORIAL_HEADLINE_LANGUAGE/);
 assert.throws(()=>validate({...input,headline:'El primer paso fija el maquillaje bajo el calor'},{theme:'SWEAT ON TOP OF MY MAKEUP'}),/EDITORIAL_UNSUPPORTED_BEAUTY_CLAIM/);
 assert.throws(()=>validate({...input,headline:'Texturas distintas, rutinas distintas: elige lo tuyo',context:'Compara dos fórmulas en una superficie.'},
  {theme:'Los productos de belleza de mi hermana'}),/EDITORIAL_FAMILY_ANGLE/);
 const family=validate({...input,headline:'Dos hermanas eligen colores para salir juntas',context:'Las hermanas se arreglan juntas antes de salir.'},
  {theme:'Los productos de belleza de mi hermana'});
 assert.equal(family.requestedArtStyle,'FLAT_LAY_EDITORIAL');
 assert.equal(family.artStyle,'FAMILY_LIFESTYLE');
 assert.equal(family.editorialVisualRequirement,'FAMILY_INTERACTION');
 assert.equal(assess(review({strategyFit:true,FAMILY_INTERACTION:false}),family).approved,false);
 assert.equal(assess(review({strategyFit:true,FAMILY_INTERACTION:true}),family).approved,true);
});
