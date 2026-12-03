'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compareOriginals}=require('../src/services/PasarelaPrivatePreviewV2');
test('private image comparison distinguishes matching original bytes from different originals and missing data',()=>{
 const a={day:'LIVE-PILOT-1',status:'AI_EDITORIAL_REJECTED',raw_image:Buffer.from('one')};
 const b={day:'LIVE-PILOT-2',status:'AI_EDITORIAL_REJECTED',raw_image:Buffer.from('two'),draft_summary:{headline:'<script>no</script>',subject:'beauty',artStyle:'BEAUTY_EDITORIAL'}};
 const html=compareOriginals([a,b]);
 assert.match(html,/ARCHIVOS JPEG DISTINTOS/);assert.match(html,/original-en-vivo-1\?sha=/);assert.match(html,/original-en-vivo-2\?sha=/);assert.ok(!html.includes('<script>'));
 assert.match(compareOriginals([a,{...b,raw_image:a.raw_image}]),/MISMO ARCHIVO JPEG/);
 assert.match(compareOriginals([a]),/Comparación no disponible/);
});

test('main panel includes both direct stored JPEGs without depending on comparison route',()=>{
 const {page,comparisonSection}=require('../src/services/PasarelaPrivatePreviewV2');
 const a=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(40,1)]);
 const b=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(40,2)]);
 const rows=[{day:'LIVE-PILOT-1',raw_image:a},{day:'LIVE-PILOT-2',raw_image:b}];
 const html=page([], '', '', comparisonSection(rows,{inline:true}));
 assert.match(html,/id="comparacion"/);assert.match(html,/ARCHIVOS JPEG DISTINTOS/);
 assert.ok(html.includes('data:image/jpeg;base64,'+a.toString('base64')));
 assert.ok(html.includes('data:image/jpeg;base64,'+b.toString('base64')));
});
