'use strict';
// Local-only recomposition of previously approved sample; no external API requests.
const {createHash}=require('node:crypto');
const {decodeEditorialJPEG}=require('./PasarelaJPEGDecodeV1');
const {composeEditorialLayout,VERSION}=require('./PasarelaEditorialLayoutV2');
const KEY=createHash('sha256').update('pasarela:PILOT-3-JPEG').digest('hex');
const HEADLINE='Verde esmeralda: elegancia coordinada en pareja';
const CREDIT='Imagen editorial ilustrativa generada con IA';
async function refreshApprovedLayout({pool,env=process.env,decode=decodeEditorialJPEG,render=composeEditorialLayout}={}){
 if(!pool||env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes')return {status:'LAYOUT_REFRESH_DISABLED'};
 const row=(await pool.query("SELECT s.raw_image,r.review_evidence FROM pasarela_ai_editorial_attempts_v1 s JOIN pasarela_ai_editorial_attempts_v1 r ON r.day='PILOT-3-REVIEW' WHERE s.day='PILOT-3-JPEG'")).rows[0];
 const raw=row?.raw_image,e=row?.review_evidence;
 if(!Buffer.isBuffer(raw)||!e||e.approved!==true||e.kind!=='AI_EDITORIAL_V1'||!Number.isInteger(e.score)||e.score<85||e.imageSha256!==createHash('sha256').update(raw).digest('hex'))return {status:'LAYOUT_APPROVAL_UNAVAILABLE'};
 const old=(await pool.query("SELECT caption FROM pasarela_viral_outbox_v1 WHERE key=$1 AND status='VISUAL_TEST'",[KEY])).rows[0];
 if(old?.caption?.includes(VERSION))return {status:'LAYOUT_ALREADY_READY'};
 const image=await decode(raw),photo={image,credit:CREDIT};
 const feed=render(photo,HEADLINE,1080,1350),story=render(photo,HEADLINE,1080,1920);
 const caption=HEADLINE+'\n\n'+CREDIT+'\n\nEvaluación automática Claude: '+e.score+'/100. Diseño '+VERSION+'. Prueba privada, no autorizada para publicación.';
 const update=await pool.query("UPDATE pasarela_viral_outbox_v1 SET caption=$2,feed=$3,story=$4 WHERE key=$1 AND status='VISUAL_TEST' RETURNING key",[KEY,caption,feed,story]);
 return {status:update.rowCount?'LAYOUT_V3_READY_'+e.score:'LAYOUT_TEST_ROW_NOT_FOUND'};
}
module.exports={refreshApprovedLayout};
