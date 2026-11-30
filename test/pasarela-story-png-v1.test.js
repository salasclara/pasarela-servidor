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
