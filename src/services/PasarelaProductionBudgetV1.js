'use strict';
// Reserved package allowance, not a provider-enforced invoice cap. Count rejected/uncertain attempts.
const SLOTS=[9,12,15,18,21];
function preparationSlot(now=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
 const minute=Number(p.hour)*60+Number(p.minute),hour=SLOTS.find(h=>minute>=h*60-90&&minute<h*60);
 if(!hour)return null;
 const day=p.year+'-'+p.month+'-'+p.day;
 return {id:'PROD:'+day+':'+hour,day,month:day.slice(0,7),hour};
}
function config(env=process.env,now=new Date()){
 if(env.PASARELA_PRODUCTION_ENABLED!=='yes')return null;
 const slot=preparationSlot(now),budget=Number(env.PASARELA_API_MONTHLY_BUDGET_CENTS),reserve=Number(env.PASARELA_PACKAGE_RESERVE_CENTS),opening=Number(env.PASARELA_API_MONTH_OPENING_CENTS);
 if(!slot||!Number.isSafeInteger(budget)||budget<1||budget>2000||!Number.isSafeInteger(reserve)||reserve<1||reserve>budget||!Number.isSafeInteger(opening)||opening<0||opening>budget||env.PASARELA_API_BUDGET_MONTH!==slot.month||env.PASARELA_API_MONTH_OPENING_CENTS===undefined)return null;
 return {...slot,budget,reserve,opening};
}
async function init(pool){
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_production_budget_v1 (id text PRIMARY KEY, day text NOT NULL, month text NOT NULL, reserved_cents integer NOT NULL CHECK(reserved_cents>0), created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'RESERVED')");
}
async function reservePackage(pool,c){
 if(!c)return false;
 await init(pool);
 const client=await pool.connect();
 try{
 await client.query('BEGIN');
 await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",['pasarela-budget:'+c.month]);
 const q=(await client.query("SELECT coalesce(sum(reserved_cents),0)::int AS total,count(*) FILTER(WHERE day=$2)::int AS daily,count(*) FILTER(WHERE id=$3)::int AS same FROM pasarela_production_budget_v1 WHERE month=$1",[c.month,c.day,c.id])).rows[0];
 if(q.same||q.daily>=5||q.total+c.opening+c.reserve>c.budget){await client.query('ROLLBACK');return false;}
 const row=await client.query("INSERT INTO pasarela_production_budget_v1(id,day,month,reserved_cents) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",[c.id,c.day,c.month,c.reserve]);
 await client.query('COMMIT');return !!row.rowCount;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
async function claimImage(pool,id){
 const r=await pool.query("UPDATE pasarela_production_budget_v1 SET status='IMAGE_CLAIMED' WHERE id=$1 AND status='RESERVED' RETURNING id",[id]);return !!r.rowCount;
}
module.exports={preparationSlot,config,init,reservePackage,claimImage};
