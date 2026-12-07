'use strict';
// Explicit opt-in, single request, no automatic retries or publishing.
function createAutoClaudeProvider({apiKey,enabled=false,fetchImpl=globalThis.fetch}={}){
 return async request=>{
  if(enabled!==true||!apiKey)throw new Error('Auto Claude preview disabled');
  const response=await fetchImpl('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':apiKey,'anthropic-version':'2023-06-01'},body:JSON.stringify(request),signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw new Error('Editorial provider HTTP '+response.status);
  const data=await response.json();
  const output=data.content?.filter(x=>x.type==='text').map(x=>x.text).join('');
  console.log(JSON.stringify({stage:'claude_response',stopReason:data.stop_reason||'unknown',outputTokens:data.usage?.output_tokens??null,inputTokens:data.usage?.input_tokens??null,textLength:output?.length||0}));
  if(!output||data.stop_reason==='max_tokens')throw new Error('Incomplete editorial response: '+(data.stop_reason||'missing text'));
  return output;
 };
}
module.exports={createAutoClaudeProvider};
