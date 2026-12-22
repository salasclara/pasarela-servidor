'use strict';
// Latina 768 Services — autopublicador aislado (marketing, IA y automatización para pequeñas empresas).
// Mismo patrón que Maravillas / Amar es: texto con Claude, imagen con OpenAI + rótulo propio en canvas,
// foto en la página de Facebook y copia en Instagram (cuenta Business vinculada a la página).
// Solo con LATINA768_ENABLED=yes. Credenciales propias: LATINA768_PAGE_ID, LATINA768_PAGE_TOKEN
// (token de PÁGINA con pages_manage_posts + instagram_content_publish). Nunca usa tokens de otras marcas.
// Tabla latina768_publicaciones (una fila por día y franja): sin duplicados y sobrevive a reinicios.
const { fechaCentral } = require('./MaravillasV1');
const { horaMinCentral } = require('./MaravillasReelV1');
const { adaptarCaption } = require('./AmarEsInstagramV1');

const G = 'https://graph.facebook.com/v19.0/';
const VENTANA_MIN = 50;

// 10 a. m.: lidera el español · 4 p. m.: lidera el inglés. Ambas publicaciones son bilingües.
const FRANJAS = [
  { key: 'manana', min: 10 * 60, idioma: 'es' },
  { key: 'tarde', min: 16 * 60, idioma: 'en' },
];

const PILARES = [
  { key: 'tip-marketing', guia: 'Un consejo de marketing digital concreto y aplicable hoy (redes sociales, Google Business Profile, reseñas, WhatsApp, anuncios con poco presupuesto).' },
  { key: 'herramienta-ia', guia: 'Una forma práctica de usar inteligencia artificial en un pequeño negocio (redactar respuestas, crear contenido, atender clientes, analizar ventas). Sin nombrar marcas de IA concretas salvo que sea imprescindible.' },
  { key: 'automatizacion', guia: 'Un proceso que un negocio pequeño puede automatizar (citas, recordatorios, seguimiento de clientes, facturas, respuestas automáticas), cómo funciona y qué problema le quita de encima, sin cuantificar el ahorro.' },
  { key: 'mito-realidad', guia: 'Formato "Mito vs. Realidad" sobre marketing, IA o automatización para negocios pequeños.' },
  { key: 'checklist', guia: 'Una mini lista de 3 a 5 puntos (checklist) que el dueño de un negocio puede revisar hoy.' },
  { key: 'error-comun', guia: 'Un error común que cometen los negocios pequeños en su presencia digital y cómo corregirlo.' },
  { key: 'pregunta', guia: 'Una pregunta que invite a comentar, acompañada de una reflexión útil (sin datos ni estadísticas) sobre crecer un negocio con tecnología.' },
];

const ESCENAS = [
  'latina small business owner smiling while using a laptop in her bakery, warm light',
  'hispanic barber reviewing appointments on a tablet in a modern barbershop',
  'small restaurant owner checking a smartphone with notifications, cozy interior',
  'diverse small team planning a marketing campaign around a table with sticky notes',
  'clean desk with laptop showing abstract charts, coffee and notebook, morning light',
  'woman entrepreneur recording a short video with a smartphone on a tripod in her boutique',
  'mechanic shop owner answering customer messages on a phone, friendly atmosphere',
  'abstract futuristic visualization of connected workflow nodes and gears, purple and teal glow',
  'hands typing on a laptop with soft holographic icons of chat, calendar and email floating',
  'beauty salon owner showing a client a booking app on a tablet',
];

const BRAND = {
  nombre: 'LATINA 768 SERVICES',
  sub: 'MARKETING  ·  IA  ·  AUTOMATIZACIÓN',
  colorFondo: '#1B1035',
  colorAcento: '#F2A33A',
  colorTexto: '#FFFFFF',
  hashtags: '#Latina768 #MarketingDigital #InteligenciaArtificial #Automatizacion #PequenasEmpresas #SmallBusiness #AIForBusiness #EmprendedoresLatinos',
};

function habilitado(env = process.env) {
  return env.LATINA768_ENABLED === 'yes' && !!env.LATINA768_PAGE_ID && !!env.LATINA768_PAGE_TOKEN;
}
function franjaActual(min) { return FRANJAS.find(f => min >= f.min && min < f.min + VENTANA_MIN) || null; }

// Pilar por día del año + franja: rota sin repetir dentro del mismo día.
function pilarDelDia(fecha, franjaKey) {
  const d = new Date(fecha + 'T12:00:00Z');
  const dia = Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5);
  return PILARES[(dia * 2 + (franjaKey === 'tarde' ? 1 : 0)) % PILARES.length];
}

