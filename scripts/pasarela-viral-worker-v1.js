'use strict';
// Dedicated long-lived worker; discovery and release run sequentially.
const {spawn}=require('node:child_process');
const {currentSlot}=require('../src/services/PasarelaViralScheduleV1');
const {preparationSlot}=require('../src/services/PasarelaProductionBudgetV1');
let busy=false,lastDiscovery=0,lastPreparationSlot=null,lastAnalytics=0,lastSlot=null,lastEmptyCheck=0,stopping=false,child=null,diagnosticChecked=false;
function run(script,timeout){
 return new Promise(resolve=>{
 child=spawn(process.execPath,[require('node:path').join(__dirname,script)],{stdio:['ignore','inherit','inherit']});
 const timer=setTimeout(()=>child?.kill('SIGKILL'),timeout);
 child.once('error',()=>{clearTimeout(timer);child=null;resolve(null);});
 child.once('exit',code=>{clearTimeout(timer);child=null;resolve(code);});
 });
}
async function tick(){
 if(busy||stopping)return;busy=true;
 try{
 if(!diagnosticChecked){diagnosticChecked=true;await run('pasarela-isolated-image-pilot-v1.js',5*60*1000);if(!stopping)await run('pasarela-stored-image-review-v1.js',3*60*1000);if(!stopping)await run('pasarela-layout-refresh-v2.js',2*60*1000);if(!stopping)await run('pasarela-quality-calibration-v2.js',2*60*1000);}
 if(stopping)return;
 const active=currentSlot();
 if(active&&active.id!==lastSlot&&!stopping&&Date.now()-lastEmptyCheck>=60000){
 lastSlot=active.id;
 const result=await run('pasarela-viral-scheduled-release-v1.js',3*60*1000);
 // Only retry an explicitly empty selection; unknown outcomes and reserved slots are never retried.
 if(result===75){lastSlot=null;lastEmptyCheck=Date.now();}
 }
 // Keep the publishing window free of potentially slow discovery/API calls.
 const prep=preparationSlot();
 if(!currentSlot()&&!stopping&&(Date.now()-lastDiscovery>=30*60*1000||(prep&&prep.id!==lastPreparationSlot))){lastDiscovery=Date.now();if(prep)lastPreparationSlot=prep.id;console.log(JSON.stringify({status:'DISCOVERY_STARTED',preparationSlot:prep?.id??null}));await run('pasarela-viral-first-v1.js',8*60*1000);}
 // Analytics runs only well outside publishing windows; each scan is bounded and read-only.
 const minute=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',minute:'2-digit'}).format(new Date()));
 if(!currentSlot()&&!stopping&&minute>=15&&minute<45&&process.env.PASARELA_FACEBOOK_ANALYTICS_ENABLED==='yes'&&Date.now()-lastAnalytics>=60*60*1000){lastAnalytics=Date.now();await run('pasarela-facebook-analytics-v1.js',3*60*1000);}
 }finally{busy=false;}
}
let stopPreview=null;
{
 try{stopPreview=require('../src/services/PasarelaPrivatePreviewV2').startPrivatePreview({port:8080});}catch{console.log(JSON.stringify({status:'PRIVATE_PREVIEW_START_FAILED'}));}
}
const timer=setInterval(()=>{tick().catch(()=>console.log('VIRAL_WORKER_TICK_FAILED'));},30000);
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{stopping=true;clearInterval(timer);if(stopPreview)stopPreview();if(child)child.kill('SIGTERM');});
console.log(JSON.stringify({status:'VIRAL_WORKER_STARTED',discoveryEveryMinutes:30,timezone:'America/Chicago',liveEnabled:process.env.PASARELA_VIRAL_PUBLISH_ENABLED==='yes'&&process.env.PASARELA_LEGACY_DISABLED_CONFIRMED==='yes'&&process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes'}));
tick().catch(()=>console.log('VIRAL_WORKER_TICK_FAILED'));
