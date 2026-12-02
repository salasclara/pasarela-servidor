'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCanvas}=require('@napi-rs/canvas');
const {reviewStoredImage}=require('../src/services/PasarelaStoredImageReviewV1');
const env={PASARELA_AI_EDITORIAL_ENABLED:'yes',PASARELA_AI_JPEG_RETRY_ENABLED:'yes',ANTHROPIC_API_KEY:'test'};
const approved={match:24,editorial:24,composition:14,styling:14,lighting:9,realism:9,matchesTheme:true,editorialQuality:true,noCriticalDefects:true};
function makePool(){const c=createCanvas(1024,1536);c.getContext('2d').fillRect(0,0,1024,1536);const raw=c.toBuffer('image/jpeg',95);let locked=false;const queries=[];return {raw,queries,query:async(sql,args)=>{queries.push({sql,args});if(sql.startsWith('SELECT raw_image'))return {rows:[{raw_image:raw}]};if(sql.includes('RETURNING day')){if(locked)return {rowCount:0};locked=true;}return {rows:[],rowCount:1};}};}
test('stored JPEG goes only to Claude; formats are private and no repeat after restart',async()=>{const pool=makePool();let calls=0;const fetcher=async(url,options)=>{calls++;assert.equal(url,'https://api.anthropic.com/v1/messages');const part=JSON.parse(options.body).messages[0].content[0];assert.equal(part.source.media_type,'image/jpeg');assert.deepEqual(Buffer.from(part.source.data,'base64'),pool.raw);return {ok:true,json:async()=>({stop_reason:'tool_use',content:[{type:'tool_use',name:'review_image',input:approved}]})};};
 const opts={pool,env,fetcher};assert.equal((await reviewStoredImage(opts)).status,'STORED_REVIEW_AND_COMPOSITION_READY_94');assert.equal((await reviewStoredImage(opts)).status,'STORED_REVIEW_ALREADY_RESERVED');assert.equal(calls,1);
 const store=pool.queries.find(q=>q.sql.includes("'VISUAL_TEST'"));assert.ok(store);assert.equal(store.args[3].readUInt32BE(20),1920);assert.equal(store.args[4].readUInt32BE(20),1350);
 assert.ok(pool.queries.some(q=>q.sql.includes('review_evidence=$2')&&JSON.parse(q.args[1]).score===94));
});
test('rejected review never creates new composition',async()=>{const pool=makePool();const fetcher=async()=>({ok:true,json:async()=>({content:[{type:'tool_use',name:'review_image',input:{...approved,matchesTheme:false}}]})});assert.equal((await reviewStoredImage({pool,env,fetcher})).status,'STORED_REVIEW_REJECTED_OR_INVALID');assert.ok(!pool.queries.some(q=>q.sql.includes("'VISUAL_TEST'")));});
test('production flag prevents pilot side effects',async()=>{assert.equal((await reviewStoredImage({env:{...env,PASARELA_AI_EDITORIAL_PUBLISH_ENABLED:'yes'},pool:{query:async()=>{throw Error('unexpected');}}})).status,'STORED_REVIEW_DISABLED');});

test('existing approved review resumes composition without another paid request',async()=>{
 const pool=makePool(),originalQuery=pool.query;
 const hash=require('node:crypto').createHash('sha256').update(pool.raw).digest('hex');
 pool.query=async(sql,args)=>{if(sql.startsWith('SELECT status,review_evidence'))return {rows:[{status:'STORED_COMPOSITION_ERROR_REVIEW_SCORE_94',review_evidence:{kind:'AI_EDITORIAL_V1',approved:true,score:94,imageSha256:hash}}]};return originalQuery(sql,args);};
 const result=await reviewStoredImage({pool,env,fetcher:async()=>{throw Error('Unexpected API request');}});
 assert.equal(result.status,'STORED_REVIEW_AND_COMPOSITION_READY_94');
});
