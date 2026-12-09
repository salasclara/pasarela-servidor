'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {windowId,selectSeeds,validate,similarCaption}=require('../src/services/PasarelaDynamicEditorialV2');
test('five persistent Dallas generation windows',()=>{
 const dates=['2026-12-01T12:00:00Z','2026-12-01T16:00:00Z','2026-12-01T19:00:00Z','2026-12-01T23:00:00Z','2026-12-02T01:00:00Z','2026-12-02T04:00:00Z'];
 assert.deepEqual(dates.map(s=>windowId(new Date(s))),['2026-12-01:9','2026-12-01:12','2026-12-01:15','2026-12-01:18','2026-12-01:21','2026-12-01:21']);
});
test('only recent eligible trends, not exploratory keywords',()=>{
 const now=Date.parse('2026-12-01T12:00:00Z'),x={brand:'pasarela',priority:'RESEARCH_NOW',observedAt:new Date(now).toISOString(),term:'winter style',signals:[{provider:'TikTok Social MCP',evidence:'GENERAL_TREND_LIST'}]};
 assert.equal(selectSeeds({opportunities:[x,{...x,term:'other',priority:'EXPLORATORY_ONLY'},{...x,term:'old',observedAt:'2026-11-28T12:00:00Z'}]},now).length,1);
});
test('valid original copy gets stable content key, invalid data rejected',()=>{
 const raw={headline:'El poder de los tonos neutros',context:'Combina prendas de textura contrastante para dar profundidad al conjunto.',question:'¿Qué textura prefieres?',imageQuery:'neutral knit fashion'};
 const a=validate(raw,{theme:'winter fashion'}),b=validate(raw,{theme:'other'});
 assert.equal(a.contentKey,b.contentKey);assert.equal(a.published,false);
 assert.throws(()=>validate({...raw,context:'100 millones de vistas'},{theme:'winter fashion'}));
});

test('measured Google search candidates require recent independent sources',()=>{const now=Date.parse('2026-12-01T12:00:00Z');const c={theme:'winter fashion',status:'RESEARCH_CANDIDATE',searchTrafficLowerBound:1000,articles:[{source:'A',title:'Winter fashion A',publishedAt:new Date(now).toISOString()},{source:'B',title:'Winter fashion B',publishedAt:new Date(now).toISOString()}]};assert.equal(selectSeeds({candidates:[c]},now).length,1);assert.equal(selectSeeds({candidates:[{...c,articles:c.articles.slice(0,1)}]},now).length,0);});
test('similar captions are rejected even with minor changes',()=>{assert.ok(similarCaption('Combina prendas neutras con accesorios discretos para lograr elegancia clásica','Combina prendas neutras con accesorios discretos para lograr elegancia clásica hoy'));assert.ok(!similarCaption('Combina prendas neutras con accesorios discretos','Descubre maquillaje luminoso para invierno'));});

test('structured editorial tool response is parsed and truncation is rejected',()=>{const {extractEditorial}=require('../src/services/PasarelaDynamicEditorialV2');const input={skip:false,candidateIndex:0,headline:'Moda en tonos neutros',context:'Los contrastes suaves realzan la textura de las prendas.',question:'¿Qué combinación prefieres?',imageQuery:'woman neutral tailored outfit'};assert.deepEqual(extractEditorial({stop_reason:'tool_use',content:[{type:'tool_use',name:'submit_editorial',input}]}),input);assert.throws(()=>extractEditorial({stop_reason:'max_tokens',content:[]}),/EDITORIAL_TRUNCATED/);assert.throws(()=>extractEditorial({content:[{type:'text',text:'{}'}]}),/EDITORIAL_MISSING_STRUCTURED_OUTPUT/);});

test('live editorial reservation cannot be consumed by private tests',()=>{
 const {editorialReservationId}=require('../src/services/PasarelaDynamicEditorialV2');
 const now=new Date('2026-12-02T23:00:00Z');
 assert.equal(editorialReservationId(now,false),'2026-12-02:18');
 assert.equal(editorialReservationId(now,true),'live-ai:2026-12-02:18');
});

test('ordinary outfits cannot use object-led styling and unknown directions are rejected',()=>{
 const raw={headline:'Una combinación versátil para cada día',context:'Coordina prendas con accesorios de tonos neutros.',question:'¿Cuál prefieres?',imageQuery:'navy jacket and skirt',artStyle:'FLAT_LAY_EDITORIAL'};
 assert.equal(validate(raw,{theme:'outfit'}).artStyle,'EVERYDAY_GENERATIONS');
 assert.equal(validate(raw,{theme:'outfit'}).editorialVisualRequirement,'PEOPLE_IN_USE');
 assert.throws(()=>validate({...raw,artStyle:'UNKNOWN'},{theme:'outfit'}),/EDITORIAL_INVALID_ART_STYLE/);
});

test('new editorial headlines require five to nine words',()=>{
 const raw={headline:'¿Cómo darle luz a tu mirada?',context:'Un toque de luz realza el maquillaje.',question:'¿Qué acabado prefieres?',imageQuery:'fresh makeup portrait'};
 for(const headline of ['Luz para tu mirada','Una mirada con destellos suaves','Cómo llevar destellos suaves en la mirada para salir hoy']){
  if(headline==='Una mirada con destellos suaves')assert.equal(validate({...raw,headline},{theme:'beauty'}).headline,headline);
  else assert.throws(()=>validate({...raw,headline},{theme:'beauty'}),/EDITORIAL_HEADLINE_WORD_COUNT/);
 }
 assert.equal(validate(raw,{theme:'beauty'}).headline,raw.headline);
});
