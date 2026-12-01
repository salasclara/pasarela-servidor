'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {selectMeasured}=require('../src/services/PasarelaMeasuredViralV1');
const now=new Date('2026-12-01T18:00:00Z'),id='abcdefghijk';
const video={id,snippet:{title:'Fashion runway',publishedAt:'2026-12-01T12:00:00Z'},statistics:{viewCount:'120000',likeCount:'1000',commentCount:'100'}};
const prior=new Map([[id,{views:110000,engagement:1000,observed_at:'2026-12-01T17:00:00Z'}]]);
test('only fresh videos with observed growth in views and engagement qualify',()=>{assert.equal(selectMeasured([video],prior,now).length,1);assert.equal(selectMeasured([video],new Map(),now).length,0);assert.equal(selectMeasured([{...video,statistics:{...video.statistics,viewCount:'90000'}}],prior,now).length,0);assert.equal(selectMeasured([{...video,statistics:{...video.statistics,likeCount:'900'}}],prior,now).length,0);});
const {prepareTrendPreview}=require('../src/services/PasarelaTrendPreviewV1');
test('strict preview rejects generic drafts and missing photo',async()=>{const draft={status:'TEXT_PREVIEW',published:false,storyText:'Test',imageQuery:'fashion',editorialTopic:'Test'};assert.equal((await prepareTrendPreview({drafts:[draft]},{requireMeasuredPhoto:true})).items.length,0);assert.equal((await prepareTrendPreview({drafts:[{...draft,viralEvidence:{views:120000}}]},{requireMeasuredPhoto:true,photoRenderer:async()=>null})).items.length,0);});
