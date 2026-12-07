'use strict';
// Read only the completed Auto preview. No network, writes or provider imports.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const dir='/data/auto-preview-preview-004';
function read(name,max){
 const p=path.join(dir,name);const st=fs.lstatSync(p);
 if(!st.isFile()||st.size<1||st.size>max||fs.realpathSync(p)!==p)throw Error('Invalid file: '+name);
 return fs.readFileSync(p);
}
try{
 if(process.env.AUTO_LIVE_PREVIEW!=='false')throw Error('Recovery requires AUTO_LIVE_PREVIEW=false');
 const raw=read('draft.json',65536);const d=JSON.parse(raw);
 if(d.mode!=='DRY_RUN'||d.published!==false||d.approvalRequired!==true)throw Error('Unexpected draft state');
 const images=['feed.png','story.png'].map((name,i)=>{
  const b=read(name,20000000);
  if(b.length<33||!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||b.toString('ascii',12,16)!=='IHDR'||b.readUInt32BE(16)!==1080||b.readUInt32BE(20)!==[1350,1920][i])throw Error('Unexpected PNG: '+name);
  return {name,bytes:b.length,width:b.readUInt32BE(16),height:b.readUInt32BE(20),sha256:crypto.createHash('sha256').update(b).digest('hex')};
 });
 const parts={};
 for(const l of ['es','en']){
  const v=d.editorial?.draft?.[l];if(!v)throw Error('Missing language');
  parts[l]={};for(const k of ['title','article','facebook','instagram']){
   if(typeof v[k]!=='string'||!v[k].trim()||v[k].length>5000)throw Error('Invalid editorial field');
   parts[l][k]=v[k];
  }
 }
 console.log(JSON.stringify({tag:'AUTO_RECOVERY_V1',status:'verified',run:'preview-004',source:d.evidence?.url,images,published:false}));
 for(const l of ['es','en'])for(const k of ['title','article','facebook','instagram']){
  const val=parts[l][k];
  for(let i=0;i<val.length;i+=500)console.log(JSON.stringify({tag:'AUTO_RECOVERY_V1',language:l,field:k,offset:i,text:val.slice(i,i+500)}));
 }
}catch(e){console.error(JSON.stringify({tag:'AUTO_RECOVERY_V1',status:'failed',error:e.message}));process.exitCode=1;}
