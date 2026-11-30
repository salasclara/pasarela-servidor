'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {renderStoryPng}=require('../src/services/PasarelaStoryPngV1');
test('renders a valid vertical PNG using actual canvas',async()=>{
 const png=await renderStoryPng('El estilo no tiene fecha de vencimiento.');
 assert.ok(Buffer.isBuffer(png));
 assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(png.readUInt32BE(16),1080);
 assert.equal(png.readUInt32BE(20),1920);
 assert.ok(png.length>5000);
});
test('rejects empty artwork',async()=>{await assert.rejects(renderStoryPng(''),RangeError);});

test('decoded PNG contains visible headline glyph pixels',async()=>{
 const {createCanvas,loadImage}=require('@napi-rs/canvas');
 const image=await loadImage(await renderStoryPng('La elegancia no tiene fecha de vencimiento.'));
 const canvas=createCanvas(1080,1920),ctx=canvas.getContext('2d');
 ctx.drawImage(image,0,0);
 const data=ctx.getImageData(100,480,880,960).data;
 let white=0;
 for(let i=0;i<data.length;i+=4)if(data[i]>220&&data[i+1]>220&&data[i+2]>220&&data[i+3]>240)white++;
 assert.ok(white>=300,'Headline must have visible glyph pixels');
});
