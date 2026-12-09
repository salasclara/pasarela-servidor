'use strict';
// Private, read-only view of actual outbox items. No publishing or generation endpoints.
const http=require('node:http');
const {createHash,timingSafeEqual}=require('node:crypto');
const {Pool}=require('pg');
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Link only the known evidence/photo URLs, escaping all other content.
function captionHtml(caption){
 return String(caption??'').split(/(https:\/\/(?:www\.pexels\.com\/photo\/[^\s<>"']+|www\.youtube\.com\/watch\?v=[\w-]{11}))/g).map((part,i)=>i%2?'<a href="'+escape(part)+'" target="_blank" rel="noopener noreferrer">'+escape(part)+'</a>':escape(part)).join('');
}
const VERSION='editorial-ai-only-2026-12-03-t';
const digest=s=>createHash('sha256').update(s).digest();
function authorized(header,password){
 if(typeof header!=='string'||!header.startsWith('Basic ')||header.length>2048)return false;
 try{return timingSafeEqual(digest(Buffer.from(header.slice(6),'base64').toString('utf8')),digest('pasarela:'+password));}catch{return false;}
}
function itemDetails(r){
 const e=r.visual_evidence||{},b=r.package_budget||{},a=r.analytics||{};
 const show=v=>Number.isSafeInteger(v)?String(v):'No disponible';
 const lines=[];
 if(Number.isInteger(e.score))lines.push('Calidad editorial: '+e.score+'/100 · '+(e.artStyle||'Estilo no registrado'));
 if(Number.isInteger(e.visualScore))lines.push('Calidad visual: '+e.visualScore+'/70 · Correspondencia: '+e.matchScore+'/30');
 if(b.estimated_micros!=null)lines.push('Costo estimado API: USD '+(Number(b.estimated_micros)/1000000).toFixed(4)+' · Solicitudes: '+b.paid_calls+(b.cost_unknown?' · Consumo pendiente de conciliación':''));
 if(r.status==='PUBLISHED')lines.push('Feed e historia: confirmados por el publicador');
 if(r.status==='PUBLISHED')lines.push('Facebook · Vistas de contenido: '+show(a.mediaViews)+' · Espectadores únicos: '+show(a.uniqueMediaViewers)+' · Reacciones: '+show(a.reactions)+' · Comentarios: '+show(a.comments)+' · Compartidos: '+show(a.shares)+(r.analytics_at?' · Medición: '+new Date(r.analytics_at).toISOString():' · Pendiente de medición'));
 return lines.length?'<p class="item-details">'+escape(lines.join('\n'))+'</p>':'';
}
function page(rows,diagnostic='',radar='Sin medición registrada',comparison=''){
 return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pasarela · Vista privada</title><style>body{font:16px system-ui,sans-serif;background:#f5f3f7;color:#23152f;margin:0}main{max-width:1000px;margin:auto;padding:24px}h1{font-size:24px}article{background:white;padding:20px;border-radius:12px;margin:18px 0;border-top:4px solid #e91e8f}small{color:#555}p{white-space:pre-wrap;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere}.comparison-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.comparison-grid article{min-width:0;overflow-wrap:anywhere}.item-details{background:#f4f0f7;padding:12px;border-radius:8px;font-size:14px}.images{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}figure{margin:0}img{width:100%;height:auto;display:block}figcaption{margin-bottom:8px;font-weight:600}@media(max-width:600px){.images{grid-template-columns:1fr}}</style></head><body><main><h1>Pasarela · Vista privada</h1><small>Versión: '+escape(VERSION)+' · '+escape(String(process.env.RAILWAY_GIT_COMMIT_SHA||'sin SHA').slice(0,12))+'</small><p>Contenido real almacenado por el motor. Solo lectura. Nuevo estándar: solo imágenes IA aprobadas; las piezas anteriores de Pexels no son elegibles.</p><p><strong>Radar YouTube:</strong> '+escape(radar)+'</p><p><strong>Generador editorial IA:</strong> '+escape(diagnostic)+'</p><p><a href="/">Actualizar</a> · <a href="/historial">Historial (incluye Pexels)</a> · <a href="/original-editorial">Original IA (si está disponible)</a> · <a href="/original-en-vivo-2">Segundo intento (privado)</a> · <a href="#comparacion">Comparar originales y huellas digitales</a> · <a href="/original-en-vivo-1">Primer intento (privado)</a></p>'+comparison+ (rows.length?rows.map(r=>'<article><h2>'+escape(r.theme)+'</h2><small>'+escape(r.created_at?.toISOString?.()||r.created_at)+' UTC · '+escape(r.status)+'</small>'+itemDetails(r)+'<p>'+captionHtml(r.caption)+'</p><div class="images">'+(r.has_feed?'<figure><figcaption>Feed</figcaption><img loading="lazy" src="/image/'+escape(r.key)+'/feed" alt="Imagen para feed"></figure>':'')+'<figure><figcaption>Historia</figcaption><img loading="lazy" src="/image/'+escape(r.key)+'/story" alt="Imagen para historia"></figure></div></article>').join(''):'<p>Todavía no hay nuevas piezas editoriales. Las anteriores están en Historial.</p>')+'</main></body></html>';
}
function comparisonSection(rows,{inline=false}={}){
 const items=rows.filter(r=>['LIVE-PILOT-1','LIVE-PILOT-2'].includes(r.day)).map(r=>{
 const raw=Buffer.isBuffer(r.raw_image)?r.raw_image:null;
 const sha=raw?createHash('sha256').update(raw).digest('hex'):null;
 const jpeg=raw&&raw.length>=24&&raw[0]===255&&raw[1]===216&&raw[2]===255;
 const url='/original-en-vivo-'+(r.day==='LIVE-PILOT-1'?'1':'2')+'?sha='+sha;
 // Only bounded JPEG bytes can be embedded, never user-authored HTML or arbitrary media.
 const src=inline&&jpeg&&raw.length<=4000000?'data:image/jpeg;base64,'+raw.toString('base64'):url;
 return {day:r.day,status:r.status,draft:r.draft_summary,review:r.review_diagnostic,sha,bytes:raw?.length||0,src};
 });
 const first=items.find(x=>x.day==='LIVE-PILOT-1'),second=items.find(x=>x.day==='LIVE-PILOT-2');
 const verdict=first?.sha&&second?.sha?(first.sha===second.sha?'MISMO ARCHIVO JPEG (SHA-256 idéntico)':'ARCHIVOS JPEG DISTINTOS (SHA-256 diferente; pueden parecerse visualmente)'):'Comparación no disponible: falta un original.';
 return '<section id="comparacion"><h2>Comparación privada de los intentos</h2><p><strong>'+escape(verdict)+'</strong></p><p>Huellas calculadas directamente sobre los originales almacenados. Sin llamadas a generadores ni evaluadores.</p><div class="comparison-grid">'+items.map(r=>'<article><h3>'+escape(r.day)+'</h3><p>'+escape(r.status)+'</p><p>SHA-256: '+escape(r.sha||'No disponible')+'<br>Bytes: '+r.bytes+'</p><p>Tema: '+escape(r.draft?.headline||'No registrado')+'<br>Descripción visual: '+escape(r.draft?.subject||'No registrada')+'<br>Estilo: '+escape(r.draft?.artStyle||'No registrado')+'</p>'+(r.sha?'<img src="'+escape(r.src)+'" alt="Original '+escape(r.day)+'">':'')+'<pre>'+escape(r.review?JSON.stringify(r.review,null,2):'Evaluación detallada no disponible')+'</pre></article>').join('')+'</div></section>';
}
function compareOriginals(rows){
 return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Comparación de originales</title><style>body{font:16px system-ui;background:#f5f3f7;color:#23152f;margin:16px}main{max-width:1100px;margin:auto}.comparison-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}article{background:#fff;padding:14px;border-radius:8px;overflow-wrap:anywhere}img{width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><main><a href="/">Volver al panel</a>'+comparisonSection(rows,{inline:true})+'</main></body></html>';
}
function startPrivatePreview({password=process.env.PASARELA_PREVIEW_PASSWORD,connectionString=process.env.TIKTOK_MCP_DATABASE_URL,port=8080}={}){
 if(!Number.isInteger(port)||port<1||port>65535){console.log(JSON.stringify({status:'PRIVATE_PREVIEW_DISABLED'}));return null;}
 const configured=typeof password==='string'&&password.length>=32&&!!connectionString;
 let pool=null;
 function getPool(){if(!pool){pool=new Pool({connectionString,max:2,connectionTimeoutMillis:5000,statement_timeout:8000,options:'-c default_transaction_read_only=on'});pool.on('error',()=>console.log(JSON.stringify({status:'PRIVATE_PREVIEW_DB_ERROR'})));}return pool;}
 let modelStatus='Consulta de modelo pendiente';
 if(process.env.PASARELA_AI_EDITORIAL_ENABLED==='yes'){require('./PasarelaAIEditorialV1').checkModelAccess().then(status=>{modelStatus=status;}).catch(()=>{modelStatus='MODEL_CHECK_ERROR';});}else modelStatus='Generador desactivado';
 let invalid=0,windowStart=Date.now();
 const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store, private');
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
 res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
 const send=(code,body,type='text/plain; charset=utf-8')=>{res.writeHead(code,{'Content-Type':type});res.end(body);};
 if(req.method!=='GET'){send(405,'Method not allowed');return;}
 const pathname=(req.url||'').split('?')[0];
 if(pathname==='/healthz'){send(200,'OK');return;}
 if(!configured){send(503,'Vista privada no configurada');return;}
 if(Date.now()-windowStart>=60000){windowStart=Date.now();invalid=0;}
 if(!authorized(req.headers.authorization,password)){
 if(++invalid>30){send(429,'Too many attempts');return;}
 res.setHeader('WWW-Authenticate','Basic realm="Pasarela privada", charset="UTF-8"');send(401,'Acceso privado');return;}
 try{
 if(pathname==='/'||pathname==='/radar'||pathname==='/historial'){
 const q=await getPool().query("SELECT key,theme,caption,CASE WHEN status='PREVIEW' AND caption LIKE '% / Pexels%' THEN 'BLOQUEADO · PEXELS' ELSE status END AS status,created_at,feed IS NOT NULL AS has_feed FROM pasarela_viral_outbox_v1 WHERE ($1::boolean OR (caption NOT LIKE '% / Pexels%' AND (status='VISUAL_TEST' OR caption LIKE '%Imagen editorial ilustrativa generada con IA%'))) ORDER BY created_at DESC,key LIMIT 8",[pathname==='/historial']);
 let diagnostic=process.env.OPENAI_API_KEY?'Clave configurada; sin intento registrado':'Clave no configurada';
 if(q.rows.some(r=>r.theme==='PRUEBA PRIVADA · Imagen OpenAI'))diagnostic='Imagen generada correctamente';
 else {try{const a=await getPool().query("SELECT result FROM pasarela_ai_sample_attempts_v3 ORDER BY created_at DESC LIMIT 1");if(a.rows[0])diagnostic=a.rows[0].result;}catch{diagnostic=process.env.OPENAI_API_KEY?'Diagnóstico aún no disponible':'Clave no configurada';}}
 if(process.env.PASARELA_AI_EDITORIAL_ENABLED!=='yes')diagnostic='Generador editorial desactivado · no se realizan solicitudes de pago';else {try{const a=(await getPool().query('SELECT day,status FROM pasarela_ai_editorial_attempts_v1 ORDER BY created_at DESC LIMIT 1')).rows[0];diagnostic=(a?a.day+' · '+a.status:'Generador habilitado · sin intento registrado')+(process.env.PASARELA_AI_EDITORIAL_PUBLISH_ENABLED==='yes'?' · Envío habilitado':' · Prueba privada; envío bloqueado');}catch{diagnostic='Generador habilitado · sin intento registrado';}}
 diagnostic+='\nAcceso al modelo (sin generar imágenes): '+modelStatus;
 diagnostic+='\nPresupuesto objetivo Pasarela: USD 20/mes (hasta USD 15 en API y USD 5 previstos para Railway). Los cargos calculados no son facturas.';
 diagnostic+='\nEvaluador nuevo: DIGITAL_MAGAZINE_V2 · calidad visual /70, correspondencia /30, total mínimo 85. Recuperación automática: '+(process.env.PASARELA_EDITORIAL_RECOVERY_ENABLED==='yes'?'habilitada para futuras piezas elegibles':'preparada, aún desactivada')+'.';
 try{const c=(await getPool().query("SELECT status,image_sha256,diagnostic,provider_usage FROM pasarela_quality_calibration_v2 WHERE id='CALIBRATION-V2-LIVE-PILOT-2'")).rows[0];if(c){diagnostic+='\nReevaluación privada (sin imagen nueva): '+c.status;if(c.diagnostic)diagnostic+='\nResultado nuevo: '+JSON.stringify(c.diagnostic);if(c.provider_usage)diagnostic+='\nConsumo Claude reportado: '+JSON.stringify(c.provider_usage);}}catch{}
 try{const u=(await getPool().query("SELECT count(*) FILTER (WHERE day LIKE 'LIVE-PILOT-%')::int AS attempts,count(*) FILTER (WHERE day LIKE 'LIVE-PILOT-%' AND raw_image IS NOT NULL)::int AS stored,count(*) FILTER (WHERE day LIKE 'LIVE-PILOT-%' AND status='AI_EDITORIAL_REJECTED')::int AS rejected FROM pasarela_ai_editorial_attempts_v1 WHERE date_trunc('month',created_at AT TIME ZONE 'America/Chicago')=date_trunc('month',now() AT TIME ZONE 'America/Chicago')")).rows[0];if(u)diagnostic+='\nConsumo mensual registrado · intentos en vivo: '+u.attempts+' · originales guardados: '+u.stored+' · rechazados: '+u.rejected;}catch{}
 try{const live=(await getPool().query("SELECT day,status FROM pasarela_ai_editorial_attempts_v1 WHERE day IN ('LIVE-PILOT-1','LIVE-PILOT-2') ORDER BY day")).rows;for(const a of live)diagnostic+='\n'+a.day+': '+a.status;}catch{}
 try{const d=(await getPool().query("SELECT draft_summary,review_diagnostic FROM pasarela_ai_editorial_attempts_v1 WHERE day='LIVE-PILOT-2'")).rows[0];if(d?.draft_summary)diagnostic+='\nTema evaluado: '+d.draft_summary.headline+' · Estilo: '+(d.draft_summary.artStyle||'no registrado');if(d?.review_diagnostic)diagnostic+='\nDetalle de evaluación en vivo: '+JSON.stringify(d.review_diagnostic);}catch{}
 diagnostic+='\nProducción programada con reserva previa: '+(process.env.PASARELA_PRODUCTION_ENABLED==='yes'?'solicitada (sujeta a configuración y presupuesto)':'desactivada hasta configurar el presupuesto')+' · 90 minutos antes de cada horario.';
 try{const b=(await getPool().query("SELECT count(*)::int AS packages,coalesce(sum(CASE WHEN status='SETTLED' THEN estimated_micros ELSE reserved_cents::bigint*10000 END),0)::text AS committed FROM pasarela_production_budget_v1 WHERE month=to_char(now() AT TIME ZONE 'America/Chicago','YYYY-MM')")).rows[0];if(b)diagnostic+='\nPaquetes reservados este mes: '+b.packages+' · USD comprometidos (consumo conciliado + reservas activas): '+(Number(b.committed)/1000000).toFixed(4);}catch{}
 try{const x=(await getPool().query("SELECT coalesce(sum(estimated_micros),0)::text AS micros,count(*) FILTER(WHERE cost_unknown OR estimated_micros>reserved_cents::bigint*10000)::int AS exceptions,coalesce(sum(paid_calls),0)::int AS calls FROM pasarela_production_budget_v1 WHERE month=to_char(now() AT TIME ZONE 'America/Chicago','YYYY-MM')")).rows[0];if(x)diagnostic+='\nConsumo API calculado desde tokens (no factura): USD '+(Number(x.micros)/1000000).toFixed(4)+' · solicitudes: '+x.calls+' · incidencias que bloquean nuevos paquetes: '+x.exceptions;}catch{}
 diagnostic+='\nMáximo de paquetes de producción autorizados este mes: '+(process.env.PASARELA_PRODUCTION_MAX_PACKAGES||'1')+' (además del tope monetario).';
 diagnostic+='\nFacebook Analytics: '+(process.env.PASARELA_FACEBOOK_ANALYTICS_ENABLED==='yes'?'habilitado, sujeto a permisos de Meta':'preparado, pendiente de activación')+'.';
 try{
 const details=(await getPool().query("SELECT o.key,o.visual_evidence,(SELECT jsonb_build_object('estimated_micros',b.estimated_micros,'paid_calls',b.paid_calls,'cost_unknown',b.cost_unknown) FROM pasarela_ai_editorial_attempts_v1 a JOIN pasarela_production_budget_v1 b ON b.id=a.day WHERE (a.full_draft->>'contentKey'=o.key OR a.recovery_diagnostic->'draft'->>'contentKey'=o.key) ORDER BY a.created_at DESC LIMIT 1) AS package_budget FROM pasarela_viral_outbox_v1 o WHERE o.key=ANY($1::text[])",[q.rows.map(r=>r.key)])).rows;
 for(const row of q.rows)Object.assign(row,details.find(d=>d.key===row.key)||{});
 }catch{}
 try{
 const snapshots=(await getPool().query("SELECT DISTINCT ON(item_key) item_key,metrics,observed_at FROM pasarela_facebook_analytics_v1 WHERE item_key=ANY($1::text[]) AND status<>'READ_RESERVED' ORDER BY item_key,observed_at DESC",[q.rows.map(r=>r.key)])).rows;
 for(const row of q.rows){const a=snapshots.find(d=>d.item_key===row.key);if(a){row.analytics=a.metrics;row.analytics_at=a.observed_at;}}
 }catch{}
 diagnostic+='\nDirección artística: Fashion Editorial · Flat Lay Editorial · Street Style · Luxury Detail · Beauty Editorial.';
 diagnostic+='\nDiseño editorial: '+(q.rows.some(r=>r.caption?.includes('MAGAZINE_LAYOUT_V3'))?'MAGAZINE_LAYOUT_V3 listo · feed a sangre e historia con zonas seguras':'MAGAZINE_LAYOUT_V3 pendiente de vista previa');
 try{const review=(await getPool().query("SELECT status,review_evidence FROM pasarela_ai_editorial_attempts_v1 WHERE day='PILOT-3-REVIEW'")).rows[0];if(review){diagnostic+='\nEvaluación Claude: '+review.status;if(review.review_evidence?.criteria)diagnostic+='\nPuntuación: '+review.review_evidence.score+'/100 · '+Object.entries(review.review_evidence.criteria).map(([k,v])=>k+': '+v).join(' · ');}}catch{}
 let radar=process.env.YOUTUBE_API_KEY?'Clave configurada; sin medición registrada':'Falta YOUTUBE_API_KEY';
 try{const r=(await getPool().query('SELECT status,measured_count,above_threshold,qualified_count,observed_at FROM pasarela_measured_health_v1 WHERE id=1')).rows[0];if(r)radar=[r.status,'Videos medidos: '+(r.measured_count??'—'),'Con 100.000 vistas: '+(r.above_threshold??'—'),'Con crecimiento comprobado: '+(r.qualified_count??'—'),'Última medición: '+(r.observed_at?.toISOString?.()||r.observed_at)].join('\n');}catch{}
 if(pathname==='/radar'){send(200,VERSION+'\n'+radar);return;}
 let comparison='';
 if(pathname==='/'){
 try{const originals=(await getPool().query("SELECT day,status,CASE WHEN octet_length(raw_image)<=18000000 THEN raw_image ELSE NULL END AS raw_image,draft_summary,review_diagnostic FROM pasarela_ai_editorial_attempts_v1 WHERE day IN ('LIVE-PILOT-1','LIVE-PILOT-2') ORDER BY day")).rows;comparison=comparisonSection(originals,{inline:true});}
 catch{comparison='<section id="comparacion"><h2>Comparación privada</h2><p>Los originales no se pudieron consultar en esta solicitud.</p></section>';}
 }
 send(200,page(q.rows,diagnostic,radar,comparison),'text/html; charset=utf-8');return;
 }
 if(pathname==='/comparar-intentos'){
 const originals=(await getPool().query("SELECT day,status,raw_image,draft_summary,review_diagnostic FROM pasarela_ai_editorial_attempts_v1 WHERE day IN ('LIVE-PILOT-1','LIVE-PILOT-2') ORDER BY day")).rows;
 const html=compareOriginals(originals);
 send(200,html,'text/html; charset=utf-8');return;
 }
 if(pathname==='/original-editorial'||pathname==='/original-en-vivo'||pathname==='/original-en-vivo-1'||pathname==='/original-en-vivo-2'){
 let row;try{row=(await getPool().query('SELECT raw_image FROM pasarela_ai_editorial_attempts_v1 WHERE day=$1',[pathname==='/original-en-vivo-1'?'LIVE-PILOT-1':pathname==='/original-editorial'?'PILOT-3-JPEG':'LIVE-PILOT-2'])).rows[0];}catch{}
 const b=row?.raw_image;
 if(!Buffer.isBuffer(b)||b.length<24||b.length>18000000||b[0]!==255||b[1]!==216||b[2]!==255){send(404,'No hay original JPEG disponible');return;}
 res.setHeader('X-Pasarela-Image-SHA256',createHash('sha256').update(b).digest('hex'));
 send(200,b,'image/jpeg');return;
 }
 const match=/^\/image\/([a-f0-9]{64})\/(feed|story)$/.exec(pathname);
 if(match){const q=await getPool().query('SELECT '+(match[2]==='feed'?'feed':'story')+' AS image FROM pasarela_viral_outbox_v1 WHERE key=$1',[match[1]]);const b=q.rows[0]?.image;if(!Buffer.isBuffer(b)||b.length>20000000||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'){send(404,'Imagen no disponible');return;}send(200,b,'image/png');return;}
 send(404,'No encontrado');
 }catch{send(503,'Vista previa temporalmente no disponible');}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;server.maxConnections=20;
 server.on('error',()=>console.log(JSON.stringify({status:'PRIVATE_PREVIEW_LISTEN_FAILED'})));
 server.listen(port,'0.0.0.0',()=>console.log(JSON.stringify({status:'PRIVATE_PREVIEW_READY',port,version:VERSION,commit:String(process.env.RAILWAY_GIT_COMMIT_SHA||'').slice(0,12)})));
 return ()=>{server.close();if(pool)pool.end().catch(()=>{});};
}
module.exports={authorized,page,startPrivatePreview,captionHtml,compareOriginals,comparisonSection,itemDetails};
