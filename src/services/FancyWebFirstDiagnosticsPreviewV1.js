'use strict';
// Read-only reconciliation snapshot: no mutation, retry or Meta publishing.
async function readDiagnostics(client,{limit=30}={}){
 if(!client||typeof client.query!=='function'||!Number.isInteger(limit)||limit<1||limit>100)
  throw TypeError('Database client and bounded limit required');
 await client.query('BEGIN READ ONLY');
 try{
  const slots=await client.query(`SELECT slot_key,state,created_at,updated_at
   FROM fancy_v1_publication_slots WHERE state IN ('reserved','outcome_unknown')
   ORDER BY updated_at DESC LIMIT $1`,[limit]);
  const jobs=await client.query(`SELECT idempotency_key,platform,article_url,state,external_post_id,
   payload->>'instagramCreationId' AS instagram_creation_id,created_at,updated_at
   FROM fancy_v1_distribution_jobs WHERE state IN ('sending','outcome_unknown')
   ORDER BY updated_at DESC LIMIT $1`,[limit]);
  return {slots:slots.rows,jobs:jobs.rows,readOnly:true};
 }finally{await client.query('ROLLBACK');}
}
module.exports={readDiagnostics};

