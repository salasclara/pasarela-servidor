'use strict';
// Staging-only renewable TikTok discovery. Requires private PostgreSQL storage.
const BASE='https://business-api.tiktok.com/open_mcp/tt-ads-mcp-organic-social';
const SCOPE='discovery.search.words';
function endpoint(s){const u=new URL(s);if(u.origin!=='https://business-api.tiktok.com'||!u.pathname.startsWith('/open_mcp/tt-ads-mcp-organic-social/oauth/')||u.username||u.password||u.hash)throw Error('INVALID_TOKEN_ENDPOINT');return u.href;}
async function request(url,options){const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('HTTP_'+r.status);const raw=await r.text();if(raw.length>2000000)throw Error('RESPONSE_TOO_LARGE');try{return JSON.parse(raw);}catch{for(const line of raw.split('\n').filter(x=>x.startsWith('data:'))){try{const j=JSON.parse(line.slice(5));if(j.result||j.error)return j;}catch{}}throw Error('INVALID_RESPONSE');}}
function validate(b){if(!b?.clientId||!b.refreshToken||!String(b.scope).split(/\s+/).includes(SCOPE))throw Error('INVALID_BOOTSTRAP');endpoint(b.tokenEndpoint);return b;}
async function acquire({pool,bootstrap}){
 const c=await pool.connect();let locked=false;
 try{
 await c.query('SELECT pg_advisory_lock(7682026)');locked=true;
 await c.query('CREATE TABLE IF NOT EXISTS tiktok_mcp_private_v1 (id integer PRIMARY KEY CHECK (id=1), credential jsonb NOT NULL)');
 const row=(await c.query('SELECT credential FROM tiktok_mcp_private_v1 WHERE id=1')).rows[0];
 const b=validate(row?.credential||JSON.parse(bootstrap||'null'));
 if(b.accessToken&&Number(b.expiresAt)>Date.now()+300000)return b.accessToken;
 const t=await request(endpoint(b.tokenEndpoint),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:b.refreshToken,client_id:b.clientId})});
 if(!t.access_token)throw Error('REFRESH_FAILED');
 const next=validate({...b,refreshToken:t.refresh_token||b.refreshToken,accessToken:t.access_token,scope:t.scope||b.scope,expiresAt:Date.now()+Math.max(0,Number(t.expires_in)||0)*1000});
 await c.query('INSERT INTO tiktok_mcp_private_v1(id,credential) VALUES(1,$1::jsonb) ON CONFLICT(id) DO UPDATE SET credential=EXCLUDED.credential',[JSON.stringify(next)]);
 return next.accessToken;
 }finally{try{if(locked)await c.query('SELECT pg_advisory_unlock(7682026)');}finally{c.release();}}
}
async function collect({pool,bootstrap,queries=['fashion','Miss Universe','celebrity red carpet']}){
 const token=await acquire({pool,bootstrap});
 const calls=[{query:'general_trends',name:'discovery_search',arguments:{is_personalized:false}},...queries.map(query=>({query,name:'discovery_search_recommend_get',arguments:{query,is_personalized:false}}))];
 const results=[];
 for(const [i,q] of calls.entries()){
 try{const r=await request(BASE,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:i+1,method:'tools/call',params:{name:q.name,arguments:q.arguments}})});
 let d=r.result?.structuredContent??r.result?.content;
 if(Array.isArray(d))d=JSON.parse(d.find(x=>x.type==='text')?.text||'null');
 const keywords=d?.data?.search_keywords;
 const ok=!r.error&&!r.result?.isError&&d?.code===0&&Array.isArray(keywords);
 results.push({query:q.query,ok,truncated:false,data:ok?{code:0,data:{search_keywords:keywords.filter(x=>typeof x==='string'&&x.length<=255).slice(0,20)}}:null});
 }catch{results.push({query:q.query,ok:false,data:null});}
 }
 return {observedAt:new Date().toISOString(),results};
}
module.exports={collect};
