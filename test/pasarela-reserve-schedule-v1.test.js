'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {runSlot}=require('../src/services/PasarelaViralScheduleV1');
const {planNext}=require('../src/services/PasarelaViralPublishPlanV1');
const now=new Date('2026-12-03T18:00:00Z');
const pageId='160291140702239';
async function withFlag(value,fn){
 const prior=process.env.PASARELA_EDITORIAL_RESERVE_ENABLED;
 try{if(value===undefined)delete process.env.PASARELA_EDITORIAL_RESERVE_ENABLED;else process.env.PASARELA_EDITORIAL_RESERVE_ENABLED=value;await fn();}
 finally{if(prior===undefined)delete process.env.PASARELA_EDITORIAL_RESERVE_ENABLED;else process.env.PASARELA_EDITORIAL_RESERVE_ENABLED=prior;}
}
test('reserve eligibility is opt-in in schedule and preview plan; visual gates remain',async()=>{
 for(const flag of [undefined,'yes']){
 await withFlag(flag,async()=>{
 const statements=[];
 const pool={query:async(sql)=>{statements.push(sql);return {rows:[],rowCount:0};}};
 const outcome=await runSlot({pool,now,enabled:true,legacyDisabled:true,pageId,token:'mock',publish:async()=>{assert.fail('No eligible row must not publish');}});
 assert.equal(outcome.status,'NO_QUALIFIED_VIRAL_PHOTO');
 await planNext(pool,{now,pageId});
 const selects=statements.filter(s=>s.startsWith('SELECT key'));
 assert.equal(selects.length,2);
 for(const sql of selects){
 assert.equal(sql.includes("visual_evidence->>'editorialReserve'='true'"),flag==='yes');
 assert.ok(sql.includes('photo_verified=true'));
 assert.ok(sql.includes("visual_evidence->>'approved'='true'"));
 assert.ok(sql.includes("::integer>=85"));
 assert.ok(sql.includes('ORDER BY (viral_evidence IS NOT NULL) DESC'));
 }
 });
 }
});
test('existing slot reservation prevents a second publish',async()=>{
 await withFlag('yes',async()=>{
 const pool={query:async(sql)=>sql.startsWith('SELECT key')?{rows:[{key:'abc'}],rowCount:1}:{rows:[],rowCount:0}};
 const outcome=await runSlot({pool,now,enabled:true,legacyDisabled:true,pageId,token:'mock',publish:async()=>{assert.fail('Reserved slot must not publish again');}});
 assert.equal(outcome.status,'SLOT_ALREADY_RESERVED');
 });
});
