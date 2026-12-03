'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {reserveSeeds,topics}=require('../src/services/PasarelaReserveTopicsV1');
test('reserve topics are original and never carry fabricated viral evidence',()=>{
 const seeds=reserveSeeds();
 assert.equal(seeds.length,8);
 assert.equal(new Set(seeds.map(s=>s.theme)).size,seeds.length);
 for(const s of seeds){assert.equal(s.evidence,'ORIGINAL_EDITORIAL_RESERVE');assert.equal(s.viralEvidence,undefined);}
});
test('reserve topics respect normalized cooldown',()=>{
 const normalize=s=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const seeds=reserveSeeds(new Set([normalize(topics[0])]),normalize);
 assert.equal(seeds.length,topics.length-1);
 assert.ok(seeds.every(s=>s.theme!==topics[0]));
});
