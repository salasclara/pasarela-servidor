'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {previewAutoPipeline}=require('../src/services/AutoPipelinePreviewV1');
const cfg=require('../src/data/auto-intelligence-v1.json');
const topic=cfg.reserveTopics[0];
const lang={title:'Fixture title',article:'Fixture article',facebook:'Hook\nContext\nQuestion?',instagram:'Fixture caption'};
test('preview combines stages and prepares visual brief without publishing',async()=>{
 const r=await previewAutoPipeline({sourcesByTopic:{[topic]:[{url:'https://tdi.texas.gov/',excerpt:'Synthetic fixture evidence'}]},generate:async()=>({es:lang,en:lang,visualBrief:'Driver comparing documents'})});
 assert.equal(r.published,false);assert.equal(r.enabled,false);assert.equal(r.slots.length,3);assert.equal(r.slots[0].editorial.published,false);assert.equal(r.slots[0].visual.feed.width,1080);assert.equal(r.slots[0].social.status,'blocked');assert.equal(r.slots[1].status,'blocked_missing_evidence');
});
test('never calls provider without evidence',async()=>{let calls=0;const r=await previewAutoPipeline({generate:async()=>{calls++;}});assert.equal(calls,0);assert.ok(r.slots.every(s=>s.status==='blocked_missing_evidence'));});
test('provider failure remains blocked',async()=>{const r=await previewAutoPipeline({sourcesByTopic:{[topic]:[{url:'https://tdi.texas.gov/',excerpt:'Fixture'}]},generate:async()=>{throw Error('fixture failure');}});assert.equal(r.slots[0].status,'blocked_editorial_error');assert.equal(r.published,false);});
