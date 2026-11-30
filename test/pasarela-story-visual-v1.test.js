'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {storySvg}=require('../src/services/PasarelaStoryVisualV1');
const {buildDailyDraft}=require('../src/services/PasarelaDailyDraftV1');
test('story SVG dimensions and XML escaping',()=>{
 const svg=storySvg('Moda & estilo < hoy');
 assert.match(svg,/width="1080" height="1920"/);
 assert.match(svg,/&amp;/);
 assert.match(svg,/&lt;/);
 assert.throws(()=>storySvg(''),RangeError);
});
test('daily preview renders original text and retains observations without claiming live metrics',()=>{
 const now=Date.parse('2026-11-29T18:00:00Z');
 const p=buildDailyDraft({now,signals:[{authorized:true,provider:'fixture',reference:'test',capturedAt:'2026-11-29T12:00:00Z',kind:'search',interest:70}]});
 assert.match(p.slots[1].story.svg,/<svg/);
 assert.equal(p.slots[1].story.mimeType,'image/svg+xml');
 assert.equal(p.validatedObservations.length,1);
 assert.equal(p.liveMetricsAvailable,false);
 assert.equal(p.published,false);
});
