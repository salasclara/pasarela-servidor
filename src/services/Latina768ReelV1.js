'use strict';
// Latina 768 Services — reel diario en español (aislado de las demás marcas).
// 18:30 Central: encarga el reel a Reels Factory (marca 'latina768', imágenes IA, voz Beatriz).
// 19:00 Central en adelante: si está listo y pasó calidad, lo publica como Reel de Facebook y lo copia a Instagram.
// Tabla propia latina768_reels (una fila por día): sobrevive a reinicios y evita duplicados.
// Mismo control que las fotos: si el texto cita estudios o cifras sin fuente, no se publica.
const { fechaCentral } = require('./MaravillasV1');
const { horaMinCentral, publicarReelFacebook } = require('./MaravillasReelV1');
const { publishInstagramReel } = require('./FancyReelsV1');
const { afirmacionSinFuente, cuentaInstagram } = require('./Latina768V1');
const { adaptarCaption } = require('./AmarEsInstagramV1');
const crypto = require('crypto');

const G = 'https://graph.facebook.com/v19.0/';
const HORA_ENCARGO = 18 * 60 + 30;
const HORA_PUBLICAR = 19 * 60;
const HORA_LIMITE = 20 * 60 + 30; // después de las 20:30 se da por fallido
const HASHTAGS = '#Latina768 #MarketingDigital #InteligenciaArtificial #Automatizacion #PequenasEmpresas #EmprendedoresLatinos';

const PILARES = [
  'Un consejo de marketing digital que el dueño puede aplicar hoy (reseñas, Google Business Profile, WhatsApp, redes).',
  'Un uso práctico de la inteligencia artificial en un negocio pequeño (responder mensajes, crear contenido, atender clientes).',
  'Un proceso que se puede automatizar (citas, recordatorios, seguimiento de clientes, respuestas automáticas) y qué problema quita.',
  'Mito vs. realidad sobre la IA o la automatización en negocios pequeños.',
  'Un error común en la presencia digital de un negocio y cómo corregirlo.',
  'Tres cosas que revisar hoy en el perfil digital de tu negocio.',
  'Cómo ahorrar tareas repetitivas con herramientas sencillas, sin saber de tecnología.',
];

function habilitado(env = process.env) {
  return env.LATINA768_REEL_ENABLED === 'yes' && !!env.REELS_FACTORY_URL && !!env.REELS_SERVICE_TOKEN
    && !!env.LATINA768_PAGE_ID && !!env.LATINA768_PAGE_TOKEN;
}

function construirTema(fecha) {
  const dia = Math.floor(Date.parse(fecha + 'T12:00:00Z') / 86400000);
  const pilar = PILARES[((dia % PILARES.length) + PILARES.length) % PILARES.length];
  return ('Reel en español para dueños de pequeñas empresas latinas en EE. UU. Gancho en la primera frase, consejo práctico y llamada final ' +
    'a escribirnos o guardar el reel. Prohibido citar estudios, encuestas, expertos o estadísticas, y usar porcentajes, importes, ' +
    'multiplicadores o cantidades de tiempo. Tema del día: ' + pilar).slice(0, 590);
}

function factory(pathname, opts = {}, env = process.env, fetchImpl = globalThis.fetch) {
  return fetchImpl(env.REELS_FACTORY_URL.replace(/\/$/, '') + pathname, {
    ...opts, headers: { Authorization: 'Bearer ' + env.REELS_SERVICE_TOKEN, ...(opts.headers || {}) },
  });
}

