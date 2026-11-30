'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildDailyDraft}=require('../src/services/PasarelaDailyDraftV1');
test('daily plan is isolated, attributed and never publishes',()=>{
 const now=Date.parse('2026-11-29T18:00:00Z');
 const p=buildDailyDraft({now,items:[{titulo:'Moda y estilo',fuente:'Fuente de prueba',link:'https://example.com/news',fecha:'2026-11-29T12:00:00Z'}]});
 assert.equal(p.mode,'DRY_RUN');
 assert.equal(p.published,false);
 assert.equal(p.approvalRequired,true);
 assert.equal(p.liveMetricsAvailable,false);
 assert.deepEqual(p.slots.map(s=>s.hour),[9,15,21]);
 assert.equal(p.slots[0].source.name,'Fuente de prueba');
 assert.equal(p.slots[0].status,'needs_editorial_verification');
 assert.equal(p.slots[1].story.format,'9:16');
 assert.equal(p.slots[2].draft.imageUrl,null);
 assert.equal(p.slots[2].status,'awaiting_original_visual');
});
test('missing news is skipped rather than fabricated',()=>{
 const p=buildDailyDraft();
 assert.equal(p.slots[0].status,'skipped');
 assert.equal(p.slots[0].source,null);
 assert.equal(p.slots[0].story,null);
});
