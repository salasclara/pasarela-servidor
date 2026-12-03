'use strict';
// Fancy-specific persistent reservation ledger. No Pasarela environment, schedule, or table is reused.
const {createHash}=require('node:crypto');
function estimateMicros(provider,usage){
 if(!usage||!Number.isSafeInteger(usage.input_tokens)||usage.input_tokens<0||!Number.isSafeInteger(usage.output_tokens)||usage.output_tokens<0)return null;
 const n=usage.input_tokens,o=usage.output_tokens;let cost;
 if(provider==='openai-image-2.5-flare'){
  const d=usage.input_tokens_details,known=d&&Number.isSafeInteger(d.text_tokens)&&Number.isSafeInteger(d.image_tokens)&&d.text_tokens>=0&&d.image_tokens>=0&&d.text_tokens+d.image_tokens===n;
  cost=(known?5*d.text_tokens+8*d.image_tokens:8*n)+30*o;
 }else if(provider==='claude-sonnet-4-6'){
  const read=usage.cache_read_input_tokens??0,write=usage.cache_creation_input_tokens??0;
  if(!Number.isSafeInteger(read)||read<0||!Number.isSafeInteger(write)||write<0)return null;
  cost=3*n+15*o+Math.ceil(read*.3)+6*write;
 }else return null;
 return Number.isSafeInteger(cost)?cost:null;
}
function monthChicago(now=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month;
}
function config(env=process.env,now=new Date()){
 if(env.FANCY_HOME_PRODUCTION_BUDGET_ENABLED!=='yes')return null;
 const month=monthChicago(now),cap=Number(env.FANCY_HOME_MONTHLY_BUDGET_CENTS),reserve=Number(env.FANCY_HOME_PACKAGE_RESERVE_CENTS),opening=Number(env.FANCY_HOME_MONTH_OPENING_CENTS);
 if(env.FANCY_HOME_BUDGET_MONTH!==month||!Number.isSafeInteger(cap)||cap<1||cap>2000||!Number.isSafeInteger(reserve)||reserve<1||reserve>cap||!Number.isSafeInteger(opening)||opening<0||opening>cap)return null;
 return {month,cap,reserve,opening};
}
async function init(pool){
 await pool.query("CREATE TABLE IF NOT EXISTS fancy_home_production_budget_v1 (id text PRIMARY KEY, month text NOT NULL, draft_key text NOT NULL, reserved_cents integer NOT NULL CHECK(reserved_cents>0), estimated_micros bigint NOT NULL DEFAULT 0, paid_calls integer NOT NULL DEFAULT 0, cost_unknown boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'RESERVED', draft_slug text, external_post_id text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(month,draft_key))");
}
async function reservePackage(pool,cfg,draftKey){
 if(!cfg||!pool||typeof draftKey!=='string'||!draftKey.trim())return null;
 await init(pool);
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['fancy-home-budget:'+cfg.month]);
  const q=(await client.query("SELECT coalesce(sum(CASE WHEN status='SETTLED' THEN estimated_micros ELSE reserved_cents::bigint*10000 END),0)::text AS held, count(*) FILTER(WHERE cost_unknown OR estimated_micros>reserved_cents::bigint*10000)::int AS blocked FROM fancy_home_production_budget_v1 WHERE month=$1",[cfg.month])).rows[0];
  if(Number(q.blocked)>0||Number(q.held)+cfg.opening*10000+cfg.reserve*10000>cfg.cap*10000){await client.query('ROLLBACK');return null;}
  const id='fancy-home:'+cfg.month+':'+createHash('sha256').update(draftKey).digest('hex').slice(0,40);
  const r=await client.query("INSERT INTO fancy_home_production_budget_v1(id,month,draft_key,reserved_cents) VALUES($1,$2,$3,$4) ON CONFLICT(month,draft_key) DO NOTHING RETURNING id",[id,cfg.month,draftKey,cfg.reserve]);
  if(!r.rowCount){await client.query('ROLLBACK');return null;}
  await client.query('COMMIT');return id;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
