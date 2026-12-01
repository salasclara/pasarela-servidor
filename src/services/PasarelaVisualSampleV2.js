'use strict';
// One actual Pexels preview, deliberately excluded from the publishing queue.
const {createHash}=require('node:crypto');
const KEY=createHash('sha256').update('pasarela:private-pexels-sample:v2').digest('hex');
async function makeSample(pool,{render=require('./PasarelaEditorialPhotoV2').renderEditorialPhoto}={}){
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_viral_outbox_v1 (key text PRIMARY KEY, theme text NOT NULL, caption text NOT NULL, story bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'PREVIEW', external_id text)");
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS feed bytea');
 const found=await pool.query('SELECT key FROM pasarela_viral_outbox_v1 WHERE key=$1',[KEY]);
 if(found.rowCount)return {status:'VISUAL_SAMPLE_EXISTS'};
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_visual_sample_attempts_v2 (day date PRIMARY KEY)");
 const attempt=await pool.query("INSERT INTO pasarela_visual_sample_attempts_v2(day) VALUES(current_date) ON CONFLICT DO NOTHING RETURNING day");
 if(!attempt.rowCount)return {status:'VISUAL_SAMPLE_ALREADY_ATTEMPTED'};
 const draft={format:'ORIGINAL_LIFESTYLE_DISCUSSION',headline:'¿La elegancia depende del precio?',imageQuery:'neutral tailored fashion outfit'};
 const photo=await render(draft,{pool});
 if(!photo)return {status:'VISUAL_SAMPLE_NO_PHOTO'};
 const caption='Muestra privada del motor fotográfico (texto de referencia, no generado por Claude).\n\nUn look clásico puede construirse con colores neutros, prendas de buen corte y accesorios discretos.\n\n¿Qué prefieres: elegancia discreta o un estilo llamativo?\n\n'+photo.credit+' — '+photo.source;
 await pool.query("INSERT INTO pasarela_viral_outbox_v1(key,theme,caption,story,feed,status) VALUES($1,$2,$3,$4,$5,'VISUAL_TEST') ON CONFLICT DO NOTHING",[KEY,'PRUEBA PRIVADA · Fotografía Pexels',caption,photo.story,photo.feed]);
 return {status:'VISUAL_SAMPLE_READY'};
}
module.exports={makeSample};
