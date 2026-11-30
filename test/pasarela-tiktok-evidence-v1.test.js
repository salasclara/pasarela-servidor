'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classifyTikTok}=require('../src/services/TikTokTrendEvidenceV1');
const observedAt='2026-11-30T18:16:00Z',now=Date.parse(observedAt);
function row(query,keywords){return {query,ok:true,data:[{type:'text',text:JSON.stringify({code:0,data:{search_keywords:keywords}})}]};}
test('routes genuine general trends ahead of recommended keywords without inventing metrics',()=>{
 const result=classifyTikTok([row('general_trends',['Cyber Monday Deals','Louis Vuitton Advent Calendar','GTA 6 Trend','Zara Drip Old Money']),row('Miss Universe',['miss universe 2026 venezuela','miss universe hotel'])],{observedAt,now});
 assert.deepEqual(result.opportunities.map(x=>x.term),['Louis Vuitton Advent Calendar','Zara Drip Old Money']);
 assert.equal(result.exploratory.length,1);
 assert.ok(result.opportunities.every(x=>x.views===null&&!x.socialViralityConfirmed&&!x.published));
});
test('rejects stale observations and API errors',()=>{
 assert.throws(()=>classifyTikTok([],{observedAt,now:now+86400001}),/STALE/);
 assert.equal(classifyTikTok([{query:'general_trends',ok:true,data:{code:1,data:{search_keywords:['fashion']}}}],{observedAt,now}).opportunities.length,0);
});
