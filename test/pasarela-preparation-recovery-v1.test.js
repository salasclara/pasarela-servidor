'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const budget=require('../src/services/PasarelaProductionBudgetV1');
const {generate}=require('../src/services/PasarelaDynamicEditorialV2');
const {runSlot}=require('../src/services/PasarelaViralScheduleV1');
const {stage}=require('../src/services/PasarelaViralOutboxV1');
const {prepareTrendPreview}=require('../src/services/PasarelaTrendPreviewV1');
const {renderAIEditorial}=require('../src/services/PasarelaAIEditorialV1');
const {POLICY_VERSION}=require('../src/services/PasarelaEditorialQualityV2');

const connectionString=process.env.PASARELA_RECOVERY_TEST_DATABASE_URL;
test('PostgreSQL local: recuperación definitiva, presupuesto y publicación idempotente',{skip:!connectionString},async t=>{
 const address=new URL(connectionString);
 assert.equal(address.hostname,'127.0.0.1');
 assert.equal(address.pathname,'/pasarela_acceptance_recovery');
 assert.equal(address.search,'');
 assert.notEqual(process.env.PASARELA_VIRAL_PUBLISH_ENABLED,'yes');
 const {Pool}=require('pg');
 const admin=new Pool({connectionString});
 const now=Array.from({length:1440},(_,i)=>new Date(Date.now()+i*60000)).find(time=>{
  const slot=budget.preparationSlot(time);
  return slot&&budget.preparationSlot(new Date(+time+40*60000))?.id===slot.id;
 });
 const retryAt=new Date(+now+30*60000),slot=budget.preparationSlot(now);
 const fields={
  PASARELA_DYNAMIC_EDITORIAL_ENABLED:'yes',PASARELA_PRODUCTION_ENABLED:'yes',
  PASARELA_API_MONTHLY_BUDGET_CENTS:'2000',PASARELA_API_BUDGET_MONTH:slot.month,
  PASARELA_API_MONTH_OPENING_CENTS:'0',PASARELA_PACKAGE_RESERVE_CENTS:'30',
  PASARELA_PRODUCTION_MAX_PACKAGES:'145',PASARELA_EDITORIAL_RESERVE_ENABLED:'yes'
 };
 const original=Object.fromEntries(Object.keys(fields).map(k=>[k,process.env[k]]));
 Object.assign(process.env,fields);
 const cfg=budget.config(process.env,now);
 const a='Vestuario para ir a la oficina',b='Moda con prendas de uso diario';
 const source=(theme,id)=>({theme,evidence:'MEASURED_SOCIAL_VIDEO',viralEvidence:{
  provider:'YouTube Data API',id,source:'https://www.youtube.com/watch?v='+id,title:theme,
  publishedAt:new Date(Date.now()-60000).toISOString(),observedAt:new Date().toISOString(),
  views:180000,viewsGrowth:1000,engagementGrowth:20
 }});
 const seeds=[source(a,'abcdefghijk'),source(b,'abcdefghijkl'.slice(1))];
 async function withDb(name,procedure){
  const schema='recovery_'+process.pid+'_'+name;
  await admin.query('CREATE SCHEMA '+schema);
  const pool=new Pool({connectionString,options:'-c search_path='+schema,max:6});
  try{await procedure(pool);}
  finally{await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');}
 }
 async function visualFailure(pool,{unknown=false,amount=92000}={}){
  assert.equal(await budget.reservePackage(pool,cfg),true);
  await pool.query("ALTER TABLE pasarela_ai_editorial_attempts_v1 ADD COLUMN full_draft jsonb, ADD COLUMN review_diagnostic jsonb");
  await pool.query("INSERT INTO pasarela_ai_editorial_attempts_v1(day,status,full_draft,review_diagnostic) VALUES($1,'AI_EDITORIAL_REJECTED',$2,$3)",[cfg.id,{theme:a,viralEvidence:{id:seeds[0].viralEvidence.id}},{reason:'EDITORIAL_STRATEGY_MISMATCH'}]);
  await pool.query("UPDATE pasarela_production_budget_v1 SET status='IMAGE_CLAIMED',paid_calls=4,estimated_micros=$2,cost_unknown=$3 WHERE id=$1",[cfg.id,amount,unknown]);
 }
 const accepted={skip:false,candidateIndex:0,headline:'Una chaqueta ligera acompaña cada paso',
  context:'Una chaqueta abierta deja ver las capas mientras caminas.',question:'¿Cómo combinas tus capas?',
  imageQuery:'A woman walking in a light jacket',artStyle:'STREET_STYLE',
  naturalSpanish:true,coherentScene:true,supportedAngle:true};
 const writer=(input,onRequest=()=>{})=>async(url,options)=>{
  assert.equal(url,'https://api.anthropic.com/v1/messages');
  onRequest(JSON.parse(JSON.parse(options.body).messages[0].content));
  return {ok:true,json:async()=>({usage:{input_tokens:1000,output_tokens:250},
   content:[{type:'tool_use',name:'submit_editorial',input}]})};
 };
 const generateAt=(pool,time,fetcher,verifiedSeeds=seeds)=>generate({pool,now:time,fetcher,verifiedSeeds,apiKey:'mock'});
 try{
  await t.test('rechazo visual: concilia el costo y solo un ciclo concurrente obtiene la nueva reserva',()=>withDb('visual',async pool=>{
   await visualFailure(pool);
   await stage(pool,{items:[]});
   let calls=0;
   const fetcher=writer(accepted,request=>{
    calls++;
    assert.deepEqual(request.options.map(o=>o.theme),[b]);
   });
   const inputs=[source('Señal rechazada con título actualizado',seeds[0].viralEvidence.id),...seeds];
   const runs=await Promise.all([generateAt(pool,retryAt,fetcher,inputs),generateAt(pool,retryAt,fetcher,inputs)]);
   assert.deepEqual(runs.map(x=>x.status).sort(),['DYNAMIC_READY','PREPARATION_RECOVERY_REPLACEMENT_ALREADY_RESERVED']);
   assert.equal(calls,2);
   const draft=runs.find(x=>x.drafts.length).drafts[0];
   assert.equal(draft.productionReservation,cfg.id+':replacement');
   assert.equal(budget.reservationSlot(draft.productionReservation),cfg.id);
   const {createCanvas}=require('@napi-rs/canvas');
   const canvas=createCanvas(1024,1536);
   const image=canvas.toBuffer('image/jpeg',95).toString('base64');
   const visual=async(url,options)=>{
    const data=JSON.parse(options.body);
    if(url==='https://api.openai.com/v1/images/generations')return {ok:true,json:async()=>({
     data:[{b64_json:image}],usage:{input_tokens:200,output_tokens:2000,input_tokens_details:{text_tokens:200,image_tokens:0}}
    })};
    assert.equal(url,'https://api.anthropic.com/v1/messages');
    assert.equal(data.tools[0].name,'review_digital_editorial');
    return {ok:true,json:async()=>({usage:{input_tokens:1200,output_tokens:200},
     content:[{type:'tool_use',name:'review_digital_editorial',input:{
      match:27,appeal:22,composition:13,lighting:9,realism:9,technical:9,
      matchesTheme:true,styleFit:true,noCriticalDefects:true,notMisleading:true,strategyFit:true,PEOPLE_IN_USE:true
     }}]})};
   };
   const env={...process.env,PASARELA_AI_EDITORIAL_ENABLED:'yes',PASARELA_AI_EDITORIAL_PUBLISH_ENABLED:'no',OPENAI_API_KEY:'mock',ANTHROPIC_API_KEY:'mock'};
   const preview=await prepareTrendPreview({drafts:[draft]},{requireMeasuredPhoto:true,requireAIEditorial:true,
    photoRenderer:d=>renderAIEditorial(d,{pool,env,now:retryAt,fetcher:visual,privatePreparation:true})
   });
   assert.equal(preview.items[0].visualEvidence.editorialPolicyVersion,POLICY_VERSION);
   assert.equal((await stage(pool,preview))[0].status,'STAGED_PREVIEW');
   assert.equal((await stage(pool,preview))[0].status,'ALREADY_STAGED');
   const releaseAt=Array.from({length:90},(_,i)=>new Date(+retryAt+i*60000)).find(time=>!budget.preparationSlot(time));
   await pool.query('CREATE TABLE pasarela_viral_slots_v1 (id text PRIMARY KEY,status text NOT NULL,item_key text NOT NULL,created_at timestamptz NOT NULL DEFAULT now())');
   let published=0;
   const options={pool,now:releaseAt,enabled:true,legacyDisabled:true,pageId:'160291140702239',token:'mock',
    publish:async()=>{published++;return {status:'OFFLINE_SELECTED',published:false};}};
   const results=await Promise.all([runSlot(options),runSlot(options)]);
   assert.deepEqual(results.map(x=>x.status).sort(),['OFFLINE_SELECTED','SLOT_ALREADY_RESERVED']);
   assert.equal(published,1);
   const rows=(await pool.query('SELECT id,status,paid_calls FROM pasarela_production_budget_v1 ORDER BY id')).rows;
   assert.deepEqual(rows.map(x=>[x.status,x.paid_calls]),[['SETTLED',4],['IMAGE_CLAIMED',4]]);
  }));
  await t.test('rechazo editorial definitivo: otra señal o reserva original cuando se agotan las señales',()=>withDb('editorial',async pool=>{
   const rejected=await generateAt(pool,now,writer({...accepted,supportedAngle:false}),[seeds[0]]);
   assert.equal(rejected.status,'EDITORIAL_PREFLIGHT_REJECTED');
   const replaced=await generateAt(pool,retryAt,writer({...accepted,headline:'Una chaqueta cómoda para salir en familia',context:'Padres e hijos eligen prendas cómodas para su paseo.'},request=>{
    assert.ok(request.options.every(o=>o.theme!==a&&o.evidence==='ORIGINAL_EDITORIAL_RESERVE'));
   }),[seeds[0]]);
   assert.equal(replaced.status,'DYNAMIC_READY');
   assert.equal(replaced.drafts[0].editorialReserve,true);
   assert.equal(budget.reservationSlot(replaced.drafts[0].productionReservation),cfg.id);
  }));
  await t.test('saldo agotado, costo incierto y tiempo insuficiente bloquean sin nuevas llamadas',async()=>{
   await withDb('budget',async pool=>{
    await visualFailure(pool);
    const result=await budget.claimPreparationReplacement(pool,{...cfg,opening:1480},retryAt,()=>seeds);
    assert.equal(result.reason,'MONTHLY_BUDGET_LIMIT');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM pasarela_production_budget_v1')).rows[0].n,1);
   });
   await withDb('uncertain',async pool=>{
    await visualFailure(pool,{unknown:true});
    assert.equal((await budget.claimPreparationReplacement(pool,cfg,retryAt,()=>seeds)).reason,'PREVIOUS_COST_NOT_RECONCILED');
   });
   await withDb('deadline',async pool=>{
    await visualFailure(pool);
    let time=now;
    while(budget.preparationSlot(new Date(+time+8*60000))?.id===cfg.id)time=new Date(+time+60000);
    assert.equal((await budget.claimPreparationReplacement(pool,cfg,time,()=>seeds)).reason,'INSUFFICIENT_PREPARATION_TIME');
   });
  });
  await t.test('un segundo rechazo termina la franja y el scheduler omite la salida',()=>withDb('exhausted',async pool=>{
   const rejected=writer({...accepted,supportedAngle:false});
   assert.equal((await generateAt(pool,now,rejected,[seeds[0]])).status,'EDITORIAL_PREFLIGHT_REJECTED');
   assert.equal((await generateAt(pool,retryAt,rejected,[seeds[1]])).status,'EDITORIAL_PREFLIGHT_REJECTED');
   const noCall=()=>assert.fail('A third package must not call a provider');
   assert.equal((await generateAt(pool,retryAt,noCall)).status,'PREPARATION_RECOVERY_REPLACEMENT_ALREADY_RESERVED');
   await stage(pool,{items:[]});
   const releaseAt=Array.from({length:90},(_,i)=>new Date(+retryAt+i*60000)).find(time=>!budget.preparationSlot(time));
   const result=await runSlot({pool,now:releaseAt,enabled:true,legacyDisabled:true,pageId:'160291140702239',token:'mock',publish:noCall});
   assert.equal(result.status,'NO_QUALIFIED_VIRAL_PHOTO');
   assert.equal(result.published,false);
  }));
  await t.test('reserva abandonada con costo conocido se liquida y jamás se vuelve a abrir',()=>withDb('abandoned',async pool=>{
   await visualFailure(pool);
   const {id}=await budget.claimPreparationReplacement(pool,cfg,retryAt,()=>[seeds[1]]);
   await pool.query("UPDATE pasarela_production_budget_v1 SET created_at=now()-interval '4 hours' WHERE id=$1",[id]);
   await budget.settleCompleted(pool,cfg.month);
   assert.equal(await budget.beginPaid(pool,id),false);
   assert.equal((await budget.claimPreparationReplacement(pool,cfg,retryAt,()=>seeds)).reason,'REPLACEMENT_ALREADY_RESERVED');
  }));
 }finally{
  for(const [key,value] of Object.entries(original))if(value===undefined)delete process.env[key];else process.env[key]=value;
  await admin.end();
 }
});
