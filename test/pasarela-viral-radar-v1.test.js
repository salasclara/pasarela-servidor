'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {rankCandidates,previewPlan} = require('../src/services/PasarelaViralRadarV1');
const now = Date.parse('2026-11-29T18:00:00Z');
const item = (title, overrides={}) => ({titulo:title,fuente:'Editorial de prueba',link:'https://example.com/article',fecha:'2026-11-29T12:00:00Z',...overrides});
test('ranks recent relevant news, excludes stale, future, missing source and unrelated items',()=>{
 const result=rankCandidates([item('Moda y estilo'),item('Moda antigua',{fecha:'2026-11-20T00:00:00Z'}),item('Moda futura',{fecha:'2026-11-30T00:00:00Z'}),item('Moda sin fuente',{fuente:''}),item('Resultados de béisbol'),item('Moda sin fecha',{fecha:''}),item('Moda insegura',{link:'javascript:alert(1)'})],{now});
 assert.equal(result.length,1);
 assert.equal(result[0].title,'Moda y estilo');
 assert.equal(result[0].scoreType,'editorial_proxy');
 assert.equal(result[0].viralMetrics,null);
 assert.equal(result[0].imageUrl,null);
});
test('filters normalized duplicate titles and previously seen items',()=>{
 assert.equal(rankCandidates([item('MODA y estilo'),item('Moda y estilo'),item('Belleza y elegancia')],{now,seen:['belleza y elegancia']}).length,1);
});
test('creates a nonpublishing three-slot plan',()=>{
 const p=previewPlan([item('Moda y estilo')],{now});
 assert.equal(p.published,false);
 assert.equal(p.mode,'DRY_RUN');
 assert.deepEqual(p.slots.map(s=>[s.hour,s.type]),[[9,'news'],[15,'text'],[21,'photo']]);
 assert.equal(p.storyAdaptations,'draft_only');
 assert.equal(previewPlan([],{now}).slots[0].action,'skip_no_verified_source');
});
