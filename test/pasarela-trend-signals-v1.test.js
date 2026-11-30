'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {evaluateSignal}=require('../src/services/PasarelaTrendSignalsV1');
const now=Date.parse('2026-11-29T18:00:00Z');
const base={authorized:true,provider:'fixture',reference:'fixture-1',capturedAt:'2026-11-29T12:00:00Z'};
test('social engagement is observed not proof of virality',()=>{
 const s=evaluateSignal({...base,kind:'social',reactions:100,comments:20,shares:30},now);
 assert.equal(s.interactions,150);assert.equal(s.viralConfirmed,false);
});
test('search interest is relative and bounded',()=>{
 assert.equal(evaluateSignal({...base,kind:'search',interest:80},now).relativeInterest,80);
 assert.equal(evaluateSignal({...base,kind:'search',interest:101},now),null);
});
test('rejects unauthorized, stale and missing observations',()=>{
 assert.equal(evaluateSignal({...base,authorized:false,kind:'search',interest:50},now),null);
 assert.equal(evaluateSignal({...base,capturedAt:'2026-11-20T00:00:00Z',kind:'search',interest:50},now),null);
 assert.equal(evaluateSignal({...base,kind:'social',reactions:2,comments:1},now),null);
});
