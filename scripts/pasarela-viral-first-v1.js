'use strict';
const {discover}=require('../src/services/ViralFirstDiscoveryV1');
async function fetchText(url){
 const res=await fetch(url,{signal:AbortSignal.timeout(12000),redirect:'error',headers:{'User-Agent':'PasarelaEditorialRadar/1.0'}});
 if(!res.ok)throw Error('HTTP_'+res.status);
 const text=await res.text();if(text.length>4000000)throw Error('RESPONSE_TOO_LARGE');return text;
}
discover({fetchText}).then(r=>console.log(JSON.stringify(r,null,2))).catch(()=>{console.log(JSON.stringify({mode:'READ_ONLY',published:false,error:'DISCOVERY_FAILED'}));process.exitCode=1;});
