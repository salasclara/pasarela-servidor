'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {publicCaption}=require('../src/services/PasarelaViralReleaseV1');
const {captionHtml}=require('../src/services/PasarelaPrivatePreviewV2');
const body='El pañuelo es versátil\n\nÚsalo en el cuello.\n\n¿Qué estilo prefieres?';
const yt='https://www.youtube.com/watch?v=Bms5J1sZg6k';
const photo='https://www.pexels.com/photo/summer-still-life-with-analog-camera-on-shorts-5405645/';
const credit='Foto ilustrativa: Taryn Elliott / Pexels';
const full=body+'\n\nTema de actualidad detectado en: '+yt+'\n\n'+credit+' — '+photo;
test('public caption removes only internal source URLs and retains photo credit',()=>{
 assert.equal(publicCaption(full),body+'\n\n'+credit);
 assert.ok(full.includes(yt)&&full.includes(photo));
});
test('other editorial links and credits are preserved',()=>{
 const other='Fuente: https://example.org/news\n\nFoto: Agencia — https://example.org/image';
 assert.equal(publicCaption(other),other);
 assert.equal(publicCaption(publicCaption(full)),publicCaption(full));
});
test('private preview retains clickable source URLs and escapes unsafe text',()=>{
 const html=captionHtml(full+' <script>');
 assert.ok(html.includes('href="'+yt+'"')&&html.includes('href="'+photo+'"'));
 assert.ok(html.includes('&lt;script&gt;'));
});
