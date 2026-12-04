'use strict';
const assert=require('node:assert/strict');
const {centralParts,scheduledSlot,shouldRun,scheduledCycle,startScheduler,CONFIRM}=require('../src/services/FancyWebSocialScheduleV1');
const t=s=>new Date(s);
async function main(){
  // Chicago/Central time handles both daylight and standard time.
  assert.deepEqual(centralParts(t('2026-11-12T15:00:00Z')),
    {day:'2026-11-12',hour:9,minute:0});
  assert.deepEqual(centralParts(t('2026-11-12T21:00:00Z')),
    {day:'2026-11-12',hour:15,minute:0});
  assert.deepEqual(centralParts(t('2026-11-13T03:00:00Z')),
    {day:'2026-11-12',hour:21,minute:0});
  assert.equal(centralParts(t('2026-07-12T14:00:00Z')).hour,9);
  assert.equal(centralParts(t('2026-07-12T20:00:00Z')).hour,15);
  assert.equal(centralParts(t('2026-07-13T02:00:00Z')).hour,21);
  assert.equal(scheduledSlot(t('2026-11-12T15:04:00Z')),'2026-11-12T09:00');
  assert.equal(scheduledSlot(t('2026-11-12T15:05:00Z')),null);
  assert.equal(scheduledSlot(t('2026-11-12T21:00:00Z')),'2026-11-12T15:00');
  assert.equal(scheduledSlot(t('2026-11-13T03:00:00Z')),'2026-11-12T21:00');
  assert.equal(shouldRun(t('2026-11-12T15:00:00Z'),null),true);
  assert.equal(shouldRun(t('2026-11-12T15:01:00Z'),'2026-11-12T09:00'),false);
  assert.equal(shouldRun(t('2026-11-12T21:00:00Z'),'2026-11-12T09:00'),true);
  assert.equal(shouldRun(t('2026-11-12T21:00:00Z'),'2026-11-12T15:00'),false);

  let called=[];
  let now=t('2026-11-12T15:00:00Z');
  const env={FANCY_WEB_SOCIAL_SCHEDULER_ENABLED:'yes'};
  const logger={info:()=>{},error:e=>{throw new Error(e)}};
  const s=startScheduler({env,now:()=>now,schedule:()=>123,
    cycle:async({slot})=>{called.push(slot);return {processed:0};},logger});
  assert.equal(s.enabled,true);
  await s.tick();await s.tick();
  now=t('2026-11-12T21:00:00Z');await s.tick();
  now=t('2026-11-13T03:00:00Z');await s.tick();
  assert.deepEqual(called,['2026-11-12T09:00','2026-11-12T15:00','2026-11-12T21:00']);
  assert.equal(startScheduler({env:{}}).enabled,false);
  assert.deepEqual(await scheduledCycle({env:{}}),{skipped:'disabled'});
  await assert.rejects(scheduledCycle({env:{...env,FANCY_WEB_SOCIAL_SEND_ENABLED:'yes'}}),/confirmation/);
  await assert.rejects(scheduledCycle({env:{...env,DATABASE_URL:'fake'}}),/page token missing/);

  let opened=0,closed=0,bridgeCalls=0,sendArg=null,limitArg=null;
  class MockPool{
    constructor(){opened++;}
    async query(){return {rows:[]};}
    async end(){closed++;}
  }
  const tokenCheck=async()=>({pageMatches:true});
  const bridge=async opts=>{bridgeCalls++;sendArg=opts.autoSend;limitArg=opts.limit;return {mode:'LIVE_STAGE',processed:0};};
  const stageEnv={...env,DATABASE_URL:'fake',FANCY_BY_TOKEN:'fake'};
  await scheduledCycle({env:stageEnv,PoolClass:MockPool,tokenCheck,bridge});
  assert.equal(sendArg,false);assert.equal(bridgeCalls,1);assert.equal(limitArg,1);
  assert.equal(opened,1);assert.equal(closed,1);
  await assert.rejects(scheduledCycle({env:stageEnv,PoolClass:MockPool,
    tokenCheck:async()=>({pageMatches:false}),bridge}),/identity mismatch/);
  assert.equal(opened,1,'mismatched tokens never connect to DB');
  await scheduledCycle({env:{...stageEnv,FANCY_WEB_SOCIAL_SEND_ENABLED:'yes',
    FANCY_BRIDGE_CONFIRM:CONFIRM},PoolClass:MockPool,tokenCheck,bridge});
  assert.equal(sendArg,true);
  console.log('Fancy three-slot Chicago scheduler gates passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
