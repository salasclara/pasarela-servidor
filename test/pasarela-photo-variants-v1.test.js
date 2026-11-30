'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createCanvas}=require('@napi-rs/canvas');
const {renderPhotoVariants}=require('../src/services/PasarelaPhotoVariantsV1');
const rights={approved:true,kind:'owned',evidence:'Synthetic test artwork generated in memory'};
test('renders feed and story variants from authorized local artwork',async()=>{
 const canvas=createCanvas(320,240);
 const ctx=canvas.getContext('2d');ctx.fillStyle='#c21883';ctx.fillRect(0,0,320,240);
 const result=await renderPhotoVariants(canvas.toBuffer('image/png'),rights);
 assert.equal(result.published,false);
 assert.equal(result.mode,'DRY_RUN');
 for(const [buffer,w,h] of [[result.feed,1080,1350],[result.story,1080,1920]]){
  assert.equal(buffer.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(buffer.readUInt32BE(16),w);
  assert.equal(buffer.readUInt32BE(20),h);
 }
});
test('rejects missing rights and unsupported image formats',async()=>{
 await assert.rejects(renderPhotoVariants(Buffer.from('test'),{}),/rights/);
 await assert.rejects(renderPhotoVariants(Buffer.from('test'),rights),/PNG and JPEG/);
 await assert.rejects(renderPhotoVariants(Buffer.from('test'),{...rights,evidence:' '}),/rights/);
});
