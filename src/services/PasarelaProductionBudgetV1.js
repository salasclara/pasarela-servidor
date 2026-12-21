'use strict';
// Reserved package allowance, not a provider-enforced invoice cap. Count rejected/uncertain attempts.
const {estimateMicros}=require('./PasarelaUsageCostV1');
const SLOTS=[9,12,15,18,21];
const REPLACEMENT_SUFFIX=':replacement';
const PREPARATION_RUNTIME_MS=8*60*1000;
function localDateParts(now){
 return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
}
function preparationSlot(now=new Date()){
 const p=localDateParts(now);
 const minute=Number(p.hour)*60+Number(p.minute),hour=SLOTS.find(h=>minute>=h*60-90&&minute<h*60);
 if(!hour)return null;
 const day=p.year+'-'+p.month+'-'+p.day;
 return {id:'PROD:'+day+':'+hour,day,month:day.slice(0,7),hour};
}
function config(env=process.env,now=new Date()){
 if(env.PASARELA_PRODUCTION_ENABLED!=='yes')return null;
 const slot=preparationSlot(now),limits=monthlyLimits(env,now);
 return slot&&limits?{...slot,...limits}:null;
}
function monthlyLimits(env,now){
 const p=localDateParts(now),day=p.year+'-'+p.month+'-'+p.day,month=day.slice(0,7);
 const maxPackages=Number(env.PASARELA_PRODUCTION_MAX_PACKAGES??'1');
 const configuredBudget=Number(env.PASARELA_API_MONTHLY_BUDGET_CENTS);
 const reserve=Number(env.PASARELA_PACKAGE_RESERVE_CENTS),opening=Number(env.PASARELA_API_MONTH_OPENING_CENTS);
 if(!Number.isSafeInteger(configuredBudget)||configuredBudget<1||configuredBudget>2000||
 !Number.isSafeInteger(maxPackages)||maxPackages<1||maxPackages>155||
 env.PASARELA_API_BUDGET_MONTH!==month||env.PASARELA_API_MONTH_OPENING_CENTS===undefined)return null;
 // Keep $5 of the $20 monthly target available for the Railway Hobby plan.
 const budget=Math.min(configuredBudget,1500);
 if(!Number.isSafeInteger(reserve)||reserve<1||reserve>budget||!Number.isSafeInteger(opening)||opening<0||opening>budget)return null;
 return {day,month,budget,reserve,opening,maxPackages};
}
async function init(pool){
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_production_budget_v1 (id text PRIMARY KEY, day text NOT NULL, month text NOT NULL, reserved_cents integer NOT NULL CHECK(reserved_cents>0), created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'RESERVED')");
 await pool.query('ALTER TABLE pasarela_production_budget_v1 ADD COLUMN IF NOT EXISTS estimated_micros bigint NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS cost_unknown boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS paid_calls integer NOT NULL DEFAULT 0');
 // One-time repair: on 2026-12-20 at 10:30 Dallas the editorial call for PROD:2026-12-20:12 was refused with
 // HTTP 400 (Anthropic credit exhausted). It was never billed but stayed cost_unknown and blocked the month.
 const fixed=await pool.query("UPDATE pasarela_production_budget_v1 SET cost_unknown=false,paid_calls=greatest(paid_calls-1,0) WHERE id='PROD:2026-12-20:12' AND cost_unknown=true AND estimated_micros<reserved_cents::bigint*10000 AND month='2026-12' RETURNING id").catch(()=>({rowCount:0}));
 if(fixed.rowCount)console.log(JSON.stringify({status:'PAID_CALL_RELEASED_PROVIDER_REJECTED',reservation:'PROD:2026-12-20:12',httpStatus:400,repair:'2026-12-20'}));
}
// Finalize terminal image attempts, reconciled terminal text recoveries, or abandoned packages.
// Uncertain or over-reserve charges stay blocked. SETTLED never permits another paid call.
async function settleCompleted(client,month){
 await client.query("UPDATE pasarela_production_budget_v1 b SET status='SETTLED' WHERE b.month=$1 AND b.status IN ('RESERVED','IMAGE_CLAIMED') AND NOT b.cost_unknown AND b.estimated_micros<=b.reserved_cents::bigint*10000 AND (EXISTS(SELECT 1 FROM pasarela_ai_editorial_attempts_v1 a WHERE a.day=b.id AND a.status IN ('AI_EDITORIAL_APPROVED','AI_EDITORIAL_REJECTED')) OR (b.status='RESERVED' AND b.paid_calls=2 AND EXISTS(SELECT 1 FROM pasarela_dynamic_attempts_v2 t WHERE t.id=b.id||':editorial-recovery-v1' AND t.validation_status IS NOT NULL AND t.validation_status<>'EDITORIAL_PREFLIGHT_APPROVED')) OR (b.id LIKE 'PROD:%:replacement' AND now()>=((b.day::date+make_interval(hours=>substring(b.id from ':(9|12|15|18|21):replacement')::int)) AT TIME ZONE 'America/Chicago')+interval '8 minutes') OR b.created_at<now()-interval '3 hours')",[month]);
}
const isVisualSample=id=>/^VISUAL-V3(?:-FINAL)?:/.test(id);
function reservationBlockReasons(q,c){
 const reasons=[];
 if(q.same)reasons.push('SLOT_ALREADY_RESERVED');
 if(q.daily>=(isVisualSample(c.id)?3:5))reasons.push('DAILY_PACKAGE_LIMIT');
 if(q.packages>=c.maxPackages)reasons.push('MONTHLY_PACKAGE_LIMIT');
 if(q.exceptions>0)reasons.push('UNRECONCILED_OR_OVER_RESERVE_COST');
 if(q.total+c.opening+c.reserve>c.budget)reasons.push('MONTHLY_BUDGET_LIMIT');
 return reasons;
}
async function reservePackage(pool,c){
 if(!c)return false;
 await init(pool);
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_ai_editorial_attempts_v1 (day text PRIMARY KEY,status text NOT NULL,created_at timestamptz DEFAULT now())");
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_dynamic_attempts_v2 (id text PRIMARY KEY, created_at timestamptz DEFAULT now())");
 await pool.query("ALTER TABLE pasarela_dynamic_attempts_v2 ADD COLUMN IF NOT EXISTS validation_status text");
 const client=await pool.connect();
 try{
 await client.query('BEGIN');
 await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",['pasarela-budget:'+c.month]);
 await settleCompleted(client,c.month);
 const q=(await client.query("SELECT ceil(coalesce(sum(CASE WHEN status='SETTLED' THEN estimated_micros ELSE reserved_cents::bigint*10000 END),0)/10000.0)::int AS total,count(DISTINCT regexp_replace(id, ':replacement$', '')) FILTER(WHERE day=$2 AND (CASE WHEN $4::boolean THEN split_part(id,':',1)=split_part($3,':',1) ELSE id NOT LIKE 'VISUAL-V3:%' AND id NOT LIKE 'VISUAL-V3-FINAL:%' END))::int AS daily,count(*) FILTER(WHERE id=$3)::int AS same,count(*)::int AS packages,count(*) FILTER(WHERE cost_unknown OR estimated_micros>reserved_cents::bigint*10000)::int AS exceptions FROM pasarela_production_budget_v1 WHERE month=$1",[c.month,c.day,c.id,isVisualSample(c.id)])).rows[0];
 const reasons=reservationBlockReasons(q,c);
 if(reasons.length){
 console.log(JSON.stringify({status:'PRODUCTION_RESERVATION_BLOCKED',slot:c.id,reasons,committedCents:q.total,openingCents:c.opening,reserveCents:c.reserve,budgetCents:c.budget,dailyPackages:q.daily,monthlyPackages:q.packages,maxPackages:c.maxPackages,unreconciledCount:q.exceptions}));
 await client.query('ROLLBACK');return false;
 }
 const row=await client.query("INSERT INTO pasarela_production_budget_v1(id,day,month,reserved_cents) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",[c.id,c.day,c.month,c.reserve]);
 await client.query('COMMIT');return !!row.rowCount;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
// A single text-only recovery on the same reservation, never a new package.
async function claimEditorialRecovery(pool,c){
 if(!c)return null;
 const retryId=c.id+':editorial-recovery-v1';
 const client=await pool.connect();
 try{
 await client.query('BEGIN');
 await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",['pasarela-budget:'+c.month]);
 // The observed pre-migration Dec 3 18:00 failure is the only legacy exception.
 const legacy=c.id==='PROD:2026-12-03:18';
 const eligible=await client.query(`SELECT b.id FROM pasarela_production_budget_v1 b
 JOIN pasarela_dynamic_attempts_v2 a ON a.id=b.id
 WHERE b.id=$1 AND b.month=$2 AND b.status='RESERVED' AND b.paid_calls=1
 AND NOT b.cost_unknown AND b.estimated_micros>=0 AND b.reserved_cents=$3
 AND b.estimated_micros<b.reserved_cents::bigint*10000
 AND a.provider_usage IS NOT NULL
 AND (a.validation_status IN ('EDITORIAL_PREFLIGHT_REQUIRED','EDITORIAL_UNSUPPORTED_CONTENT','EDITORIAL_HEADLINE_WORD_COUNT',
  'EDITORIAL_HEADLINE_LANGUAGE','EDITORIAL_FAMILY_ANGLE','EDITORIAL_UNSUPPORTED_BEAUTY_CLAIM','EDITORIAL_TOPIC_NOT_SUITABLE',
  'EDITORIAL_TRUNCATED','EDITORIAL_MISSING_STRUCTURED_OUTPUT','EDITORIAL_MISSING_FIELDS','EDITORIAL_FIELD_TOO_LONG',
  'EDITORIAL_CANDIDATE_INVALID','EDITORIAL_INVALID_ART_STYLE','EDITORIAL_QUESTION_INVALID') OR ($4::boolean AND a.validation_status IS NULL))
 AND NOT EXISTS(SELECT 1 FROM pasarela_ai_editorial_attempts_v1 i WHERE i.day=b.id)
 AND NOT EXISTS(SELECT 1 FROM pasarela_production_budget_v1 x WHERE x.month=b.month AND (x.cost_unknown OR x.estimated_micros>x.reserved_cents::bigint*10000))
 AND (SELECT ceil(coalesce(sum(CASE WHEN x.status='SETTLED' THEN x.estimated_micros ELSE x.reserved_cents::bigint*10000 END),0)/10000.0) FROM pasarela_production_budget_v1 x WHERE x.month=b.month)+$5<=$6
 AND (SELECT count(*) FROM pasarela_production_budget_v1 x WHERE x.month=b.month)<=$7
 FOR UPDATE OF b`,[c.id,c.month,c.reserve,legacy,c.opening,c.budget,c.maxPackages]);
 if(!eligible.rowCount){await client.query('ROLLBACK');return null;}
 const lock=await client.query("INSERT INTO pasarela_dynamic_attempts_v2(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id",[retryId]);
 if(!lock.rowCount){await client.query('ROLLBACK');return null;}
 await client.query('COMMIT');
 console.log(JSON.stringify({status:'EDITORIAL_RECOVERY_RESERVED',slot:c.id}));
 return retryId;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
// A replacement has its own cost record and idempotency key, but belongs to the original slot.
async function claimPreparationReplacement(pool,c,now,selectAlternatives){
 const id=c.id+REPLACEMENT_SUFFIX;
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",['pasarela-budget:'+c.month]);
  await settleCompleted(client,c.month);
  const {rows:[prior]}=await client.query(`
   SELECT b.status,b.cost_unknown,b.paid_calls,b.estimated_micros,b.reserved_cents,
    a.status AS image_status,to_jsonb(a)->'full_draft'->>'theme' AS image_theme,
    to_jsonb(a)->'review_diagnostic'->>'reason' AS image_reason,
    to_jsonb(a)->'full_draft'->'viralEvidence'->>'id' AS image_signal_id,
    t.validation_status,to_jsonb(t)->'draft_snapshot'->'recoveryExcludedThemes' AS excluded_themes,
    to_jsonb(t)->'draft_snapshot'->'recoveryExcludedSignalIds' AS excluded_signal_ids,
    (SELECT r.status FROM pasarela_production_budget_v1 r WHERE r.id=$2) AS replacement_status
   FROM pasarela_production_budget_v1 b
   LEFT JOIN pasarela_ai_editorial_attempts_v1 a ON a.day=b.id
   LEFT JOIN pasarela_dynamic_attempts_v2 t ON t.id=b.id||':editorial-recovery-v1'
   WHERE b.id=$1 AND b.month=$3 FOR UPDATE OF b`,[c.id,id,c.month]);
  const visual=prior?.image_status==='AI_EDITORIAL_REJECTED';
  const editorial=!prior?.image_status&&prior?.paid_calls===2&&
    /^EDITORIAL_/.test(prior.validation_status||'')&&prior.validation_status!=='EDITORIAL_PREFLIGHT_APPROVED';
  const failure=visual?(prior.image_reason||prior.image_status):editorial?prior.validation_status:null;
  async function skip(reason){
   await client.query('COMMIT');
   console.log(JSON.stringify({status:'PREPARATION_RECOVERY_SKIPPED',slot:c.id,reason,previousRejection:failure}));
   return {reason};
  }
  if(!failure)return await skip(prior?.image_status==='AI_EDITORIAL_APPROVED'?'PRIMARY_PACKAGE_APPROVED':'NO_DEFINITIVE_REJECTION');
  if(prior.replacement_status)return await skip('REPLACEMENT_ALREADY_RESERVED');
  if(preparationSlot(new Date(now.getTime()+PREPARATION_RUNTIME_MS))?.id!==c.id||
     preparationSlot(now)?.id!==c.id)return await skip('INSUFFICIENT_PREPARATION_TIME');
  if(prior.status!=='SETTLED'||prior.cost_unknown||prior.paid_calls<1||
     Number(prior.estimated_micros)<=0||Number(prior.estimated_micros)>prior.reserved_cents*10000){
   return await skip('PREVIOUS_COST_NOT_RECONCILED');
  }
  const excluded=visual?(prior.image_theme?[prior.image_theme]:[]):prior.excluded_themes;
  if(!Array.isArray(excluded)||!excluded.length)return await skip('PREVIOUS_SIGNAL_UNAVAILABLE');
  const excludedIds=visual?[prior.image_signal_id].filter(Boolean):prior.excluded_signal_ids||[];
  const options=selectAlternatives(excluded,excludedIds);
  if(!options.length)return await skip('NO_ALTERNATIVE_SIGNAL');
  const {rows:[limits]}=await client.query(`
   SELECT ceil(coalesce(sum(CASE WHEN status='SETTLED' THEN estimated_micros ELSE reserved_cents::bigint*10000 END),0)/10000.0)::int AS total,
    count(*)::int AS packages,count(*) FILTER(WHERE cost_unknown OR estimated_micros>reserved_cents::bigint*10000)::int AS exceptions
   FROM pasarela_production_budget_v1 WHERE month=$1`,[c.month]);
  if(limits.exceptions)return await skip('UNRECONCILED_OR_OVER_RESERVE_COST');
  if(limits.packages>=c.maxPackages)return await skip('MONTHLY_PACKAGE_LIMIT');
  if(limits.total+c.opening+c.reserve>c.budget)return await skip('MONTHLY_BUDGET_LIMIT');
  await client.query("INSERT INTO pasarela_production_budget_v1(id,day,month,reserved_cents) VALUES($1,$2,$3,$4)",[id,c.day,c.month,c.reserve]);
  await client.query('COMMIT');
  console.log(JSON.stringify({status:'PREPARATION_REPLACEMENT_RESERVED',slot:c.id,reservation:id,previousRejection:failure,previousCostMicros:Number(prior.estimated_micros)}));
  return {id,options};
 }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
 finally{client.release();}
}
function reservationSlot(id){return typeof id==='string'?id.replace(/:replacement$/,''):null;}
async function claimImage(pool,id){
 const r=await pool.query("UPDATE pasarela_production_budget_v1 SET status='IMAGE_CLAIMED' WHERE id=$1 AND status='RESERVED' RETURNING id",[id]);return !!r.rowCount;
}
// Mark a paid call before dispatch. An interrupted response is never treated as free.
async function beginPaid(pool,id){
 const q=await pool.query("UPDATE pasarela_production_budget_v1 SET cost_unknown=true,paid_calls=paid_calls+1 WHERE id=$1 AND status IN ('RESERVED','IMAGE_CLAIMED') AND cost_unknown=false AND paid_calls<CASE WHEN status='IMAGE_CLAIMED' AND estimated_micros<100000 THEN 5 ELSE 4 END AND estimated_micros<reserved_cents::bigint*10000 RETURNING id",[id]);
 return !!q.rowCount;
}
async function finishPaid(pool,id,provider,usage){
 const micros=estimateMicros(provider,usage);
 if(micros===null)return false;
 const q=await pool.query("UPDATE pasarela_production_budget_v1 SET estimated_micros=estimated_micros+$2,cost_unknown=false WHERE id=$1 AND cost_unknown=true RETURNING (estimated_micros<=reserved_cents::bigint*10000) AS within_reserve",[id,micros]);
 return q.rows?.[0]?.within_reserve===true;
}
// The provider refused the request before doing any work (no credit, bad key, rate limit, invalid input):
// these responses are not billed, so the paid call is released instead of staying cost_unknown and
// blocking every reservation for the rest of the month. 5xx and timeouts stay cost_unknown.
const UNBILLED_REJECTIONS=new Set([400,401,403,404,413,422,429]);
async function releaseRejectedPaid(pool,id,httpStatus){
 if(!UNBILLED_REJECTIONS.has(Number(httpStatus)))return false;
 const q=await pool.query("UPDATE pasarela_production_budget_v1 SET cost_unknown=false,paid_calls=greatest(paid_calls-1,0) WHERE id=$1 AND cost_unknown=true RETURNING id",[id]);
 if(q.rowCount)console.log(JSON.stringify({status:'PAID_CALL_RELEASED_PROVIDER_REJECTED',reservation:id,httpStatus:Number(httpStatus)}));
 return !!q.rowCount;
}
module.exports={preparationSlot,config,monthlyLimits,init,reservePackage,claimImage,beginPaid,finishPaid,releaseRejectedPaid,UNBILLED_REJECTIONS,settleCompleted,reservationBlockReasons,claimEditorialRecovery,claimPreparationReplacement,reservationSlot};
