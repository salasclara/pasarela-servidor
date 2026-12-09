'use strict';
const {CURRENT_EDITORIAL_EVIDENCE_SQL}=require('./PasarelaEditorialQualityV2');
// Dallas local-time slots, persistent slot reservation, no catch-up after window.
function currentSlot(now=new Date()){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
 const hour=Number(parts.hour),minute=Number(parts.minute);
 if(![9,12,15,18,21].includes(hour)||minute>=15)return null;
 return {id:parts.year+'-'+parts.month+'-'+parts.day+':'+hour,hour,format:'feed_photo'};
}
async function runSlot({pool,now=new Date(),enabled=false,legacyDisabled=false,pageId,token,publish}){
 const slot=currentSlot(now);
 if(!slot)return {status:'OUTSIDE_WINDOW',published:false};
 if(!enabled||!legacyDisabled)return {status:'SCHEDULE_PREVIEW',slot,published:false};
 if(String(pageId)!=='160291140702239'||!token)throw Error('CONFIG_MISMATCH');
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_viral_slots_v1 (id text PRIMARY KEY, status text NOT NULL, item_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())");
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS viral_evidence jsonb, ADD COLUMN IF NOT EXISTS photo_verified boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS visual_evidence jsonb');
 const chosen=await pool.query("SELECT key FROM pasarela_viral_outbox_v1 WHERE status='PREVIEW' AND feed IS NOT NULL AND photo_verified=true AND "+CURRENT_EDITORIAL_EVIDENCE_SQL+" AND visual_evidence->>'kind'='AI_EDITORIAL_V1' AND visual_evidence->>'approved'='true' AND (visual_evidence->>'score')::integer>=85 AND (( viral_evidence IS NOT NULL AND (viral_evidence->>'provider')='YouTube Data API' AND (viral_evidence->>'views')::bigint>=100000 AND (viral_evidence->>'viewsGrowth')::bigint>0 AND (viral_evidence->>'engagementGrowth')::bigint>0 AND (viral_evidence->>'publishedAt')::timestamptz>=now()-interval '48 hours' AND (viral_evidence->>'observedAt')::timestamptz>=now()-interval '24 hours' )"+(process.env.PASARELA_EDITORIAL_RESERVE_ENABLED==='yes'?" OR (viral_evidence IS NULL AND visual_evidence->>'editorialReserve'='true')":"")+") AND created_at >= now()-interval '24 hours' AND created_at <= now() ORDER BY (viral_evidence IS NOT NULL) DESC,created_at DESC,key LIMIT 1");
 if(!chosen.rows[0])return {status:'NO_QUALIFIED_VIRAL_PHOTO',slot,published:false};
 const key=chosen.rows[0].key;
 const reserved=await pool.query("INSERT INTO pasarela_viral_slots_v1(id,status,item_key) VALUES($1,'RESERVED',$2) ON CONFLICT DO NOTHING RETURNING id",[slot.id,key]);
 if(!reserved.rowCount)return {status:'SLOT_ALREADY_RESERVED',slot,published:false};
 let result;
 try{result=await publish({pool,key,format:slot.format,token,pageId,enabled:true});}catch{result={status:'RECONCILE_REQUIRED',published:null};}
 await pool.query('UPDATE pasarela_viral_slots_v1 SET status=$2 WHERE id=$1',[slot.id,result.status]);
 return {...result,slot};
}
module.exports={currentSlot,runSlot};
