'use strict';
// Read-only aggregated Facebook measurements. No personal data, no publishing, no paid AI.
const PAGE='160291140702239';
const METRICS=['post_media_view','post_total_media_view_unique'];
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
function extractMetrics(post,insights){
 const result={reactions:count(post?.reactions?.summary?.total_count),comments:count(post?.comments?.summary?.total_count),shares:count(post?.shares?.count),mediaViews:null,uniqueMediaViewers:null};
 for(const m of insights?.data||[]){if(m.period!=='lifetime')continue;const v=count(m.values?.at(-1)?.value);if(m.name===METRICS[0])result.mediaViews=v;if(m.name===METRICS[1])result.uniqueMediaViewers=v;}
 return result;
}
async function collect({pool,env=process.env,fetcher=fetch,now=new Date()}={}){
 if(env.PASARELA_FACEBOOK_ANALYTICS_ENABLED!=='yes')return {status:'ANALYTICS_DISABLED'};
 const token=env.FACEBOOK_PAGE_TOKEN;
 if(!pool||!token||String(env.FACEBOOK_PAGE_ID)!==PAGE)return {status:'ANALYTICS_CONFIG_MISMATCH'};
 async function get(path){
 try{const r=await fetcher('https://graph.facebook.com/v26.0/'+path,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});const data=await r.json();return r.ok&&!data.error?{data}:{error:'META_HTTP_'+r.status+(Number.isInteger(data?.error?.code)?'_CODE_'+data.error.code:'')};}catch{return {error:'META_READ_FAILED'};}
 }
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_facebook_analytics_v1 (item_key text NOT NULL,bucket bigint NOT NULL,observed_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL,metrics jsonb,PRIMARY KEY(item_key,bucket))");
 const who=await get('me?fields=id');
 if(String(who.data?.id)!==PAGE)return {status:who.error||'ANALYTICS_PAGE_MISMATCH'};
 const bucket=Math.floor(now.getTime()/21600000);
 const items=(await pool.query("SELECT o.key,o.external_id FROM pasarela_viral_outbox_v1 o WHERE o.status='PUBLISHED' AND o.external_id IS NOT NULL AND o.created_at>=now()-interval '30 days' AND NOT EXISTS(SELECT 1 FROM pasarela_facebook_analytics_v1 a WHERE a.item_key=o.key AND a.bucket=$1) ORDER BY (SELECT max(a.observed_at) FROM pasarela_facebook_analytics_v1 a WHERE a.item_key=o.key) ASC NULLS FIRST,o.created_at DESC LIMIT 4",[bucket])).rows;
 let complete=0,partial=0;
 for(const item of items){
 if(!/^[0-9]+(?:_[0-9]+)?$/.test(item.external_id))continue;
 const claim=await pool.query("INSERT INTO pasarela_facebook_analytics_v1(item_key,bucket,status) VALUES($1,$2,'READ_RESERVED') ON CONFLICT DO NOTHING RETURNING item_key",[item.key,bucket]);
 if(!claim.rowCount)continue;
 const id=item.external_id;
 const fields='reactions.limit(0).summary(true),comments.limit(0).summary(true),shares';
 const post=await get(id+'?fields='+encodeURIComponent(fields));
 const insight=await get(id+'/insights?metric='+METRICS.join(',')+'&period=lifetime');
 const metrics=extractMetrics(post.data,insight.data);
 const status=Object.values(metrics).every(v=>v!==null)?'MEASURED':Object.values(metrics).some(v=>v!==null)?'PARTIAL':'UNAVAILABLE';
 await pool.query("UPDATE pasarela_facebook_analytics_v1 SET status=$3,metrics=$4::jsonb WHERE item_key=$1 AND bucket=$2",[item.key,bucket,status,JSON.stringify({...metrics,postError:post.error||null,insightError:insight.error||null})]);
 if(status==='MEASURED')complete++;else partial++;
 }
 return {status:'ANALYTICS_SCAN_COMPLETE',complete,partial};
}
module.exports={collect,extractMetrics};
