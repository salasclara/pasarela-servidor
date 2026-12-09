'use strict';
const {CURRENT_EDITORIAL_EVIDENCE_SQL}=require('./PasarelaEditorialQualityV2');
// Read-only selection of a fresh outbox item. No sending or state changes.
async function planNext(pool,{now=new Date(),pageId}={}){
 if(String(pageId)!=='160291140702239')return {status:'PAGE_MISMATCH',published:false};
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS viral_evidence jsonb, ADD COLUMN IF NOT EXISTS photo_verified boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS visual_evidence jsonb');
 const result=await pool.query("SELECT key,theme,caption,created_at,octet_length(story) AS story_bytes,octet_length(feed) AS feed_bytes FROM pasarela_viral_outbox_v1 WHERE status='PREVIEW' AND feed IS NOT NULL AND photo_verified=true AND "+CURRENT_EDITORIAL_EVIDENCE_SQL+" AND visual_evidence->>'kind'='AI_EDITORIAL_V1' AND visual_evidence->>'approved'='true' AND (visual_evidence->>'score')::integer>=85 AND (( viral_evidence IS NOT NULL AND (viral_evidence->>'provider')='YouTube Data API' AND (viral_evidence->>'views')::bigint>=100000 AND (viral_evidence->>'viewsGrowth')::bigint>0 AND (viral_evidence->>'engagementGrowth')::bigint>0 AND (viral_evidence->>'publishedAt')::timestamptz>=now()-interval '48 hours' AND (viral_evidence->>'observedAt')::timestamptz>=now()-interval '24 hours' )"+(process.env.PASARELA_EDITORIAL_RESERVE_ENABLED==='yes'?" OR (viral_evidence IS NULL AND visual_evidence->>'editorialReserve'='true')":"")+") AND created_at >= $1::timestamptz - interval '24 hours' AND created_at <= $1::timestamptz ORDER BY (viral_evidence IS NOT NULL) DESC,created_at DESC,key LIMIT 1",[now.toISOString()]);
 const item=result.rows[0];
 return {mode:'DRY_RUN',published:false,status:item?'PUBLISH_PLAN_READY':'NO_FRESH_PREVIEW',item:item||null,formats:item?['feed_photo','story']:[],approvalRequired:true};
}
module.exports={planNext};
