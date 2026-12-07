'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fetchAutoEvidence}=require('../src/services/AutoOfficialEvidenceV1');
const {createAutoClaudeProvider}=require('../src/services/AutoClaudeProviderV1');
test('official fetch extracts text, blocks redirects and supports www',async()=>{
 const evidence=await fetchAutoEvidence('https://www.tdi.texas.gov/',{fetchImpl:async(url,opts)=>{assert.equal(opts.redirect,'error');return new Response('<script>IGNOREME</script><main>'+('Insurance educational fixture. '.repeat(12))+'</main>',{headers:{'content-type':'text/html'}});}});
 assert.ok(evidence.excerpt.includes('Insurance educational fixture'));assert.ok(!evidence.excerpt.includes('IGNOREME'));assert.equal(evidence.status,'needs_editorial_verification');
});
test('unapproved domains never reach network',async()=>{await assert.rejects(fetchAutoEvidence('https://www.tdi.texas.gov.evil.example/',{fetchImpl:async()=>assert.fail('Unexpected network')}));});
test('failed official response is rejected',async()=>{await assert.rejects(fetchAutoEvidence('https://www.tdi.texas.gov/',{fetchImpl:async()=>new Response('',{status:503})}));});
test('Claude provider disabled by default',async()=>{await assert.rejects(createAutoClaudeProvider({apiKey:'fixture',fetchImpl:async()=>assert.fail('Unexpected request')})({}));});
test('enabled provider returns text using injected transport',async()=>{const provider=createAutoClaudeProvider({enabled:true,apiKey:'fixture',fetchImpl:async(url,opts)=>{assert.equal(url,'https://api.anthropic.com/v1/messages');assert.equal(opts.method,'POST');return new Response(JSON.stringify({content:[{type:'text',text:'fixture'}],stop_reason:'end_turn'}),{headers:{'content-type':'application/json'}});}});assert.equal(await provider({model:'fixture'}),'fixture');});
test('incomplete Claude output rejected',async()=>{const provider=createAutoClaudeProvider({enabled:true,apiKey:'fixture',fetchImpl:async()=>new Response(JSON.stringify({content:[{type:'text',text:'partial'}],stop_reason:'max_tokens'}))});await assert.rejects(provider({}));});
