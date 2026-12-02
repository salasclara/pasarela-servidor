'use strict';
// Fancy-only opt-in clock. Shared multi-page timers are untouched.
const {slotKey}=require('./FancySlotReservationPreviewV1');
const {routeFancySlot}=require('./FancyWebFirstScheduleRouterPreviewV1');
function startFancyWebFirstClock({env=process.env,pool,now=()=>new Date(),schedule=setInterval,
 clear=clearInterval,route=routeFancySlot,logger=console}={}){
 if(env.FANCY_WEB_FIRST_MODE!=='yes')return {enabled:false,stop(){}};
 let lastKey=null,running=false;
 const tick=async()=>{
  if(running)return;
  let date,key;try{date=now();key=slotKey(date);}catch(_){return;}
  if(key===lastKey)return;
  lastKey=key;running=true;
  try{const result=await route({env,pool,date,scheduledHour:Number(key.slice(-2))});logger.info('[Fancy Web-First] Slot:',result.state);}
  catch(_){logger.error('[Fancy Web-First] Slot skipped; review configuration and state');}
  finally{running=false;}
 };
 const timer=schedule(()=>{void tick();},60000);
 return {enabled:true,tick,stop(){clear(timer);}};
}
module.exports={startFancyWebFirstClock};

