'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runIsolatedPilot,ID}=require('../src/services/PasarelaIsolatedImagePilotV1');
const {createCanvas}=require('@napi-rs/canvas');
const env={PASARELA_AI_EDITORIAL_ENABLED:'yes',PASARELA_AI_JPEG_RETRY_ENABLED:'yes',OPENAI_API_KEY:'test'};
function fakePool(){let reserved=false;const queries=[];return {queries,query:async(sql,args)=>{queries.push({sql,args});if(sql.includes('SELECT $1')){if(reserved)return {rowCount:0};reserved=true;return {rowCount:1};}return {rowCount:1};}};}
test('disabled for production or missing flag',async()=>{const pool={query:async()=>{throw Error('unexpected');}};assert.equal((await runIsolatedPilot({pool,env:{...env,PASARELA_AI_EDITORIAL_PUBLISH_ENABLED:'yes'}})).status,'ISOLATED_DISABLED');});
test('one request, image stored only as private test, never asks Claude',async()=>{
 const pool=fakePool();let calls=0;const c=createCanvas(1024,1536);c.getContext('2d').fillRect(0,0,1024,1536);
 const fetcher=async(url,opt)=>{calls++;assert.match(url,/api.openai.com/);assert.equal(JSON.parse(opt.body).n,1);assert.equal(JSON.parse(opt.body).output_format,'jpeg');return {ok:true,status:200,headers:{get:()=> 'req_test'},json:async()=>({data:[{b64_json:c.toBuffer('image/jpeg',95).toString('base64')}]})};};
 const opts={pool,env,fetcher};
 assert.equal((await runIsolatedPilot(opts)).status,'ISOLATED_IMAGE_READY');
 assert.equal((await runIsolatedPilot(opts)).status,'ISOLATED_NOT_RESERVED');assert.equal(calls,1);
 const store=pool.queries.find(q=>q.sql.includes("VALUES($1,$2,$3,$4,$5,'VISUAL_TEST')"));assert.ok(store);assert.equal(store.args[3].readUInt32BE(20),1920);assert.equal(store.args[4].readUInt32BE(20),1350);
});
test('records exact failure phase and request identifier without retry',async()=>{const pool=fakePool();const fetcher=async()=>({ok:false,status:403,headers:{get:()=> 'req_example'},json:async()=>({error:{code:'organization_verification_required'}})});const result=await runIsolatedPilot({pool,env,fetcher});assert.equal(result.status,'ISOLATED_API_ERROR_organization_verification_required');assert.match(pool.queries.at(-1).args[1],/HTTP_403.*REQ_req_example/);assert.equal(pool.queries.at(-1).args[0],ID);});

test('no additional paid attempt without explicit retry flag',async()=>{
 const result=await runIsolatedPilot({env:{...env,PASARELA_AI_JPEG_RETRY_ENABLED:'no'},pool:{query:async()=>{throw Error('unexpected');}}});
 assert.equal(result.status,'ISOLATED_DISABLED');
});
test('original bytes are persisted before a decoder failure',async()=>{
 const pool=fakePool();const c=createCanvas(1024,1536),bytes=c.toBuffer('image/jpeg',95);
 const result=await runIsolatedPilot({pool,env,fetcher:async()=>({ok:true,status:200,headers:{get:()=> 'req_test'},json:async()=>({data:[{b64_json:bytes.toString('base64')}]})}),decode:async()=>{assert.ok(pool.queries.some(q=>q.sql.includes('SET raw_image=$2')&&q.args[1].equals(bytes)));throw Error('decode failure');}});
 assert.equal(result.status,'ISOLATED_DECODE_ERROR');
});