async function ensurePostLinkColumns(pool){
 await pool.query('ALTER TABLE fancy_home_production_budget_v1 ADD COLUMN IF NOT EXISTS draft_slug text');
 await pool.query('ALTER TABLE fancy_home_production_budget_v1 ADD COLUMN IF NOT EXISTS external_post_id text');
 await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_fancy_home_budget_draft_slug ON fancy_home_production_budget_v1(draft_slug) WHERE draft_slug IS NOT NULL');
 await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_fancy_home_budget_external_post ON fancy_home_production_budget_v1(external_post_id) WHERE external_post_id IS NOT NULL');
}
async function attachDraftSlug(pool,id,draftSlug){
 if(typeof draftSlug!=='string'||! /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draftSlug))return false;
 await ensurePostLinkColumns(pool);
 const r=await pool.query("UPDATE fancy_home_production_budget_v1 SET draft_slug=$2 WHERE id=$1 AND status='RESERVED' AND draft_slug IS NULL RETURNING id",[id,draftSlug]);
 return !!r.rowCount;
}
async function linkFacebookPostByDraftSlug(pool,draftSlug,externalPostId){
 if(typeof draftSlug!=='string'||! /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draftSlug)||typeof externalPostId!=='string'||!externalPostId.trim()||externalPostId.length>200)return null;
 await ensurePostLinkColumns(pool);
 const r=await pool.query("UPDATE fancy_home_production_budget_v1 SET external_post_id=$2 WHERE draft_slug=$1 AND status='SETTLED' AND cost_unknown=false AND external_post_id IS NULL RETURNING estimated_micros",[draftSlug,externalPostId]);
 return r.rowCount?Number(r.rows[0].estimated_micros):null;
}
async function linkFacebookPost(pool,id,externalPostId){
 if(typeof externalPostId!=='string'||!externalPostId.trim()||externalPostId.length>200)return null;
 await pool.query('ALTER TABLE fancy_home_production_budget_v1 ADD COLUMN IF NOT EXISTS external_post_id text');
 await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_fancy_home_budget_external_post ON fancy_home_production_budget_v1(external_post_id) WHERE external_post_id IS NOT NULL');
 const r=await pool.query("UPDATE fancy_home_production_budget_v1 SET external_post_id=$2 WHERE id=$1 AND status='SETTLED' AND cost_unknown=false AND external_post_id IS NULL RETURNING estimated_micros",[id,externalPostId]);
 return r.rowCount?Number(r.rows[0].estimated_micros):null;
}
async function beginPaid(pool,id){
 const r=await pool.query("UPDATE fancy_home_production_budget_v1 SET cost_unknown=true,paid_calls=paid_calls+1 WHERE id=$1 AND status='RESERVED' AND cost_unknown=false AND paid_calls<5 AND estimated_micros<reserved_cents::bigint*10000 RETURNING id",[id]);return !!r.rowCount;
}
async function finishPaid(pool,id,provider,usage){
 const micros=estimateMicros(provider,usage);if(micros===null)return false;
 const r=await pool.query("UPDATE fancy_home_production_budget_v1 SET estimated_micros=estimated_micros+$2,cost_unknown=false WHERE id=$1 AND cost_unknown=true RETURNING estimated_micros<=reserved_cents::bigint*10000 AS within_reserve",[id,micros]);
 return r.rows?.[0]?.within_reserve===true;
}
async function settlePackage(pool,id){
 const r=await pool.query("UPDATE fancy_home_production_budget_v1 SET status='SETTLED' WHERE id=$1 AND paid_calls>0 AND cost_unknown=false AND estimated_micros<=reserved_cents::bigint*10000 AND status='RESERVED' RETURNING id",[id]);return !!r.rowCount;
}
async function reconcileUnused(pool,id,{confirmedZeroPaidCalls=false}={}){
 if(!confirmedZeroPaidCalls)return false;
 const r=await pool.query("UPDATE fancy_home_production_budget_v1 SET status='SETTLED',reserved_cents=1 WHERE id=$1 AND paid_calls=0 AND cost_unknown=false AND status='RESERVED' RETURNING id",[id]);return !!r.rowCount;
}
module.exports={estimateMicros,monthChicago,config,init,reservePackage,attachDraftSlug,linkFacebookPost,linkFacebookPostByDraftSlug,beginPaid,finishPaid,settlePackage,reconcileUnused};
