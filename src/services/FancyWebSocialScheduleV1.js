'use strict';
// Isolated web-first scheduler: disabled unless a separate Railway variable enables it.
// This module does not start a timer on import and does not modify existing schedules.
const {runBridge}=require('./FancyWebSocialBridgeV1');
const {checkPageToken}=require('../../scripts/fancy-facebook-token-check-v1');
const {createFancyDistributionStore}=require('./FancyDistributionStoreV1');
const {createFacebookLinkAdapter}=require('./FancyFacebookDistributorV1');
const {Pool}=require('pg');
const CONFIRM='PUBLICAR-ARTICULOS-APROBADOS-FANCY-V1';
function centralParts(date=new Date()){
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour12:false,
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(date);
  const d=Object.fromEntries(parts.filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
  return {day:d.year+'-'+d.month+'-'+d.day,hour:Number(d.hour)%24,minute:Number(d.minute)};
}
const SLOT_HOURS=[9,15,21];
function scheduledSlot(date=new Date()){
  const p=centralParts(date);
  if(!SLOT_HOURS.includes(p.hour)||p.minute<0||p.minute>=5)return null;
  return p.day+'T'+String(p.hour).padStart(2,'0')+':00';
}
function shouldRun(now,lastSlot){
  const slot=scheduledSlot(now);
  return Boolean(slot&&slot!==lastSlot);
}
async function scheduledCycle({env=process.env,fetchImpl=globalThis.fetch,PoolClass=Pool,
  tokenCheck=checkPageToken,bridge=runBridge}={}) {
  if(env.FANCY_WEB_SOCIAL_SCHEDULER_ENABLED!=='yes')return {skipped:'disabled'};
  const send=env.FANCY_WEB_SOCIAL_SEND_ENABLED==='yes';
  if(send&&env.FANCY_BRIDGE_CONFIRM!==CONFIRM)
    throw new Error('Social sending is locked: explicit confirmation missing');
  if(!env.DATABASE_URL)throw new Error('DATABASE_URL missing');
  if(!env.FANCY_BY_TOKEN)throw new Error('Fancy page token missing');
  // Do not stage or send anything if token belongs to a user/other page.
  const identity=await tokenCheck({token:env.FANCY_BY_TOKEN,fetchImpl});
  if(!identity.pageMatches)throw new Error('Fancy page token identity mismatch');
  const pool=new PoolClass({connectionString:env.DATABASE_URL,max:2});
  try{
    return await bridge({fetchImpl,store:createFancyDistributionStore(pool),
      adapter:createFacebookLinkAdapter({token:env.FANCY_BY_TOKEN,dryRun:false,fetchImpl}),
      dryRun:false,autoSend:send,limit:1});
  }finally{await pool.end();}
}
function startScheduler({env=process.env,now=()=>new Date(),schedule=setInterval,
  cycle=scheduledCycle,logger=console}={}){
  if(env.FANCY_WEB_SOCIAL_SCHEDULER_ENABLED!=='yes')
    return {enabled:false,stop:()=>{}};
  let lastSlot=null,running=false;
  const tick=async()=>{
    const t=now(),slot=scheduledSlot(t);
    if(running||!slot||slot===lastSlot)return;
    lastSlot=slot;running=true;
    try{const result=await cycle({env,slot});logger.info('[Fancy Web-Social] slot',slot,JSON.stringify(result));}
    catch(e){logger.error('[Fancy Web-Social] cycle failed:',e.message);}
    finally{running=false;}
  };
  const interval=schedule(()=>{void tick()},60*1000);
  return {enabled:true,tick,stop:()=>clearInterval(interval)};
}
module.exports={centralParts,scheduledSlot,shouldRun,scheduledCycle,startScheduler,CONFIRM};