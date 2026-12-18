'use strict';
// Amar es — republicación al azar de fotos ya publicadas (aislado de las demás marcas).
// 12:00 p. m. y 3:00 p. m. Central: elige al azar una foto propia de la página con más de 30 días
// que no se haya republicado en los últimos 60 días, y la vuelve a publicar con su mismo texto.
// Tabla propia amar_es_republicaciones (una fila por día y franja): sin duplicados y sobrevive a reinicios.
const { fechaCentral } = require('./MaravillasV1');
const { horaMinCentral } = require('./MaravillasReelV1');

const FRANJAS = [{ key: 'mediodia', min: 12 * 60 }, { key: 'tarde', min: 15 * 60 }];
const VENTANA_MIN = 50; // si el servidor estuvo caído, se intenta hasta 50 min después de la hora
const MIN_DIAS_ANTIGUEDAD = 30;
const DIAS_SIN_REPETIR = 60;
const G = 'https://graph.facebook.com/v19.0/';

function habilitado() { return process.env.AMAR_ES_REPOST_ENABLED === 'yes'; }

function franjaActual(min) {
  return FRANJAS.find(f => min >= f.min && min < f.min + VENTANA_MIN) || null;
}

async function asegurarTabla(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS amar_es_republicaciones (fecha_central DATE NOT NULL, franja TEXT NOT NULL,
    estado TEXT NOT NULL, post_original TEXT, fb_post_id TEXT, error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (fecha_central, franja))`);
}

// Fotos propias con texto, de más de 30 días (hasta ~1000 publicaciones hacia atrás).
async function listarCandidatas(page, ahora) {
  let url = G + page.id + '/posts?fields=id,created_time,message,full_picture,attachments{media_type}&limit=100&access_token=' + encodeURIComponent(page.token);
  const out = [];
  for (let i = 0; i < 10 && url; i++) {
    const j = await (await fetch(url)).json();
    if (j.error) throw new Error('Graph posts: ' + j.error.message);
    for (const p of j.data || []) {
      const tipo = p.attachments && p.attachments.data && p.attachments.data[0] && p.attachments.data[0].media_type;
      if (tipo === 'photo' && p.full_picture && p.message && ahora - Date.parse(p.created_time) > MIN_DIAS_ANTIGUEDAD * 864e5) out.push(p);
    }
    url = j.paging && j.paging.next;
  }
  return out;
}

async function elegir(pool, candidatas, rnd = Math.random) {
  const usados = new Set((await pool.query(`SELECT post_original FROM amar_es_republicaciones
    WHERE post_original IS NOT NULL AND fecha_central > CURRENT_DATE - ${DIAS_SIN_REPETIR}`)).rows.map(r => r.post_original));
  const libres = candidatas.filter(p => !usados.has(p.id));
  const lista = libres.length ? libres : candidatas;
  return lista.length ? lista[Math.floor(rnd() * lista.length)] : null;
}

async function publicarFoto(page, post) {
  const r = await (await fetch(G + page.id + '/photos', { method: 'POST', body: new URLSearchParams({
    url: post.full_picture, caption: post.message, access_token: page.token }) })).json();
  if (!r.id) throw new Error('Graph photos: ' + JSON.stringify(r.error || r).slice(0, 200));
  return r.post_id || r.id;
}

let _ocupado = false;
async function tickRepost({ pool, page, ahora = new Date(), rnd }) {
  if (!habilitado() || !pool || !page || !page.token || _ocupado) return;
  const franja = franjaActual(horaMinCentral(ahora));
  if (!franja) return;
  _ocupado = true;
  try {
    await asegurarTabla(pool);
    const fecha = fechaCentral(ahora);
    const ins = await pool.query(`INSERT INTO amar_es_republicaciones (fecha_central, franja, estado) VALUES ($1,$2,'eligiendo')
      ON CONFLICT (fecha_central, franja) DO NOTHING`, [fecha, franja.key]);
    if (!ins.rowCount) return; // ya se hizo (o se intentó) esta franja hoy: nunca se reintenta, nunca se duplica
    const cerrar = (estado, extra = {}) => pool.query(`UPDATE amar_es_republicaciones SET estado=$3, post_original=$4, fb_post_id=$5, error=$6,
      updated_at=NOW() WHERE fecha_central=$1 AND franja=$2`, [fecha, franja.key, estado, extra.original || null, extra.id || null, extra.error || null]);
    try {
      const post = await elegir(pool, await listarCandidatas(page, ahora.getTime()), rnd);
      if (!post) return cerrar('fallido', { error: 'No hay fotos candidatas' });
      const id = await publicarFoto(page, post);
      await cerrar('publicado', { original: post.id, id });
      await require('./AmarEsInstagramV1').publicarImagen({ imageUrl: post.full_picture, caption: post.message });
      console.log('[AmarEs-Repost] ✅', franja.key, 'republicada', post.id, '→', id);
    } catch (e) {
      await cerrar('fallido', { error: e.message });
      console.error('[AmarEs-Repost] fallido:', franja.key, e.message);
    }
  } catch (e) {
    console.error('[AmarEs-Repost] error:', e.message);
  } finally { _ocupado = false; }
}

module.exports = { tickRepost, franjaActual, elegir };
