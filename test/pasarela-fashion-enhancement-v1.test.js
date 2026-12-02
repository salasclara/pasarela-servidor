'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {enhancePixels,enhanceEditorialCanvas}=require('../src/services/PasarelaFashionEnhancementV1');
const {createCanvas}=require('@napi-rs/canvas');
test('neutral monochrome stays neutral; alpha and dimensions preserved; changes bounded',()=>{
 const data=new Uint8ClampedArray(12*12*4);
 for(let i=0;i<144;i++){const v=35+(i%12)*12;data.set([v,v,v,255],i*4);}
 const original=data.slice();assert.equal(enhancePixels(data,12,12).applied,true);
 assert.notDeepEqual(data,original);
 for(let i=0;i<data.length;i+=4){assert.equal(data[i],data[i+1]);assert.equal(data[i],data[i+2]);assert.equal(data[i+3],255);assert.ok(Math.abs(data[i]-original[i])<=8);}
});
test('colors keep channel differences and clipping is avoided',()=>{
 const data=new Uint8ClampedArray(16*4);
 for(let i=0;i<16;i++)data.set([30+i*12,20+i*12,10+i*12,255],i*4);
 const orig=data.slice();enhancePixels(data,4,4);
 for(let i=0;i<data.length;i+=4){assert.equal(data[i]-data[i+1],orig[i]-orig[i+1]);assert.equal(data[i+1]-data[i+2],orig[i+1]-orig[i+2]);}
});
test('solid photo stays unchanged and invalid sizes are rejected',()=>{
 const data=new Uint8ClampedArray(4*4*4);for(let i=0;i<16;i++)data.set([80,70,60,255],i*4);
 const orig=data.slice();assert.equal(enhancePixels(data,4,4).applied,false);assert.deepEqual(data,orig);assert.throws(()=>enhancePixels(data,2,2));
});
test('canvas integration works at feed and story size',()=>{
 for(const h of [1350,1920]){const canvas=createCanvas(1080,h),ctx=canvas.getContext('2d');const g=ctx.createLinearGradient(0,0,1080,h);g.addColorStop(0,'#303030');g.addColorStop(1,'#bebebe');ctx.fillStyle=g;ctx.fillRect(0,0,1080,h);assert.equal(enhanceEditorialCanvas(ctx,1080,h).applied,true);const b=canvas.toBuffer('image/png');assert.equal(b.readUInt32BE(16),1080);assert.equal(b.readUInt32BE(20),h);}
});