async function asegurarTabla(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS latina768_reels (fecha_central DATE PRIMARY KEY, estado TEXT NOT NULL, job_id TEXT,
    tema TEXT, fb_video_id TEXT, ig_media_id TEXT, error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
}

// MP4 servido por nosotros con un enlace de un solo uso mientras Instagram lo descarga
// (Instagram falla con la URL interna de Facebook; Fancy ya lo hace así).
const _videos = new Map();
function registrarVideo(mp4) {
  const t = crypto.randomBytes(24).toString('hex');
  _videos.set(t, mp4);
  setTimeout(() => _videos.delete(t), 30 * 60 * 1000).unref?.();
  return t;
}
function urlPublica(token, env = process.env) {
  const base = env.LATINA768_PUBLIC_BASE || (env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + env.RAILWAY_PUBLIC_DOMAIN : 'https://pasarela-servidor-production.up.railway.app');
  return base.replace(/\/$/, '') + '/latina768/reel/' + token + '.mp4';
}
function handlePublicVideo(req, res) {
  const m = /^\/latina768\/reel\/([a-f0-9]{48})\.mp4(?:\?.*)?$/.exec(req.url || '');
  if (!m) return false;
  const mp4 = _videos.get(m[1]);
  if (!mp4) { res.writeHead(404); res.end(); return true; }
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': mp4.length, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : mp4);
  return true;
}

// Copia en Instagram del reel ya publicado en Facebook. Nunca lanza ni se reintenta.
async function copiarInstagram({ videoId, videoUrl, caption, env = process.env, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  try {
    const token = env.LATINA768_PAGE_TOKEN;
    const igId = await cuentaInstagram({ env, fetchImpl });
    let source = videoUrl || null;
    for (let i = 0; i < 20 && !source; i++) {
      const d = await (await fetchImpl(G + videoId + '?fields=source&access_token=' + encodeURIComponent(token))).json();
      source = d.source || null;
      if (!source) await sleep(15000);
    }
    if (!source) throw new Error('Facebook no dio la URL del vídeo a tiempo');
    const id = await publishInstagramReel({ env: { FANCY_BY_TOKEN: token, FANCY_INSTAGRAM_USER_ID: igId }, fetchImpl, videoUrl: source, caption: adaptarCaption(caption), sleep });
    console.log('[Latina768-Instagram] ✅ reel publicado:', id);
    return { ok: true, id: String(id && id.id || id) };
  } catch (e) {
    console.error('[Latina768-Instagram] reel no publicado:', e.message);
    return { ok: false, reason: e.message };
  }
}

let _ocupado = false;
async function tickReel({ pool, ahora = new Date(), env = process.env, fetchImpl = globalThis.fetch, publicarFb = publicarReelFacebook, sleep }) {
  if (!habilitado(env) || !pool || _ocupado) return;
  _ocupado = true;
  try {
    const min = horaMinCentral(ahora);
    if (min < HORA_ENCARGO) return;
    await asegurarTabla(pool);
    const fecha = fechaCentral(ahora);
    const row = (await pool.query(`SELECT * FROM latina768_reels WHERE fecha_central=$1`, [fecha])).rows[0];
    const fallar = async msg => {
      await pool.query(`UPDATE latina768_reels SET estado='fallido', error=$2, updated_at=NOW() WHERE fecha_central=$1`, [fecha, msg]);
      console.error('[Latina768-Reel] fallido:', msg);
    };

    if (!row) {
      if (min >= HORA_LIMITE) return;
      const tema = construirTema(fecha);
      const ins = await pool.query(`INSERT INTO latina768_reels (fecha_central, estado, tema) VALUES ($1,'encargando',$2)
        ON CONFLICT (fecha_central) DO NOTHING`, [fecha, tema]);
      if (!ins.rowCount) return;
      try {
        const j = await (await factory('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandId: 'latina768', topic: tema, seconds: 25 }) }, env, fetchImpl)).json();
        if (!j.id) throw new Error('Fábrica: ' + JSON.stringify(j).slice(0, 200));
        await pool.query(`UPDATE latina768_reels SET estado='generando', job_id=$2, updated_at=NOW() WHERE fecha_central=$1`, [fecha, j.id]);
        console.log('[Latina768-Reel] encargado a la fábrica:', j.id);
      } catch (e) { await fallar('No se pudo encargar: ' + e.message); }
      return;
    }

    if (row.estado !== 'generando') return;
    const job = await (await factory('/api/jobs/' + row.job_id, {}, env, fetchImpl)).json();
    if (['FAILED', 'QA_FAILED'].includes(job.status)) return fallar('Fábrica ' + job.status + ': ' + (job.error || 'control de calidad'));
    if (job.status !== 'DONE') { if (min >= HORA_LIMITE) await fallar('No terminó a tiempo (' + job.status + ')'); return; }
    if (min < HORA_PUBLICAR) return;

    const texto = String(job.publication || '').replace(/\n---[\s\S]*$/, '').trim();
    const guion = typeof job.script === 'string' ? job.script : JSON.stringify(job.script || '');
    const mal = afirmacionSinFuente(texto + '\n' + guion);
    if (mal) return fallar('Afirmación sin fuente, no se publica: ' + mal);

    // Se marca antes de subir: si algo se corta a mitad, no se reintenta y no hay duplicado.
    const lock = await pool.query(`UPDATE latina768_reels SET estado='publicando', updated_at=NOW() WHERE fecha_central=$1 AND estado='generando'`, [fecha]);
    if (!lock.rowCount) return;
    try {
      const vr = await factory('/files/reels/' + row.job_id + '/reel.mp4', {}, env, fetchImpl);
      if (!vr.ok) throw new Error('Descarga MP4 HTTP ' + vr.status);
      const mp4 = Buffer.from(await vr.arrayBuffer());
      const base = texto || 'Consejo del día para tu negocio';
      const descripcion = (/#\p{L}/u.test(base) ? base : base + '\n\n' + HASHTAGS).slice(0, 2000);
      const { id } = await publicarFb({ page: { id: env.LATINA768_PAGE_ID, token: env.LATINA768_PAGE_TOKEN }, mp4, descripcion });
      await pool.query(`UPDATE latina768_reels SET estado='publicado', fb_video_id=$2, updated_at=NOW() WHERE fecha_central=$1`, [fecha, id]);
      console.log('[Latina768-Reel] ✅ Reel publicado:', id);
      const vt = registrarVideo(mp4);
      let ig;
      try { ig = await copiarInstagram({ videoId: id, videoUrl: urlPublica(vt, env), caption: descripcion, env, fetchImpl, sleep }); }
      finally { _videos.delete(vt); }
      await pool.query(`UPDATE latina768_reels SET ig_media_id=$2, error=$3, updated_at=NOW() WHERE fecha_central=$1`,
        [fecha, ig.ok ? ig.id : null, ig.ok ? null : 'IG: ' + ig.reason]);
    } catch (e) { await fallar(e.message); }
  } catch (e) {
    console.error('[Latina768-Reel] error:', e.message);
  } finally { _ocupado = false; }
}

async function historial(pool, limite = 30) {
  await asegurarTabla(pool);
  return (await pool.query(`SELECT * FROM latina768_reels ORDER BY fecha_central DESC LIMIT $1`, [limite])).rows;
}

function _reset() { _ocupado = false; }
module.exports = { handlePublicVideo, registrarVideo, tickReel, construirTema, habilitado, copiarInstagram, historial, PILARES, _reset };
