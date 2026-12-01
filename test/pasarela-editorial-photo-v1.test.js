'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {safePhoto,compose}=require('../src/services/PasarelaEditorialPhotoV2');
const {createCanvas}=require('@napi-rs/canvas');
const good={id:123,url:'https://www.pexels.com/photo/test-123/',width:1200,height:1800,photographer:'Test Photographer',alt:'Neutral fashion garments',src:{large2x:'https://images.pexels.com/photos/123/photo.jpeg'}};
test('only permitted Pexels image hosts and complete metadata',()=>{assert.ok(safePhoto(good));assert.ok(!safePhoto({...good,src:{large2x:'https://other.example/photo.jpeg'}}));assert.ok(!safePhoto({...good,photographer:''}));});
test('photo compositions have correct feed and story dimensions',()=>{const image=createCanvas(1200,1800);const ctx=image.getContext('2d');ctx.fillStyle='#ccbbaa';ctx.fillRect(0,0,1200,1800);for(const h of [1350,1920]){const b=compose({image,photographer:'Test Photographer'},'Una nueva tendencia de moda',1080,h);assert.equal(b.readUInt32BE(16),1080);assert.equal(b.readUInt32BE(20),h);assert.ok(b.length>1000);}});
