'use strict';
const {fetchAutoEvidence}=require('../src/services/AutoOfficialEvidenceV1');
const {createAutoClaudeProvider}=require('../src/services/AutoClaudeProviderV1');
const {buildAutoEditorialDraft}=require('../src/services/AutoEditorialDraftV1');
const {createAutoPhotoProvider}=require('../src/services/AutoVisualPreviewV1');
const {renderAutoVisuals}=require('../src/services/AutoVisualRenderV1');
const fs=require('node:fs/promises');
const path=require('node:path');
let stage='preflight';
function step(name){stage=name;console.log(JSON.stringify({mode:'DRY_RUN',stage:name,published:false}));}
async function main(){
 if(process.env.AUTO_LIVE_PREVIEW!=='true')throw Error('Explicit AUTO_LIVE_PREVIEW=true required');
 if(!process.env.ANTHROPIC_API_KEY||!process.env.PEXELS_API_KEY)throw Error('Missing provider credentials');
 // Fail before billable provider calls unless persistent storage is mounted and writable.
 const mount='/data';
 const mountinfo=await fs.readFile('/proc/self/mountinfo','utf8');
 if(!mountinfo.split('\n').some(line=>line.split(' ')[4]===mount))throw Error('Required persistent volume /data is not mounted');
 const runId=process.env.AUTO_PREVIEW_RUN_ID||'';
 if(!/^[a-zA-Z0-9_-]{1,64}$/.test(runId))throw Error('Explicit AUTO_PREVIEW_RUN_ID required for one-shot preview');
 const out=path.join(mount,'auto-preview-'+runId);
 try{await fs.mkdir(out,{mode:0o700});}catch(e){if(e.code==='EEXIST'){console.log(JSON.stringify({mode:'DRY_RUN',status:'duplicate_run_blocked',runId,published:false}));return;}throw e;}
 const probe=path.join(out,'.write-check');
 await fs.writeFile(probe,'ok',{flag:'wx',mode:0o600});
 await fs.unlink(probe);
 console.log(JSON.stringify({mode:'DRY_RUN',storage:'verified',outputDirectory:out,published:false}));
 const topic='Cómo comparar primas con límites equivalentes';
 step('official_source');
 const evidence=await fetchAutoEvidence('https://www.tdi.texas.gov/Consumer/auto-insurance-shopping-guide.html');
 step('claude_editorial');
 const generate=createAutoClaudeProvider({apiKey:process.env.ANTHROPIC_API_KEY,enabled:true,fetchImpl:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(120000)})});
 const editorial=await buildAutoEditorialDraft({topic,sources:[evidence],generate});
 await fs.writeFile(path.join(out,'editorial-checkpoint.json'),JSON.stringify(editorial,null,2),{flag:'wx',mode:0o600});
 step('pexels_search');
 const findPhotos=createAutoPhotoProvider({apiKey:process.env.PEXELS_API_KEY,enabled:true});
 const photos=await findPhotos({query:'driver comparing car insurance documents'});
 const photo=photos.photos[0];
 if(!photo)throw Error('No eligible photograph');
 step('photo_download');
 const r=await fetch(photo.imageUrl,{redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok||!/^image\/(jpeg|png|webp)(;|$)/i.test(r.headers.get('content-type')||''))throw Error('Invalid photo response');
 const reader=r.body.getReader();const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>12000000)throw Error('Photo too large');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
 step('canvas_render');
 const visual=await renderAutoVisuals({headline:editorial.draft.es.title,brief:editorial.draft.visualBrief,photo,photoBuffer:Buffer.concat(chunks)});
 step('save_outputs');
 for(const item of visual.outputs)await fs.writeFile(path.join(out,item.type+'.png'),item.buffer,{flag:'wx'});
 await fs.writeFile(path.join(out,'draft.json'),JSON.stringify({mode:'DRY_RUN',published:false,topic,evidence:{url:evidence.url,retrievedAt:evidence.retrievedAt},editorial,photo,approvalRequired:true},null,2),{flag:'wx'});
 console.log(JSON.stringify({mode:'DRY_RUN',published:false,outputDirectory:out,approvalRequired:true}));
}
main().catch(e=>{console.error(JSON.stringify({mode:'DRY_RUN',stage,error:String(e.message).slice(0,200),published:false}));process.exitCode=1;});
