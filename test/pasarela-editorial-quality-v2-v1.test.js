'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assess,recoveryDraft,freshEvidence,usageOf,approvedEvidence,requestDigitalReview}=require('../src/services/PasarelaEditorialQualityV2');
const {calibrate}=require('../src/services/PasarelaQualityCalibrationV2');
const good={match:28,appeal:24,composition:14,lighting:9,realism:9,technical:10,matchesTheme:true,styleFit:true,noCriticalDefects:true,notMisleading:true,explanation:'Clear styling and coherent subject',suggestion:{usable:false,headline:'',context:'',question:''}};
const result=input=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'review_digital_editorial',input}]});
test('digital rubric separates visual appeal and editorial fit; hard gates cannot be overridden',()=>{
 const a=assess(result(good));assert.equal(a.score,94);assert.equal(a.visualScore,66);assert.equal(a.approved,true);
 const b=assess(result({...good,match:18}));assert.equal(b.visualPass,true);assert.equal(b.matchPass,false);assert.equal(b.approved,false);
 assert.equal(assess(result({...good,noCriticalDefects:false})).approved,false);
 assert.equal(assess(result({...good,notMisleading:false})).approved,false);
 assert.equal(assess(result({...good,realism:7})).approved,false);
 assert.equal(assess(result({...good,appeal:26})).approved,false);
 assert.equal(approvedEvidence(b,Buffer.from('x'),'BEAUTY_EDITORIAL','model'),null);
 assert.equal(assess({stop_reason:'max_tokens'}).approved,false);
});
test('recovery requires strong visuals, distinct valid narrower copy and fresh original evidence',()=>{
 const now=new Date('2026-12-03T03:00:00Z'),e={provider:'YouTube Data API',id:'abcdefghijk',source:'https://www.youtube.com/watch?v=abcdefghijk',title:'Skincare before makeup',publishedAt:'2026-12-02T12:00:00Z',observedAt:'2026-12-03T02:30:00Z',views:150000,viewsGrowth:5000,engagementGrowth:100};
 const draft={theme:'Skincare before makeup',headline:'Base con o sin skincare',imageQuery:'makeup products',artStyle:'BEAUTY_EDITORIAL',viralEvidence:e,contentKey:'original'};
 const review=assess(result({...good,match:18,suggestion:{usable:true,headline:'Prepara tu rutina de maquillaje',context:'Organiza los productos de cuidado y maquillaje antes de empezar.',question:'¿Qué producto usas primero?'}}));
 assert.ok(freshEvidence(e,now));const recovered=recoveryDraft(draft,review,now);assert.equal(recovered.viralEvidence,e);assert.notEqual(recovered.contentKey,draft.contentKey);
 assert.equal(recoveryDraft(draft,{...review,visualPass:false},now),null);
 assert.equal(recoveryDraft({...draft,viralEvidence:null},review,now),null);
 assert.equal(recoveryDraft(draft,review,new Date('2026-12-06T03:00:00Z')),null);
});
test('provider usage is reported, not a fabricated price',()=>{
 assert.deepEqual(usageOf({usage:{input_tokens:123,output_tokens:12,input_tokens_details:{image_tokens:20},cost:0.05,untrusted:'x'}}),{input_tokens:123,output_tokens:12,input_tokens_details:{image_tokens:20}});
 assert.equal(usageOf({}),null);
});
test('stored beauty calibration consumes one review only, never generation or publication',async()=>{
 let reserved=false,calls=0;const jpeg=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(40)]);
 const pool={query:async(sql,args)=>{if(sql.startsWith('SELECT status FROM pasarela_quality'))return {rows:reserved?[{status:'done'}]:[]};if(sql.startsWith('SELECT status,raw_image'))return {rows:[{status:'AI_EDITORIAL_REJECTED',raw_image:jpeg,draft_summary:{headline:'Base con o sin skincare',subject:'makeup flat lay',artStyle:'BEAUTY_EDITORIAL'}}]};if(sql.startsWith('INSERT')){reserved=true;return {rowCount:1};}return {rowCount:1};}};
 const fetcher=async(url,opt)=>{calls++;assert.equal(url,'https://api.anthropic.com/v1/messages');assert.equal(JSON.parse(opt.body).messages[0].content[0].source.data,jpeg.toString('base64'));return {ok:true,json:async()=>result(good)};};
 const opts={pool,env:{PASARELA_AI_EDITORIAL_ENABLED:'yes',ANTHROPIC_API_KEY:'test'},fetcher};
 assert.equal((await calibrate(opts)).status,'CALIBRATION_APPROVED_PRIVATE_ONLY');
 assert.equal((await calibrate(opts)).status,'CALIBRATION_ALREADY_RESERVED');assert.equal(calls,1);
});