async function asegurarTabla(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS latina768_publicaciones (fecha_central DATE NOT NULL, franja TEXT NOT NULL,
    estado TEXT NOT NULL, pilar TEXT, titulo TEXT, fb_post_id TEXT, ig_media_id TEXT, error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (fecha_central, franja))`);
}

async function titulosRecientes(pool, n = 25) {
  try {
    const r = await pool.query(`SELECT titulo FROM latina768_publicaciones WHERE titulo IS NOT NULL ORDER BY created_at DESC LIMIT ${n}`);
    return r.rows.map(x => x.titulo);
  } catch { return []; }
}

// ── Control de afirmaciones sin fuente ────────────────────────────────────
// Estricto a propósito: el texto sale a nombre de la empresa y nadie lo revisa antes de publicarse.
const NUM = '(?:\\d[\\d.,]*|un[ao]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|media|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|half)';
const AFIRMACIONES = [
  /\b(?:estudios?|investigaci[oó]n(?:es)?|encuestas?|estad[ií]sticas?|studies|study|research|surveys?|statistics|stats)(?![\p{L}])/iu,
  /\b(?:seg[uú]n|according to)(?![\p{L}])/iu,
  /(?:est[aá] (?:demostrado|comprobado)|datos (?:muestran|indican|demuestran)|expertos (?:dicen|afirman|aseguran)|proven to|data shows?|experts (?:say|agree))/iu,
  /\d[\d.,]*\s*(?:%|por ciento|percent)/iu,
  /[$€]\s*\d|\d\s*(?:d[oó]lares|dollars|usd)(?![\p{L}])/iu,
  /\d[\d.,]*\s*(?:x(?![\p{L}])|veces|times)/iu,
  new RegExp('(?<![\\p{L}])' + NUM + '\\s+(?:de cada|out of|in every)\\s+' + NUM, 'iu'),
  new RegExp('(?<![\\p{L}\\d])(?:\\d[\\d.,]*|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty)\\+?\\s*(?:horas?|minutos?|d[ií]as?|semanas?|meses|hours?|minutes?|mins?|days?|weeks?|months?)(?![\\p{L}])', 'iu'),
  /(?<![\p{L}])(?:el (?:doble|triple)|duplica\p{L}*|triplica\p{L}*|twice as|doubles?|triples?)(?![\p{L}])/iu,
];
// Devuelve el fragmento problemático, o null si el texto está limpio.
function afirmacionSinFuente(texto) {
  for (const re of AFIRMACIONES) { const m = String(texto || '').match(re); if (m) return m[0]; }
  return null;
}

const MAX_INTENTOS_TEXTO = 3;
// Reescribe hasta 3 veces; si sigue habiendo cifras o estudios, lanza error y esa franja no se publica.
async function generarTexto(opciones) {
  const rechazos = [];
  for (let i = 0; i < MAX_INTENTOS_TEXTO; i++) {
    let d;
    try { d = await pedirTexto({ ...opciones, rechazos }); }
    catch (e) {
      // JSON mal formado o incompleto: se vuelve a pedir. Otros errores (saldo, red) se lanzan.
      if (!(e instanceof SyntaxError) && e.message !== 'JSON incompleto de Claude') throw e;
      console.warn('[Latina768] JSON de Claude no válido, reintento:', e.message);
      if (i === MAX_INTENTOS_TEXTO - 1) throw e;
      continue;
    }
    const mal = afirmacionSinFuente([d.titulo_es, d.titulo_en, d.caption].join('\n'));
    if (!mal) return d;
    rechazos.push(mal);
    console.warn('[Latina768] texto rechazado, afirmación sin fuente:', mal);
  }
  throw new Error('texto con cifras o estudios sin fuente, no se publica: ' + rechazos.join(' | '));
}

// ── Texto (Claude) ────────────────────────────────────────────────────────
async function pedirTexto({ pilar, idioma, evitar = [], rechazos = [], env = process.env, fetchImpl = globalThis.fetch }) {
  const primero = idioma === 'en' ? 'inglés' : 'español';
  const segundo = idioma === 'en' ? 'español' : 'inglés';
  const prompt = `Eres la voz de Latina 768 Services, agencia que ayuda a pequeñas empresas (sobre todo latinas en EE. UU.) con marketing digital, inteligencia artificial y automatización. Tono cercano, profesional, práctico y optimista. Nada de promesas exageradas.

REGLA OBLIGATORIA, en los dos idiomas y también en los titulares: no cites estudios, encuestas, expertos ni estadísticas, y no uses porcentajes, importes, multiplicadores ("el doble", "3x") ni cantidades de tiempo ("5 horas", "30 minutos"), ni siquiera como ejemplo. Explica el beneficio con palabras ("menos tareas repetitivas", "más tiempo para tus clientes"). Sí puedes numerar los puntos de una lista.${rechazos.length ? '\nTus versiones anteriores se rechazaron por contener: ' + rechazos.map(x => '"' + x + '"').join(', ') + '. No lo repitas.' : ''}

TEMA DE HOY: ${pilar.guia}
No repitas estos títulos recientes: ${evitar.length ? evitar.join(' | ') : '(ninguno)'}

Devuelve SOLO un JSON válido con estas claves:
- "titulo_es": titular corto en español para la imagen (máx. 7 palabras, sin emojis)
- "titulo_en": el mismo titular en inglés (máx. 7 palabras, sin emojis)
- "caption": texto para Facebook/Instagram. Primero en ${primero} (3-5 frases o viñetas con emojis moderados), luego una línea "— — —", luego la versión en ${segundo}. Termina con una llamada a la acción bilingüe suave (comentar, guardar o escribir por mensaje). Sin hashtags.
- "escena": descripción breve EN INGLÉS de una foto de stock que encaje (personas de negocios pequeños, tecnología), sin texto en la imagen.`;
  const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY || '', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: env.LATINA768_TEXT_MODEL || 'claude-sonnet-4-6', max_tokens: 1200, messages: [{ role: 'user', content: prompt }] }),
  });
  const j = await r.json();
  const txt = (j.content || []).map(c => c.text || '').join('');
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Claude sin JSON: ' + JSON.stringify(j.error || txt).slice(0, 200));
  const d = JSON.parse(m[0]);
  if (!d.titulo_es || !d.titulo_en || !d.caption) throw new Error('JSON incompleto de Claude');
  return d;
}

// ── Imagen (OpenAI) + rótulo de marca ─────────────────────────────────────
async function generarFondo({ escena, env = process.env, fetchImpl = globalThis.fetch }) {
  if (!env.OPENAI_API_KEY) return null;
  const base = escena || ESCENAS[Math.floor(Math.random() * ESCENAS.length)];
  const prompt = 'Photorealistic, modern, optimistic business photograph. Scene: ' + base +
    '. Natural light, vibrant but professional colors, shallow depth of field, clean composition with calm space in the upper area for a text overlay. No text, no letters, no logos, no watermarks, no screens with readable text.';
  try {
    const r = await fetchImpl('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.OPENAI_API_KEY },
      body: JSON.stringify({ model: env.LATINA768_IMAGE_MODEL || env.MARAVILLAS_IMAGE_MODEL || 'gpt-image-2.5-sunburst', prompt, n: 1, size: '1024x1024', quality: env.LATINA768_IMAGE_QUALITY || 'medium' }),
    });
    const j = await r.json();
    const b64 = j && j.data && j.data[0] && j.data[0].b64_json;
    if (!b64) { console.error('[Latina768-AI] sin imagen:', JSON.stringify(j).slice(0, 200)); return null; }
    return Buffer.from(b64, 'base64');
  } catch (e) { console.error('[Latina768-AI] error:', e.message); return null; }
}

function partirLineas(ctx, texto, ancho) {
  const out = []; let linea = '';
  for (const w of String(texto).split(/\s+/)) {
    const t = linea ? linea + ' ' + w : w;
    if (ctx.measureText(t).width > ancho && linea) { out.push(linea); linea = w; } else linea = t;
  }
  if (linea) out.push(linea);
  return out;
}

async function componerImagen({ fondo, tituloPrincipal, tituloSecundario }) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const S = 1080, c = createCanvas(S, S), ctx = c.getContext('2d');
  ctx.fillStyle = BRAND.colorFondo; ctx.fillRect(0, 0, S, S);
  if (fondo) {
    // Igual que Maravillas / Amar es: cargar la imagen IA desde archivo temporal.
    const fs = require('fs'), tmp = require('path').join(require('os').tmpdir(), 'latina768_' + Date.now() + '.png');
    try { fs.writeFileSync(tmp, fondo); ctx.drawImage(await loadImage(tmp), 0, 0, S, S); }
    catch (e) { console.error('[Latina768] fondo inválido:', e.message); }
    finally { try { fs.unlinkSync(tmp); } catch (_) {} }
  }
  // Degradado superior para legibilidad
  const g = ctx.createLinearGradient(0, 0, 0, 620);
  g.addColorStop(0, 'rgba(27,16,53,0.94)'); g.addColorStop(0.7, 'rgba(27,16,53,0.6)'); g.addColorStop(1, 'rgba(27,16,53,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, 620);
  // Marca
  ctx.fillStyle = BRAND.colorAcento; ctx.fillRect(70, 70, 8, 64);
  ctx.textAlign = 'left'; ctx.fillStyle = BRAND.colorTexto; ctx.font = 'bold 34px Roboto';
  ctx.fillText(BRAND.nombre, 96, 104);
  ctx.fillStyle = BRAND.colorAcento; ctx.font = 'bold 20px Roboto';
  ctx.fillText(BRAND.sub, 96, 132);
  // Titulares
  ctx.fillStyle = BRAND.colorTexto; ctx.font = 'bold 74px Roboto';
  let y = 250;
  for (const l of partirLineas(ctx, tituloPrincipal, 920).slice(0, 3)) { ctx.fillText(l, 70, y); y += 86; }
  ctx.fillStyle = BRAND.colorAcento; ctx.font = 'bold 40px Roboto';
  y += 6;
  for (const l of partirLineas(ctx, tituloSecundario, 920).slice(0, 2)) { ctx.fillText(l, 70, y); y += 50; }
  // Pie
  ctx.fillStyle = 'rgba(27,16,53,0.88)'; ctx.fillRect(0, S - 84, S, 84);
  ctx.fillStyle = BRAND.colorTexto; ctx.font = 'bold 26px Roboto'; ctx.textAlign = 'center';
  ctx.fillText('Latina 768 Services  ·  Small Business Growth', S / 2, S - 32);
  return c.toBuffer('image/png');
}

// ── Facebook + Instagram ──────────────────────────────────────────────────
async function publicarFacebook({ png, caption, env = process.env, fetchImpl = globalThis.fetch }) {
  const fd = new FormData();
  fd.append('source', new Blob([png], { type: 'image/png' }), 'latina768.png');
  fd.append('caption', caption);
  fd.append('access_token', env.LATINA768_PAGE_TOKEN);
  const j = await (await fetchImpl(G + env.LATINA768_PAGE_ID + '/photos', { method: 'POST', body: fd })).json();
  if (!j.id) throw new Error('Graph photos: ' + JSON.stringify(j.error || j).slice(0, 200));
  return { photoId: j.id, postId: j.post_id || j.id };
}

let _igId = null;
async function cuentaInstagram({ env = process.env, fetchImpl = globalThis.fetch }) {
  if (env.LATINA768_INSTAGRAM_USER_ID) return env.LATINA768_INSTAGRAM_USER_ID;
  if (_igId) return _igId;
  const d = await (await fetchImpl(G + env.LATINA768_PAGE_ID + '?fields=instagram_business_account{id,username}&access_token=' + encodeURIComponent(env.LATINA768_PAGE_TOKEN))).json();
  const ig = d.instagram_business_account;
  if (!ig || !ig.id) throw new Error('la página no tiene cuenta de Instagram Business vinculada' + (d.error ? ': ' + d.error.message : ''));
  console.log('[Latina768-Instagram] cuenta:', ig.username || ig.id);
  return (_igId = ig.id);
}

async function igPost(path, params, token, fetchImpl) {
  const j = await (await fetchImpl(G + path, { method: 'POST', body: new URLSearchParams({ ...params, access_token: token }) })).json();
  if (j.error || !j.id) throw new Error((j.error && j.error.message) || 'Instagram sin id');
  return j.id;
}

// Copia en Instagram de la foto ya publicada en Facebook. Nunca lanza ni se reintenta.
async function publicarInstagram({ photoId, caption, env = process.env, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  if (env.LATINA768_INSTAGRAM_ENABLED === 'no') return { ok: false, reason: 'desactivado' };
  try {
    const token = env.LATINA768_PAGE_TOKEN;
    const igId = await cuentaInstagram({ env, fetchImpl });
    const d = await (await fetchImpl(G + photoId + '?fields=images&access_token=' + encodeURIComponent(token))).json();
    const img = (d.images || []).find(x => x && x.source);
    if (!img) throw new Error('Facebook no devolvió la URL de la foto');
    const creation = await igPost(igId + '/media', { image_url: img.source, caption: adaptarCaption(caption) }, token, fetchImpl);
    for (let i = 0; i < 10; i++) {
      const s = await (await fetchImpl(G + creation + '?fields=status_code&access_token=' + encodeURIComponent(token))).json();
      if (s.status_code === 'FINISHED') {
        // "Media ID is not available" es transitorio y significa que no se publicó: reintentar es seguro.
        let id;
        for (let k = 0; ; k++) {
          try { id = await igPost(igId + '/media_publish', { creation_id: creation }, token, fetchImpl); break; }
          catch (e) { if (k >= 3 || !/Media ID is not available/i.test(e.message)) throw e; await sleep(5000); }
        }
        console.log('[Latina768-Instagram] ✅ publicado:', id);
        return { ok: true, id };
      }
      if (['ERROR', 'EXPIRED'].includes(s.status_code)) throw new Error('contenedor ' + s.status_code);
      await sleep(3000);
    }
    throw new Error('el contenedor no estuvo listo a tiempo');
  } catch (e) {
    console.error('[Latina768-Instagram] no publicado:', e.message);
    return { ok: false, reason: e.message };
  }
}

// ── Contenido completo (sin publicar) ─────────────────────────────────────
async function prepararContenido({ fecha, franja, pool, env = process.env, fetchImpl = globalThis.fetch }) {
  const pilar = pilarDelDia(fecha, franja.key);
  const texto = await generarTexto({ pilar, idioma: franja.idioma, evitar: pool ? await titulosRecientes(pool) : [], env, fetchImpl });
  const fondo = await generarFondo({ escena: texto.escena, env, fetchImpl });
  if (!fondo && env.OPENAI_API_KEY) throw new Error('sin imagen IA: no se publica');
  const [principal, secundario] = franja.idioma === 'en' ? [texto.titulo_en, texto.titulo_es] : [texto.titulo_es, texto.titulo_en];
  const png = await componerImagen({ fondo, tituloPrincipal: principal, tituloSecundario: secundario });
  const caption = texto.caption.trim() + '\n\n' + BRAND.hashtags;
  return { pilar: pilar.key, titulo: texto.titulo_es, caption, png };
}

let _ocupado = false;
async function tick({ pool, ahora = new Date(), env = process.env, fetchImpl = globalThis.fetch, sleep }) {
  if (!habilitado(env) || !pool || _ocupado) return;
  const franja = franjaActual(horaMinCentral(ahora));
  if (!franja) return;
  _ocupado = true;
  const fecha = fechaCentral(ahora);
  try {
    await asegurarTabla(pool);
    const ins = await pool.query(`INSERT INTO latina768_publicaciones (fecha_central, franja, estado) VALUES ($1,$2,'generando')
      ON CONFLICT (fecha_central, franja) DO NOTHING`, [fecha, franja.key]);
    if (!ins.rowCount) return; // ya se hizo (o se intentó) hoy: nunca se duplica
    const cerrar = (campos) => pool.query(`UPDATE latina768_publicaciones SET estado=$3, pilar=$4, titulo=$5, fb_post_id=$6, ig_media_id=$7, error=$8,
      updated_at=NOW() WHERE fecha_central=$1 AND franja=$2`,
      [fecha, franja.key, campos.estado, campos.pilar || null, campos.titulo || null, campos.fb || null, campos.ig || null, campos.error || null]);
    let c = {};
    try {
      c = await prepararContenido({ fecha, franja, pool, env, fetchImpl });
      const fb = await publicarFacebook({ png: c.png, caption: c.caption, env, fetchImpl });
      await cerrar({ estado: 'publicado', pilar: c.pilar, titulo: c.titulo, fb: fb.postId });
      console.log('[Latina768] ✅ Facebook', franja.key, fb.postId);
      const ig = await publicarInstagram({ photoId: fb.photoId, caption: c.caption, env, fetchImpl, sleep });
      await cerrar({ estado: 'publicado', pilar: c.pilar, titulo: c.titulo, fb: fb.postId, ig: ig.ok ? ig.id : null, error: ig.ok ? null : 'IG: ' + ig.reason });
    } catch (e) {
      console.error('[Latina768] ❌', franja.key, e.message);
      await cerrar({ estado: 'fallido', pilar: c.pilar, titulo: c.titulo, error: e.message });
    }
  } catch (e) {
    console.error('[Latina768] error de base de datos:', e.message);
  } finally { _ocupado = false; }
}

async function historial(pool, limite = 30) {
  await asegurarTabla(pool);
  return (await pool.query(`SELECT * FROM latina768_publicaciones ORDER BY fecha_central DESC, franja LIMIT $1`, [limite])).rows;
}

function _reset() { _igId = null; _ocupado = false; }
module.exports = { cuentaInstagram, afirmacionSinFuente, FRANJAS, PILARES, BRAND, habilitado, franjaActual, pilarDelDia, generarTexto, componerImagen, prepararContenido,
  publicarFacebook, publicarInstagram, tick, historial, _reset };
