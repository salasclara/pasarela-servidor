'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createCanvas}=require('@napi-rs/canvas');
const {prepareApprovedDay}=require('../src/services/PasarelaApprovedDayV1');
const buffer=createCanvas(100,100).toBuffer('image/png');
const rights={approved:true,kind:'owned',evidence:'Synthetic test fixture'};
const input={date:'2026-11-30',news:{approved:true,caption:'Moda de temporada',headline:'Moda de temporada',source:'Muestra',url:'https://example.com/news',buffer,rights},text:{approved:true,caption:'El estilo es personal.',headline:'El estilo es personal.'},photo:{approved:true,caption:'Estilo y color',buffer,rights}};
test('approved day creates six distinct slot keys and five valid images',async()=>{
 const result=await prepareApprovedDay(input);
 assert.equal(result.published,false);
 assert.equal(result.items.length,6);
 assert.equal(new Set(result.items.map(i=>i.key)).size,6);
 assert.equal(result.items.filter(i=>i.buffer).length,5);
 assert.match(result.items[0].caption,/Fuente: Muestra/);
 for(const i of result.items.filter(i=>i.buffer)){
 assert.equal(i.buffer.readUInt32BE(16),1080);
 assert.equal(i.buffer.readUInt32BE(20),i.kind==='story'?1920:1350);
 }
});
test('unapproved news or photo rights prevent preparation',async()=>{
 await assert.rejects(prepareApprovedDay({...input,news:{...input.news,approved:false}}),/NEWS_APPROVAL/);
 await assert.rejects(prepareApprovedDay({...input,photo:{...input.photo,rights:{}}}),/rights/);
});
