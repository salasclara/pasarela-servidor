'use strict';
const {discover}=require('../src/services/ViralFirstDiscoveryV1');
async function fetchText(url){
 const allowed=new Set(['news.google.com','trends.google.com']);
 let current=new URL(url);
 for(let i=0;i<5;i++){
 if(current.protocol!=='https:'||!allowed.has(current.hostname)||current.username||current.password||current.port)throw Error('REDIRECT_BLOCKED');
 const res=await fetch(current,{signal:AbortSignal.timeout(12000),redirect:'manual',headers:{'User-Agent':'Mozilla/5.0 (compatible; PasarelaEditorialRadar/1.0)','Accept':'application/rss+xml, application/xml, text/xml'}});
 if([301,302,303,307,308].includes(res.status)){
 const location=res.headers.get('location');if(!location)throw Error('REDIRECT_BLOCKED');
 current=new URL(location,current);await res.body?.cancel();continue;
 }
 if(!res.ok)throw Error('HTTP_'+res.status);
 const text=await res.text();if(text.length>4000000)throw Error('RESPONSE_TOO_LARGE');return text;
 }
 throw Error('REDIRECT_BLOCKED');
}
discover({fetchText}).then(r=>console.log(JSON.stringify(r,null,2))).catch(()=>{console.log(JSON.stringify({mode:'READ_ONLY',published:false,error:'DISCOVERY_FAILED'}));process.exitCode=1;});
