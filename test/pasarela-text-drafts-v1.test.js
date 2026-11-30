'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {draftText}=require('../src/services/PasarelaTextDraftsV1');
test('original draft has three editorial paragraphs and a story',()=>{
 const d=draftText();
 assert.equal(d.caption.split('\n\n').length,3);
 assert.equal(d.published,false);
 assert.equal(d.mode,'DRY_RUN');
 assert.equal(d.story.format,'9:16');
 assert.equal(d.sourceType,'original_editorial_seed');
});
test('rotates themes and avoids used topics',()=>{
 const first=draftText();
 assert.notEqual(draftText({dayIndex:1}).topic,first.topic);
 assert.notEqual(draftText({usedTopics:[first.topic]}).topic,first.topic);
 assert.equal(draftText({usedTopics:['elegancia','estilo','nostalgia','armario','color','madurez','accesorios']}),null);
 assert.throws(()=>draftText({dayIndex:-1}),TypeError);
});
