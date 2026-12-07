'use strict';
const {allowedSource}=require('./AutoRadarPreviewV1');
// Fetch only explicitly allowed official pages; no redirects, no scheduler.
async function fetchAutoEvidence(url,{fetchImpl=globalThis.fetch}={}){
 const approved=allowedSource(url);
 if(!approved)throw new Error('Disallowed source');
 const r=await fetchImpl(approved,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{accept:'text/html,text/plain'}});
 if(!r.ok)throw new Error('Source HTTP '+r.status);
 if(!/^(text\/html|text\/plain)(;|$)/i.test(r.headers.get('content-type')||''))throw new Error('Unsupported evidence format');
 const reader=r.body.getReader();const decoder=new TextDecoder();let bytes=0,html='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>1000000)throw new Error('Source too large');html+=decoder.decode(value,{stream:true});}html+=decoder.decode();}finally{await reader.cancel().catch(()=>{});}
 const excerpt=html.replace(/<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,6000);
 if(excerpt.length<100)throw new Error('Insufficient evidence');
 return {url:approved,excerpt,retrievedAt:new Date().toISOString(),status:'needs_editorial_verification'};
}
module.exports={fetchAutoEvidence};
