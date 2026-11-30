'use strict';
// One-time local read-only capability probe. No token storage, no publication.
const http=require('node:http');
const crypto=require('node:crypto');
const BASE='https://business-api.tiktok.com/open_mcp/tt-ads-mcp-organic-social';
const REDIRECT='http://127.0.0.1:8765/callback';
const SCOPE='discovery.search.words';
const allow=new Set(['discovery_search','discovery_search_recommend_get']);
function endpoint(value){const u=new URL(value);if(u.origin!=='https://business-api.tiktok.com'||!u.pathname.startsWith('/open_mcp/tt-ads-mcp-organic-social/oauth/')||u.username||u.password)throw Error('INVALID_ENDPOINT');return u.href;}
async function request(url,options={}){
 const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('HTTP_'+r.status);
 const raw=await r.text();
 if(raw.length>2000000)throw Error('RESPONSE_TOO_LARGE');
 try{return JSON.parse(raw);}catch{
 const data=raw.split('\n').filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trim());
 for(const line of data){try{const j=JSON.parse(line);if(j.result||j.error)return j;}catch{}}
 throw Error('INVALID_RESPONSE');
 }
}
async function main(){
 const m=await request(BASE+'/oauth/.well-known/openid-configuration');
 if(!m.scopes_supported?.includes(SCOPE)||!m.code_challenge_methods_supported?.includes('S256'))throw Error('REQUIRED_SCOPE_OR_PKCE_UNAVAILABLE');
 const registration=endpoint(m.registration_endpoint),authorization=endpoint(m.authorization_endpoint),tokenEndpoint=endpoint(m.token_endpoint);
 const verifier=crypto.randomBytes(48).toString('base64url'),state=crypto.randomBytes(32).toString('base64url');
 const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
 const reg=await request(registration,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_name:'Latina 768 Viral Intelligence Engine - capability probe',redirect_uris:[REDIRECT],token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code']})});
 if(!reg.client_id)throw Error('REGISTRATION_FAILED');
 const auth=new URL(authorization);auth.search=new URLSearchParams({response_type:'code',resource:BASE,client_id:reg.client_id,redirect_uri:REDIRECT,code_challenge:challenge,code_challenge_method:'S256',scope:SCOPE,state});
 let server;
 const code=await new Promise((resolve,reject)=>{
 let timer;
 const stop=()=>{clearTimeout(timer);server.close();};
 server=http.createServer((req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
 const u=new URL(req.url,REDIRECT);
 if(req.method!=='GET'||u.pathname!=='/callback'||u.searchParams.get('state')!==state){res.writeHead(400);res.end('Invalid callback');return;}
 if(u.searchParams.has('error')||!u.searchParams.get('code')){res.end('Authorization not completed.');stop();reject(Error('CONSENT_FAILED'));return;}
 res.end('Authorization received. Close this tab. Return to PowerShell.');stop();resolve(u.searchParams.get('code'));
 });
 server.on('error',()=>{clearTimeout(timer);reject(Error('LOCAL_CALLBACK_FAILED'));});
 server.listen(8765,'127.0.0.1',()=>{console.log('Open the following URL in your own browser. Review permissions before approving; do not share the callback URL.');console.log(auth.href);timer=setTimeout(()=>{stop();reject(Error('CONSENT_TIMEOUT'));},300000);});
 });
 const tokens=await request(tokenEndpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:REDIRECT,client_id:reg.client_id})});
 if(!tokens.access_token)throw Error('TOKEN_EXCHANGE_FAILED');
 const granted=String(tokens.scope||'').split(/\s+/);
 if(!granted.includes(SCOPE))throw Error('DISCOVERY_SCOPE_NOT_CONFIRMED');
 // Explicit export for operator transfer into a Railway secret, never stdout or repository.
 if(process.argv.includes('--copy-railway-secret')){
  if(!tokens.refresh_token)throw Error('REFRESH_TOKEN_MISSING');
  if(process.platform!=='win32')throw Error('WINDOWS_CLIPBOARD_REQUIRED');
  const {spawnSync}=require('node:child_process');
  const bundle=JSON.stringify({clientId:reg.client_id,refreshToken:tokens.refresh_token,tokenEndpoint,scope:tokens.scope});
  const copied=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','$v=[Console]::In.ReadToEnd(); Set-Clipboard -Value $v'],{input:bundle,encoding:'utf8',windowsHide:true});
  if(copied.status!==0)throw Error('CLIPBOARD_COPY_FAILED');
  console.log(JSON.stringify({railwaySecretCopied:true,variable:'TIKTOK_MCP_BOOTSTRAP',warning:'Paste only into the Railway secret variable, then clear clipboard. Never paste into chat.'}));
  return;
 }
 const rpc=async(method,params,id)=>request(BASE,{method:'POST',headers:{Authorization:'Bearer '+tokens.access_token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
 const result=await rpc('tools/list',{},1);
 if(!Array.isArray(result.result?.tools))throw Error('TOOLS_LIST_FAILED');
 const tools=result.result.tools.filter(t=>allow.has(t.name)).map(t=>({name:t.name,description:t.description,inputSchema:t.inputSchema,readOnly:t.annotations?.readOnlyHint===true}));
 const available=new Set(tools.map(t=>t.name));
 const queries=[{name:'discovery_search',arguments:{is_personalized:false}},{name:'discovery_search_recommend_get',arguments:{query:'fashion',is_personalized:false}},{name:'discovery_search_recommend_get',arguments:{query:'Miss Universe',is_personalized:false}},{name:'discovery_search_recommend_get',arguments:{query:'celebrity red carpet',is_personalized:false}}];
 const results=[];
 for(const [index,q] of queries.entries()){
 if(!available.has(q.name))continue;
 try{
 const response=await rpc('tools/call',q,index+2);
 const result=response.result;
 // Only print discovery payloads; redact credential-like fields recursively.
 const scrub=(v)=>Array.isArray(v)?v.map(scrub):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([k])=>!/(token|secret|authorization|cookie|credential)/i.test(k)).map(([k,x])=>[k,scrub(x)])):typeof v==='string'?v.replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/gi,'[REDACTED]'):v;
 const data=result?.structuredContent??result?.content??null;
 const safe=JSON.stringify(scrub(data));
 results.push({query:q.arguments.query??'general_trends',ok:!!result&&!result.isError&&!response.error,data:safe?.length<=30000?JSON.parse(safe):null,truncated:(safe?.length??0)>30000});
 }catch(e){results.push({query:q.arguments.query??'general_trends',ok:false,reason:/^HTTP_\d{3}$/.test(String(e.message))?e.message:'TOOL_CALL_FAILED'});}
 }
 console.log(JSON.stringify({mode:'READ_ONLY',published:false,discoveryScope:true,extraScopesGranted:granted.filter(x=>x&&x!==SCOPE).length,tools,results,tokenPersisted:false},null,2));
}
main().catch(e=>{const msg=String(e?.message||'');console.log(JSON.stringify({ok:false,reason:/^[A-Z_0-9]+$/.test(msg)?msg:'PROBE_FAILED',published:false}));process.exitCode=1;});
