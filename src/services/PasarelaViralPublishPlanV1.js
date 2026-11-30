'use strict';
// Read-only selection of a fresh outbox item. No sending or state changes.
async function planNext(pool,{now=new Date(),pageId}={}){
 if(String(pageId)!=='160291140702239')return {status:'PAGE_MISMATCH',published:false};
 const result=await pool.query("SELECT key,theme,caption,created_at,octet_length(story) AS story_bytes,octet_length(feed) AS feed_bytes FROM pasarela_viral_outbox_v1 WHERE status='PREVIEW' AND feed IS NOT NULL AND created_at >= $1::timestamptz - interval '24 hours' AND created_at <= $1::timestamptz ORDER BY created_at DESC,key LIMIT 1",[now.toISOString()]);
 const item=result.rows[0];
 return {mode:'DRY_RUN',published:false,status:item?'PUBLISH_PLAN_READY':'NO_FRESH_PREVIEW',item:item||null,formats:item?['feed_photo','feed_text','story']:[],approvalRequired:true};
}
module.exports={planNext};
