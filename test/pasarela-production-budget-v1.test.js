'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {preparationSlot,config,reservePackage,claimImage,beginPaid,finishPaid}=require('../src/services/PasarelaProductionBudgetV1');
const now=new Date('2026-12-03T14:00:00Z');
const env={PASARELA_PRODUCTION_ENABLED:'yes',PASARELA_PRODUCTION_MAX_PACKAGES:'155',PASARELA_API_MONTHLY_BUDGET_CENTS:'2000',PASARELA_PACKAGE_RESERVE_CENTS:'20',PASARELA_API_MONTH_OPENING_CENTS:'100',PASARELA_API_BUDGET_MONTH:'2026-12'};
test('prepares before each Dallas slot, not after cutoff, including summer',()=>{
 assert.equal(preparationSlot(now).id,'PROD:2026-12-03:9');
 assert.equal(preparationSlot(new Date('2026-07-01T16:00:00Z')).hour,12);
 assert.equal(preparationSlot(new Date('2026-12-03T15:00:00Z')),null);
 assert.equal(config({...env,PASARELA_PRODUCTION_ENABLED:'no'},now),null);
 assert.equal(config({...env,PASARELA_API_BUDGET_MONTH:'2026-11'},now),null);
 assert.equal(config({...env,PASARELA_API_MONTHLY_BUDGET_CENTS:'3000'},now),null);
 assert.equal(config({...env,PASARELA_API_MONTH_OPENING_CENTS:undefined},now),null);
});
test('reserve package before spending; budget and daily limits cannot be bypassed',async()=>{
 const c=config(env,now);
 assert.equal(c.budget,1500);
 for(const [q,expected] of [[{total:1380,daily:4,same:0},true],[{total:1381,daily:0,same:0},false],[{total:0,daily:5,same:0},false],[{total:0,daily:0,same:1},false],[{total:0,daily:0,same:0,packages:155},false],[{total:0,daily:0,same:0,exceptions:1},false]]){
 let writes=0,released=false;
 const client={query:async(sql)=>{if(sql.startsWith('SELECT ceil(coalesce'))return {rows:[q]};if(sql.startsWith('INSERT')){writes++;return {rowCount:1};}return {};},release:()=>{released=true;}};
 const pool={query:async()=>({}),connect:async()=>client};
 assert.equal(await reservePackage(pool,c),expected);assert.equal(writes,expected?1:0);assert.ok(released);
 }
});
test('an image claim never renews automatically',async()=>{
 let claimed=false;
 const pool={query:async()=>{if(claimed)return {rowCount:0};claimed=true;return {rowCount:1};}};
 assert.equal(await claimImage(pool,'PROD:2026-12-03:9'),true);
 assert.equal(await claimImage(pool,'PROD:2026-12-03:9'),false);
});

test('meter uses public rates and blocks unknown costs',async()=>{
 const {estimateMicros}=require('../src/services/PasarelaUsageCostV1');
 assert.equal(estimateMicros('claude-sonnet-4-6',{input_tokens:2897,output_tokens:516,cache_read_input_tokens:0,cache_creation_input_tokens:0}),16431);
 assert.equal(estimateMicros('openai-image-2.5-flare',{input_tokens:200,output_tokens:2000,input_tokens_details:{text_tokens:200,image_tokens:0}}),61000);
 assert.equal(estimateMicros('openai-image-2.5-flare',{}),null);
 assert.equal(config({...env,PASARELA_PRODUCTION_MAX_PACKAGES:undefined},now).maxPackages,1);
 const queries=[];
 const pool={query:async(sql,args)=>{queries.push({sql,args});return {rowCount:1,rows:[{within_reserve:true}]};}};
 assert.ok(await beginPaid(pool,'PROD:2026-12-03:9'));
 assert.equal(await finishPaid(pool,'PROD:2026-12-03:9','claude-sonnet-4-6',null),false);
 assert.equal(queries.length,1);
 assert.equal(await finishPaid(pool,'PROD:2026-12-03:9','claude-sonnet-4-6',{input_tokens:1000,output_tokens:200}),true);
 assert.equal(queries.at(-1).args[1],6000);
});

test('settlement only releases known terminal costs and settled rows cannot dispatch more paid calls',async()=>{
 const {settleCompleted}=require('../src/services/PasarelaProductionBudgetV1');
 const queries=[];const pool={query:async(sql,args)=>{queries.push(sql);return {rowCount:1};}};
 await settleCompleted(pool,'2026-12');await beginPaid(pool,'PROD:2026-12-03:9');
 assert.match(queries[0],/NOT b.cost_unknown/);assert.match(queries[0],/AI_EDITORIAL_APPROVED/);assert.match(queries[0],/b.paid_calls=2/);assert.match(queries[0],/t.validation_status<>'EDITORIAL_PREFLIGHT_APPROVED'/);assert.match(queries[0],/estimated_micros<=/);assert.match(queries[1],/status IN \('RESERVED','IMAGE_CLAIMED'\)/);
});

