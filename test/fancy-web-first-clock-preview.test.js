'use strict';
const assert=require('node:assert/strict');
const {startFancyWebFirstClock}=require('../src/services/FancyWebFirstClockPreviewV1');
async function main(){
 let clock=new Date('2026-11-18T15:05:00Z'),calls=[],timers=0;
 const logger={info(){},error(){}};
 const opts={env:{FANCY_WEB_FIRST_MODE:'yes'},pool:{},now:()=>clock,schedule:()=>{timers++;return 1;},clear(){},logger,route:async({scheduledHour})=>{calls.push(scheduledHour);return {state:'no_candidate'};}};
 assert.equal(startFancyWebFirstClock({...opts,env:{}}).enabled,false);assert.equal(timers,0);
 const c=startFancyWebFirstClock(opts);await c.tick();await c.tick();assert.deepEqual(calls,[9]);
 clock=new Date('2026-11-18T21:05:00Z');await c.tick();assert.deepEqual(calls,[9,15]);
 clock=new Date('2026-07-18T14:05:00Z');await c.tick();assert.deepEqual(calls,[9,15,9]);
 clock=new Date('2026-11-18T16:05:00Z');await c.tick();assert.deepEqual(calls,[9,15,9]);
 c.stop();console.log('Reloj web-first: ventanas y horario estacional verificados');
}
main().catch(e=>{console.error(e);process.exitCode=1});

