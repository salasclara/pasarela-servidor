'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {preparationSlot,config,reservePackage,claimImage}=require('../src/services/PasarelaProductionBudgetV1');
const now=new Date('2026-12-03T14:00:00Z');
const env={PASARELA_PRODUCTION_ENABLED:'yes',PASARELA_API_MONTHLY_BUDGET_CENTS:'2000',PASARELA_PACKAGE_RESERVE_CENTS:'20',PASARELA_API_MONTH_OPENING_CENTS:'100',PASARELA_API_BUDGET_MONTH:'2026-12'};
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
 for(const [q,expected] of [[{total:1880,daily:4,same:0},true],[{total:1881,daily:0,same:0},false],[{total:0,daily:5,same:0},false],[{total:0,daily:0,same:1},false]]){
 let writes=0,released=false;
 const client={query:async(sql)=>{if(sql.startsWith('SELECT coalesce'))return {rows:[q]};if(sql.startsWith('INSERT')){writes++;return {rowCount:1};}return {};},release:()=>{released=true;}};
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
