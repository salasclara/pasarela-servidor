'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {currentSlot,runSlot}=require('../src/services/PasarelaViralScheduleV1');
test('Dallas winter and summer slots and no catch-up',()=>{
 assert.equal(currentSlot(new Date('2026-11-30T15:00:00Z')).format,'feed_photo');
 assert.equal(currentSlot(new Date('2026-07-01T20:10:00Z')).format,'feed_text');
 assert.equal(currentSlot(new Date('2026-11-30T15:15:00Z')),null);
});
test('legacy guard prevents any database or external side effects',async()=>{
 const r=await runSlot({now:new Date('2026-11-30T15:00:00Z'),enabled:true,legacyDisabled:false});
 assert.equal(r.status,'SCHEDULE_PREVIEW');assert.equal(r.published,false);
});

test('five Dallas daily slots in winter and summer',()=>{
 for(const [date,offset] of [['2026-12-01',6],['2026-07-01',5]]){
 for(const hour of [9,12,15,18,21]){const now=new Date(date+'T00:00:00Z');now.setUTCHours(hour+offset);const slot=currentSlot(now);assert.equal(slot.hour,hour);assert.equal(slot.format,[15,18].includes(hour)?'feed_text':'feed_photo');}
 }
});
