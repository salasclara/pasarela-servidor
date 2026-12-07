'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildAutoDailyDraft}=require('../src/services/AutoDailyDraftV1');
const cfg=require('../src/data/auto-intelligence-v1.json');
test('preview never publishes and uses three Chicago slots',()=>{
 const d=buildAutoDailyDraft();assert.equal(d.mode,'DRY_RUN');assert.equal(d.enabled,false);assert.equal(d.published,false);assert.equal(d.timezone,'America/Chicago');
 assert.deepEqual(d.slots.map(s=>s.time),['09:00','15:00','21:00']);
 assert.ok(d.slots.every(s=>s.social.status==='blocked'&&!s.article.published));
});
test('excludes previously used topics',()=>{
 const d=buildAutoDailyDraft({usedTopics:[cfg.reserveTopics[0]]});
 assert.ok(d.slots.every(s=>s.topic!==cfg.reserveTopics[0]));
});
test('skips if all topics exhausted',()=>assert.ok(buildAutoDailyDraft({usedTopics:cfg.reserveTopics}).slots.every(s=>s.status==='skipped')));
test('rejects invalid day index',()=>assert.throws(()=>buildAutoDailyDraft({dayIndex:-1})));
test('config remains disabled',()=>{assert.equal(cfg.enabled,false);assert.equal(cfg.channels.facebook.enabled,false);assert.equal(cfg.channels.instagram.enabled,false);assert.equal(cfg.affiliateOffers,false);});
