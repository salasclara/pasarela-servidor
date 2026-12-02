'use strict';
// Persistent at-most-once reservation for future publishers. Never sends to Facebook.
// Uncertain outcomes require manual reconciliation, never automatic retry.
async function init(pool){
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_viral_outbox_v1 (key text PRIMARY KEY, theme text NOT NULL, caption text NOT NULL, story bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'PREVIEW', external_id text)");
}
async function stage(pool,preview){
 await init(pool);
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS feed bytea');
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS viral_evidence jsonb, ADD COLUMN IF NOT EXISTS photo_verified boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS visual_evidence jsonb');
 const results=[];
 for(const item of preview.items||[]){
 if(item.status!=='PREVIEW_READY'||item.published!==false||!item.story?.buffer||!item.feed?.buffer)continue;
 const r=await pool.query("INSERT INTO pasarela_viral_outbox_v1(key,theme,caption,story,feed,viral_evidence,photo_verified,visual_evidence) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb) ON CONFLICT(key) DO UPDATE SET feed=EXCLUDED.feed,viral_evidence=EXCLUDED.viral_evidence,photo_verified=EXCLUDED.photo_verified,visual_evidence=EXCLUDED.visual_evidence WHERE pasarela_viral_outbox_v1.feed IS NULL AND pasarela_viral_outbox_v1.status='PREVIEW' AND pasarela_viral_outbox_v1.caption=EXCLUDED.caption RETURNING key",[item.key,item.theme,item.caption,item.story.buffer,item.feed.buffer,item.viralEvidence?JSON.stringify(item.viralEvidence):null,item.feed.rights==='AI_EDITORIAL_V1'&&item.visualEvidence?.approved===true&&item.visualEvidence?.score>=85,item.visualEvidence?JSON.stringify(item.visualEvidence):null]);
 results.push({key:item.key,theme:item.theme,status:r.rowCount?'STAGED_PREVIEW':'ALREADY_STAGED',published:false});
 }
 return results;
}
module.exports={stage};
