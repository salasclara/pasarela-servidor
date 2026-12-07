'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {buildAutoEditorialDraft}=require('../src/services/AutoEditorialDraftV1');
const sources=[{url:'https://tdi.texas.gov/',excerpt:'Example evidence for fixture only'}];
const lang={title:'Test',article:'Test article',facebook:'Hook\nContext\nQuestion?',instagram:'Test'};
test('produces a blocked bilingual draft with mock provider',async()=>{const d=await buildAutoEditorialDraft({topic:'Coverage',sources,generate:async r=>{assert.equal(r.model,'claude-sonnet-4-6');return {es:lang,en:lang,visualBrief:'Driver reviewing documents'};}});assert.equal(d.published,false);assert.equal(d.social.status,'blocked');assert.equal(d.image.status,'not_generated');});
test('rejects missing or disallowed evidence before calling provider',async()=>{await assert.rejects(buildAutoEditorialDraft({topic:'Coverage',sources:[],generate:async()=>assert.fail()}));await assert.rejects(buildAutoEditorialDraft({topic:'Coverage',sources:[{url:'https://evil.example',excerpt:'test'}],generate:async()=>assert.fail()}));});
test('rejects malformed response',async()=>{await assert.rejects(buildAutoEditorialDraft({topic:'Coverage',sources,generate:async()=>({es:lang})}));});

test('accepts complete JSON fenced by Claude',async()=>{const payload={es:lang,en:lang,visualBrief:'Driver'};const d=await buildAutoEditorialDraft({topic:'Coverage',sources,generate:async()=> '```json\n'+JSON.stringify(payload)+'\n```'});assert.equal(d.draft.es.title,'Test');assert.equal(d.published,false);});
test('rejects truncated JSON and extraneous prose',async()=>{for(const raw of ['```json\n{"es":','Here is your draft: {}'])await assert.rejects(buildAutoEditorialDraft({topic:'Coverage',sources,generate:async()=>raw}),/not valid JSON/);});

test('normalizes structured Facebook copy and blank separators',async()=>{const d=await buildAutoEditorialDraft({topic:'Coverage',sources,generate:async()=>({es:{...lang,facebook:{hook:'Hook',context:'Context',question:'Question?'}},en:{...lang,facebook:'Hook\n\nContext\n\nQuestion?'},visualBrief:'Driver'})});assert.equal(d.draft.es.facebook,lang.facebook);assert.equal(d.draft.en.facebook,lang.facebook);});
test('reports missing field without leaking draft text',async()=>{await assert.rejects(buildAutoEditorialDraft({topic:'Coverage',sources,generate:async()=>({es:{...lang,facebook:'one line'},en:lang,visualBrief:'Driver'})}),/es.facebook: expected three nonempty lines/);});
