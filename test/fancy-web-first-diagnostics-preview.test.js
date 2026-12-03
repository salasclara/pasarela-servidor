'use strict';
const assert=require('node:assert/strict');
const {readDiagnostics}=require('../src/services/FancyWebFirstDiagnosticsPreviewV1');
const {main}=require('../scripts/fancy-web-first-diagnostics-preview-v1');
async function mainTest(){
 const calls=[];const client={async query(sql,args){calls.push({sql,args});return {rows:[]};}};
 const result=await readDiagnostics(client,{limit:7});assert.equal(result.readOnly,true);
 assert.equal(calls[0].sql,'BEGIN READ ONLY');assert.equal(calls.at(-1).sql,'ROLLBACK');
 assert.equal(calls[1].args[0],7);assert.equal(calls[2].args[0],7);
 assert.ok(calls.slice(1,3).every(x=>/^SELECT\s/i.test(x.sql)));
 await assert.rejects(readDiagnostics(client,{limit:101}),/bounded/);
 const failed=[];await assert.rejects(readDiagnostics({async query(sql){failed.push(sql);if(sql.startsWith('SELECT'))throw Error('db');return {rows:[]};}}));
 assert.equal(failed.at(-1),'ROLLBACK');
 let opened=false;const disabled=await main({env:{},PoolClass:class{constructor(){opened=true;}}});assert.equal(disabled.enabled,false);assert.equal(opened,false);
 console.log('Diagnostico solo lectura verificado');
}
mainTest().catch(e=>{console.error(e);process.exitCode=1});

