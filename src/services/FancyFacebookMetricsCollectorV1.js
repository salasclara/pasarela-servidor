'use strict';
// Read-only Meta Insights collector writing snapshots into Fancy Analytics' existing database.
function nullableCount(value){
 const n=Number(value);return Number.isSafeInteger(n)&&n>=0?n:null;
}
function metricValue(data,name){
 const item=(Array.isArray(data)?data:[]).find(x=>x.name===name);
 if(!item||!Array.isArray(item.values)||!item.values.length)return null;
 const value=item.values[item.values.length-1]?.value;
 if(value&&typeof value==='object')return Object.values(value).reduce((sum,n)=>sum+(nullableCount(n)??0),0);
 return nullableCount(value);
}
function createFancyFacebookMetricsCollector(pool,{fetcher=fetch,apiVersion='v27.0'}={}){
 if(!pool||typeof pool.query!=='function')throw new TypeError('Fancy Analytics pool required');
 if(typeof fetcher!=='function'||!/^v\d+\.\d+$/.test(apiVersion))throw new TypeError('Valid Graph API configuration required');
 async function ensureTable(){
  await pool.query(`CREATE TABLE IF NOT EXISTS fancy_analytics_facebook_metrics (
   id bigserial PRIMARY KEY, external_post_id text NOT NULL, page_id text NOT NULL, captured_at timestamptz NOT NULL DEFAULT now(),
   views bigint, unique_viewers bigint, reactions bigint, comments bigint, shares bigint, production_cost_micros bigint,
   status text NOT NULL, source_version varchar(20) NOT NULL,
   UNIQUE(external_post_id,captured_at)
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_fancy_fb_metrics_post_time ON fancy_analytics_facebook_metrics(external_post_id,captured_at DESC)');
 }
 async function graph(url,token){
  const u=new URL(url);u.searchParams.set('access_token',token);
  const r=await fetcher(u.toString(),{method:'GET',redirect:'error',signal:AbortSignal.timeout(30000)});
  let data={};try{data=await r.json();}catch{}
  if(!r.ok||data.error)throw new Error('GRAPH_HTTP_'+(r.status||'ERROR'));
  return data;
 }
 async function collectPost({externalPostId,pageId,pageToken}={}){
  if(!externalPostId||!pageId||!pageToken)return {status:'CONFIGURATION_REQUIRED'};
  const base='https://graph.facebook.com/'+apiVersion+'/'+encodeURIComponent(externalPostId);
  try{
   const post=await graph(base+'?fields=id,from{id},comments.limit(0).summary(true),reactions.limit(0).summary(true),shares',pageToken);
   if(String(post.from?.id||'')!==String(pageId))return {status:'PAGE_OWNERSHIP_MISMATCH',externalPostId};
   let views=null,uniqueViewers=null,insightsStatus='OK';
   try{
    const q=new URLSearchParams({metric:'post_media_view,post_total_media_view_unique,post_reactions_by_type_total',period:'lifetime'});
    const insights=await graph(base+'/insights?'+q.toString(),pageToken);
    views=metricValue(insights.data,'post_media_view');
    uniqueViewers=metricValue(insights.data,'post_total_media_view_unique');
   }catch(error){insightsStatus=String(error?.message||'').startsWith('GRAPH_HTTP_')?'INSIGHTS_UNAVAILABLE':'INSIGHTS_ERROR';}
   const reactions=nullableCount(post.reactions?.summary?.total_count);
   const comments=nullableCount(post.comments?.summary?.total_count);
   const shares=nullableCount(post.shares?.count);
   let productionCostMicros=null;
   try {
    const cost=await pool.query(\"SELECT estimated_micros FROM fancy_home_production_budget_v1 WHERE external_post_id=$1 AND status='SETTLED' AND cost_unknown=false LIMIT 1\",[String(externalPostId)]);
    productionCostMicros=cost.rows?.length?Number(cost.rows[0].estimated_micros):null;
   } catch (_error) { /* Cost remains pending if no settled Fancy budget link exists. */ }
   await ensureTable();
   await pool.query(`INSERT INTO fancy_analytics_facebook_metrics(external_post_id,page_id,views,unique_viewers,reactions,comments,shares,production_cost_micros,status,source_version)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [String(externalPostId),String(pageId),views,uniqueViewers,reactions,comments,shares,productionCostMicros,insightsStatus,apiVersion]);
   return {status:insightsStatus,externalPostId,views,uniqueViewers,reactions,comments,shares,productionCostMicros};
  }catch(error){
   const status=String(error?.message||'').match(/^GRAPH_HTTP_\w+/)?.[0]||'GRAPH_ERROR';
   return {status,externalPostId,views:null,uniqueViewers:null,reactions:null,comments:null,shares:null,productionCostMicros:null};
  }
 }
 async function collectRecent({pageId,pageToken,limit=10}={}){
  if(!pageId||!pageToken)return {status:'CONFIGURATION_REQUIRED',collected:0,items:[]};
  const max=Number.isInteger(limit)?Math.max(1,Math.min(30,limit)):10;
  const rows=await pool.query(`SELECT external_post_id FROM fancy_analytics_observations
   WHERE mode='OBSERVATION' AND channel='facebook' AND publication_status='published' AND external_post_id IS NOT NULL
   GROUP BY external_post_id ORDER BY max(observed_at) DESC LIMIT $1`,[max]);
  await ensureTable();
  const items=[];
  for(const row of rows.rows)items.push(await collectPost({externalPostId:row.external_post_id,pageId,pageToken}));
  return {status:'READ_ONLY',collected:items.filter(x=>x.status==='OK'||x.status==='INSIGHTS_UNAVAILABLE').length,items};
 }
 return Object.freeze({ensureTable,collectPost,collectRecent});
}
module.exports={createFancyFacebookMetricsCollector,metricValue,nullableCount};
