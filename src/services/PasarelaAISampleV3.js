'use strict';
const {createHash}=require('node:crypto');
const KEY=createHash('sha256').update('pasarela:private-ai-sample:v4-single-retry').digest('hex');
async function makeAISample(pool,{apiKey=process.env.OPENAI_API_KEY,fetcher=fetch}={}){
 if(!apiKey)return {status:'AI_SAMPLE_NOT_CONFIGURED'};
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_viral_outbox_v1 (key text PRIMARY KEY, theme text NOT NULL, caption text NOT NULL, story bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'PREVIEW', external_id text)");
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS feed bytea');
 const found=await pool.query('SELECT key FROM pasarela_viral_outbox_v1 WHERE key=$1',[KEY]);if(found.rowCount)return {status:'AI_SAMPLE_EXISTS'};
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_ai_sample_attempts_v3 (id text PRIMARY KEY, created_at timestamptz DEFAULT now())");
 await pool.query("ALTER TABLE pasarela_ai_sample_attempts_v3 ADD COLUMN IF NOT EXISTS result text NOT NULL DEFAULT 'UNKNOWN_PREVIOUS_ATTEMPT'");
 const setResult=async status=>{await pool.query('UPDATE pasarela_ai_sample_attempts_v3 SET result=$2 WHERE id=$1',[KEY,status]);return {status};};
 const reserved=await pool.query("INSERT INTO pasarela_ai_sample_attempts_v3(id,result) VALUES($1,'REQUEST_STARTED') ON CONFLICT DO NOTHING RETURNING id",[KEY]);
 if(!reserved.rowCount)return {status:'AI_SAMPLE_ALREADY_ATTEMPTED'};
 try{
 const model='gpt-image-2.5-sunburst';
 const res=await fetcher('https://api.openai.com/v1/images/generations',{method:'POST',redirect:'error',signal:AbortSignal.timeout(180000),headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({model,n:1,size:'1024x1536',quality:'medium',output_format:'png',prompt:'Original premium international fashion magazine editorial photograph, a fictional adult woman wearing a beautifully tailored beige suit and ivory top, elegant minimalist accessories, refined outdoor European cafe, sophisticated natural warm light. Show face and complete outfit clearly, three-quarter composition, realistic textiles, tasteful photography, leave bottom third visually quiet for a headline overlay. No text, logos, trademarks or watermarks. Portrait composition.'})});
 if(!res.ok){let code='';try{const e=await res.json();const v=e.error?.code;if(typeof v==='string'&&/^[a-zA-Z0-9_]{1,80}$/.test(v))code='_'+v;}catch{}return await setResult('AI_SAMPLE_HTTP_'+res.status+code);}
 const data=await res.json();const b64=data.data?.[0]?.b64_json;if(typeof b64!=='string'||b64.length>28000000)throw Error('INVALID_IMAGE');
 const bytes=Buffer.from(b64,'base64');if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('INVALID_PNG');
 const {createCanvas,loadImage}=require('@napi-rs/canvas');const image=await loadImage(bytes);if(!image.width||!image.height||image.width*image.height>40000000)throw Error('INVALID_DIMENSIONS');
 function render(w,h){
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d'),scale=Math.max(w/image.width,h/image.height);
 ctx.drawImage(image,(w-image.width*scale)/2,(h-image.height*scale)/2,image.width*scale,image.height*scale);
 const g=ctx.createLinearGradient(0,h*.48,0,h);g.addColorStop(0,'rgba(35,21,47,0)');g.addColorStop(.6,'rgba(35,21,47,.91)');g.addColorStop(1,'#23152f');ctx.fillStyle=g;ctx.fillRect(0,h*.48,w,h*.52);
 ctx.fillStyle='rgba(35,21,47,.85)';ctx.fillRect(0,0,w,Math.round(h*.095));ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='bold 34px sans-serif';ctx.fillText('PASARELA STUDIO INTERNACIONAL',w/2,Math.round(h*.06),w-100);
 ctx.fillStyle='#e91e8f';ctx.fillRect(70,Math.round(h*.09),w-140,7);
 ctx.font='bold 70px serif';ctx.fillStyle='#fff';ctx.fillText('¿La elegancia',w/2,h*.74,w-120);ctx.fillText('depende del precio?',w/2,h*.74+82,w-120);
 ctx.fillStyle='#78b843';ctx.fillRect(w/2-130,h*.86,260,7);
 ctx.fillStyle='#fff';ctx.font='26px sans-serif';ctx.fillText('Imagen ilustrativa generada con IA',w/2,h*.92,w-120);
 return canvas.toBuffer('image/png');
 }
 const caption='Muestra privada de OpenAI Image. Texto de referencia, no generado por Claude.\n\n¿La elegancia depende del precio?\n\nImagen ilustrativa generada con IA.';
 await pool.query("INSERT INTO pasarela_viral_outbox_v1(key,theme,caption,story,feed,status) VALUES($1,$2,$3,$4,$5,'VISUAL_TEST') ON CONFLICT DO NOTHING",[KEY,'PRUEBA PRIVADA · Imagen OpenAI',caption,render(1080,1920),render(1080,1350)]);
 await setResult('AI_SAMPLE_READY');return {status:'AI_SAMPLE_READY',model};
 }catch{ return await setResult('AI_SAMPLE_FAILED_OR_UNCERTAIN'); }
}
module.exports={makeAISample};
