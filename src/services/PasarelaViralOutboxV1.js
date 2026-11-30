'use strict';
// Persistent at-most-once reservation for future publishers. Never sends to Facebook.
// Uncertain outcomes require manual reconciliation, never automatic retry.
async function init(pool){
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_viral_outbox_v1 (key text PRIMARY KEY, theme text NOT NULL, caption text NOT NULL, story bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'PREVIEW', external_id text)");
}
async function stage(pool,preview){
 await init(pool);
 const results=[];
 for(const item of preview.items||[]){
 if(item.status!=='PREVIEW_READY'||item.published!==false||!item.story?.buffer)continue;
 const r=await pool.query("INSERT INTO pasarela_viral_outbox_v1(key,theme,caption,story) VALUES($1,$2,$3,$4) ON CONFLICT(key) DO NOTHING RETURNING key",[item.key,item.theme,item.caption,item.story.buffer]);
 results.push({key:item.key,theme:item.theme,status:r.rowCount?'STAGED_PREVIEW':'ALREADY_STAGED',published:false});
 }
 return results;
}
module.exports={stage};
