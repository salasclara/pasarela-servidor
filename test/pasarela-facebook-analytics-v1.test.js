'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {collect,extractMetrics}=require('../src/services/PasarelaFacebookAnalyticsV1');
test('missing metrics are unknown, not zero; real zeros remain valid',()=>{
 assert.deepEqual(extractMetrics({reactions:{summary:{total_count:0}}},{data:[{name:'post_media_view',period:'lifetime',values:[{value:19}]}]}),{reactions:0,comments:null,shares:null,mediaViews:19,uniqueMediaViewers:null});
});
test('analytics only issues GET calls for verified page and stores aggregated snapshots',async()=>{
 const calls=[],writes=[];
 const pool={query:async(sql,args)=>{if(sql.startsWith('SELECT o.key'))return {rows:[{key:'a'.repeat(64),external_id:'160291140702239_123'}]};if(sql.startsWith('UPDATE'))writes.push(args);return {rowCount:1};}};
 const env={PASARELA_FACEBOOK_ANALYTICS_ENABLED:'yes',FACEBOOK_PAGE_ID:'160291140702239',FACEBOOK_PAGE_TOKEN:'test'};
 const fetcher=async(url,opt)=>{assert.equal(opt.method,'GET');calls.push(url);return {ok:true,json:async()=>url.includes('/me?')?{id:'160291140702239'}:url.includes('/insights?')?{data:[{name:'post_media_view',period:'lifetime',values:[{value:40}]}]}:{reactions:{summary:{total_count:3}}}};};
 const r=await collect({pool,env,fetcher});assert.equal(r.partial,1);assert.equal(calls.length,3);assert.equal(JSON.parse(writes[0][3]).mediaViews,40);
 assert.equal((await collect({pool,env:{},fetcher})).status,'ANALYTICS_DISABLED');
});
