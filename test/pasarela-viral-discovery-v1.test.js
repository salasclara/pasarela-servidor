'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {scoreCandidates,selectOpportunities}=require('../scripts/pasarela-viral-discovery-v1');
const now=Date.parse('2026-11-30T18:00:00Z');
const news=(titulo,i)=>({titulo,descripcion:'Moda fashion estilo pasarela',fuente:'Fixture',link:'https://example.com/'+i,fecha:'2026-11-30T12:00:00Z'});
test('excludes unrelated pets and decor despite fashion keywords in body',()=>{
 const ranked=scoreCandidates([news('Los gatos y la moda',1),news('Decoración del recibidor de moda',2),news('Fashion Week: moda en la pasarela',3)],[],[],now);
 assert.equal(ranked.length,1);
});
test('distinguishes direct, thematic and historical opportunities',()=>{
 const ranked=scoreCandidates([news('Fashion Week: moda en la pasarela',1),news('Miss Universo y vestidos de gala',2),news('Vestidos de moda para diciembre',3)],[{term:'Fashion Week Nueva York'},{term:'Miss Universo'}],[],now);
 const selected=selectOpportunities(ranked);
 assert.equal(selected[0].selectionType,'TREND_MATCH');
 assert.equal(selected[1].selectionType,'THEMATIC_TREND_MATCH');
 assert.ok(selected.every(x=>!x.viralConfirmed&&!x.published));
 const fallback=selectOpportunities(scoreCandidates([news('Fashion Week: moda en la pasarela',1)],[],[],now));
 assert.equal(fallback[0].selectionType,'HISTORICAL_EXPERIMENT');
 assert.equal(selectOpportunities(scoreCandidates([news('Vestidos de moda para diciembre',3)],[],[],now)).length,0);
});
