'use strict';
const {fetchAutoEvidence}=require('../src/services/AutoOfficialEvidenceV1');
const {createAutoClaudeProvider}=require('../src/services/AutoClaudeProviderV1');
const {buildAutoEditorialDraft}=require('../src/services/AutoEditorialDraftV1');
const {createAutoPhotoProvider}=require('../src/services/AutoVisualPreviewV1');
const {renderAutoVisuals}=require('../src/services/AutoVisualRenderV1');
const fs=require('node:fs/promises');
const path=require('node:path');
async function main(){
 if(process.env.AUTO_LIVE_PREVIEW!=='true')throw Error('Explicit AUTO_LIVE_PREVIEW=true required');
 if(!process.env.ANTHROPIC_API_KEY||!process.env.PEXELS_API_KEY)throw Error('Missing provider credentials');
 // Fail before billable provider calls unless persistent storage is mounted and writable.
 const mount='/data';
 const mountinfo=await fs.readFile('/proc/self/mountinfo','utf8');
 if(!mountinfo.split('\n').some(line=>line.split(' ')[4]===mount))throw Error('Required persistent volume /data is not mounted');
 const out=await fs.mkdtemp(path.join(mount,'auto-preview-'));
 const probe=path.join(out,'.write-check');
 await fs.writeFile(probe,'ok',{flag:'wx',mode:0o600});
 await fs.unlink(probe);
 console.log(JSON.stringify({mode:'DRY_RUN',storage:'verified',outputDirectory:out,published:false}));
 const topic='Cómo comparar primas con límites equivalentes';
 const evidence=await fetchAutoEvidence('https://www.tdi.texas.gov/Consumer/auto-insurance-shopping-guide.html');
 const generate=createAutoClaudeProvider({apiKey:process.env.ANTHROPIC_API_KEY,enabled:true});
 const editorial=await buildAutoEditorialDraft({topic,sources:[evidence],generate});
 const findPhotos=createAutoPhotoProvider({apiKey:process.env.PEXELS_API_KEY,enabled:true});
 const photos=await findPhotos({query:'driver comparing car insurance documents'});
 const photo=photos.photos[0];
 if(!photo)throw Error('No eligible photograph');
 const r=await fetch(photo.imageUrl,{redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok||!/^image\/(jpeg|png|webp)(;|$)/i.test(r.headers.get('content-type')||''))throw Error('Invalid photo response');
 const reader=r.body.getReader();const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>12000000)throw Error('Photo too large');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
 const visual=await renderAutoVisuals({headline:editorial.draft.es.title,brief:editorial.draft.visualBrief,photo,photoBuffer:Buffer.concat(chunks)});
 for(const item of visual.outputs)await fs.writeFile(path.join(out,item.type+'.png'),item.buffer,{flag:'wx'});
 await fs.writeFile(path.join(out,'draft.json'),JSON.stringify({mode:'DRY_RUN',published:false,topic,evidence:{url:evidence.url,retrievedAt:evidence.retrievedAt},editorial,photo,approvalRequired:true},null,2),{flag:'wx'});
 console.log(JSON.stringify({mode:'DRY_RUN',published:false,outputDirectory:out,approvalRequired:true}));
}
main().catch(e=>{console.error('Auto preview failed:',e.message);process.exitCode=1;});
