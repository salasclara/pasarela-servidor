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