test('reservation diagnostics identify all blocking conditions without changing budget rules',()=>{
 const {reservationBlockReasons}=require('../src/services/PasarelaProductionBudgetV1');
 const c=config(env,now);
 assert.deepEqual(reservationBlockReasons({total:0,daily:0,same:0,packages:0,exceptions:0},c),[]);
 assert.deepEqual(reservationBlockReasons({total:1881,daily:5,same:1,packages:155,exceptions:1},c),['SLOT_ALREADY_RESERVED','DAILY_PACKAGE_LIMIT','MONTHLY_PACKAGE_LIMIT','UNRECONCILED_OR_OVER_RESERVE_COST','MONTHLY_BUDGET_LIMIT']);
});

test('editorial recovery requires a reconciled text-only reservation and claims once',async()=>{
 const {claimEditorialRecovery}=require('../src/services/PasarelaProductionBudgetV1');
 const c=config(env,now);
 let validationStatus=null,claimed=false,checks=[];
 const client={query:async(sql,args)=>{
 if(sql.startsWith('SELECT b.id')){checks.push(sql);return {rowCount:validationStatus&&sql.includes(validationStatus)?1:0};}
 if(sql.startsWith('INSERT INTO pasarela_dynamic_attempts')){if(claimed)return {rowCount:0};claimed=true;return {rowCount:1};}
 return {};
 },release(){}};
 const pool={connect:async()=>client};
 assert.equal(await claimEditorialRecovery(pool,c),null);
 validationStatus='EDITORIAL_HEADLINE_WORD_COUNT';
 assert.equal(await claimEditorialRecovery(pool,c),c.id+':editorial-recovery-v1');
 assert.equal(await claimEditorialRecovery(pool,c),null);
 assert.match(checks[0],/paid_calls=1/);
 assert.match(checks[0],/NOT b.cost_unknown/);
 assert.match(checks[0],/EDITORIAL_UNSUPPORTED_CONTENT/);
 assert.match(checks[0],/NOT EXISTS\(SELECT 1 FROM pasarela_ai_editorial_attempts/);
 assert.match(checks[0],/x.cost_unknown/);
});

test('private V3 samples have their own daily allowance and share the monthly budget',async()=>{
 const c={...config(env,now),id:'VISUAL-V3-FINAL:maquillaje'};
 const {reservationBlockReasons}=require('../src/services/PasarelaProductionBudgetV1');
 assert.deepEqual(reservationBlockReasons({daily:3,total:1381},c),['DAILY_PACKAGE_LIMIT','MONTHLY_BUDGET_LIMIT']);
 const client={query:async(sql,args)=>{
  if(sql.startsWith('SELECT ceil(coalesce')){
   assert.match(sql,/split_part\(id,':',1\)=split_part\(\$3,':',1\)/);
   assert.match(sql,/id NOT LIKE 'VISUAL-V3-FINAL:%'/);
   assert.equal(args[3],true);
   return {rows:[{daily:2,total:1380}]};
  }
  return {rowCount:1};
 },release:()=>{}};
 assert.ok(await reservePackage({query:async()=>({}),connect:async()=>client},c));
});

test('a provider refusal (HTTP 400/429) releases the paid call so the month is not blocked', async () => {
 const {releaseRejectedPaid}=require('../src/services/PasarelaProductionBudgetV1');
 const calls=[];const pool={query:async(sql,args)=>{calls.push({sql,args});return {rowCount:1,rows:[{id:args[0]}]};}};
 assert.equal(await releaseRejectedPaid(pool,'PROD:2026-12-20:12',400),true);
 assert.match(calls[0].sql,/cost_unknown=false/);
 assert.match(calls[0].sql,/cost_unknown=true/);
 assert.equal(await releaseRejectedPaid(pool,'PROD:2026-12-20:12',429),true);
});

test('a server error or timeout keeps the cost unknown', async () => {
 const {releaseRejectedPaid}=require('../src/services/PasarelaProductionBudgetV1');
 let n=0;const pool={query:async()=>{n++;return {rowCount:1,rows:[]};}};
 for(const s of [500,502,503,529,undefined])assert.equal(await releaseRejectedPaid(pool,'X',s),false);
 assert.equal(n,0);
});
