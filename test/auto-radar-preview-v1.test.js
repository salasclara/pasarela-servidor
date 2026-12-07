'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {allowedSource,previewAutoRadar}=require('../src/services/AutoRadarPreviewV1');
const now=Date.parse('2026-12-07T12:00:00Z');
test('rejects deceptive or insecure sources',()=>{for(const u of ['http://tdi.texas.gov/','https://tdi.texas.gov.example.com/','https://tdi.texas.gov@evil.com/','https://evil.com/'])assert.equal(allowedSource(u),null);assert.ok(allowedSource('https://tdi.texas.gov/'));});
test('ranks relevant official candidates without asserting verification',()=>{const item={title:'Auto insurance guide',url:'https://tdi.texas.gov/',publishedAt:new Date(now).toISOString()};const d=previewAutoRadar({now,items:[item,item,{...item,url:'https://example.com/'},{...item,title:'Fashion news'}]});assert.equal(d.candidates.length,1);assert.equal(d.candidates[0].status,'needs_source_verification');assert.equal(d.published,false);});
test('rejects stale and future items',()=>{const item={title:'Auto insurance guide',url:'https://tdi.texas.gov/'};assert.equal(previewAutoRadar({now,items:[{...item,publishedAt:new Date(now-73*3600000).toISOString()},{...item,publishedAt:new Date(now+1000).toISOString()}]}).candidates.length,0);});
