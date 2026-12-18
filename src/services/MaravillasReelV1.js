'use strict';
// Maravillas del Reino — reel diario automático (aislado).
// 17:30 Central: encarga el reel a Latina 768 Reels Factory.
// 18:00 Central en adelante: si está listo y pasó calidad, lo publica como Reel de Facebook.
// Sin estado en memoria: cada minuto lee la tabla, así sobrevive a reinicios.
const M = require('./MaravillasV1');

const HORA_ENCARGO = { h: 17, m: 30 };
const HORA_PUBLICAR = { h: 18, m: 0 };
const HORA_LIMITE = 20; // después de las 20:00 se da por fallido

function horaMinCentral(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}

function habilitado() {
  return process.env.MARAVILLAS_REEL_ENABLED === 'yes' && process.env.REELS_FACTORY_URL && process.env.REELS_SERVICE_TOKEN;
}

async function asegurarColumnas(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS maravillas_publicaciones (id SERIAL PRIMARY KEY, fecha_central DATE NOT NULL, franja TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'reservado', fb_post_id TEXT, afirmacion TEXT, referencia TEXT, error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (fecha_central, franja))`);
  await pool.query(`ALTER TABLE maravillas_publicaciones ADD COLUMN IF NOT EXISTS job_id TEXT`);
}

function factory(pathname, opts = {}) {
  return fetch(process.env.REELS_FACTORY_URL.replace(/\/$/, '') + pathname, {
    ...opts, headers: { Authorization: 'Bearer ' + process.env.REELS_SERVICE_TOKEN, ...(opts.headers || {}) },
  });
}

function construirTema(base) {
  const partes = ['Reflexión de la tarde para la familia (reel de fe, cálido, con una oración breve al final).'];
  if (base && base.afirmacion) partes.push('Mensaje del día: ' + base.afirmacion + '.');
  if (base && base.referencia) partes.push('Versículo base: ' + base.referencia + '. Cítalo con exactitud.');
  else partes.push('Elige un versículo de esperanza y cítalo con exactitud.');
  return partes.join(' ').slice(0, 590);
}

// El token guardado puede ser de usuario: se cambia por el de la página (igual que en los posts de foto).
async function tokenDePagina(page) {
  try {
    const d = await (await fetch('https://graph.facebook.com/v19.0/' + page.id + '?fields=access_token&access_token=' + encodeURIComponent(page.token))).json();
    return d.access_token || page.token;
  } catch (_e) { return page.token; }
}

async function publicarReelFacebook({ page: pageIn, mp4, descripcion }) {
  const page = { ...pageIn, token: await tokenDePagina(pageIn) };
  const g = 'https://graph.facebook.com/v19.0/';
  const start = await (await fetch(g + page.id + '/video_reels', { method: 'POST', body: new URLSearchParams({ upload_phase: 'start', access_token: page.token }) })).json();
  if (!start.video_id) throw new Error('Reel start: ' + JSON.stringify(start.error || start).slice(0, 200));
  const up = await (await fetch('https://rupload.facebook.com/video-upload/v19.0/' + start.video_id, {
    method: 'POST', headers: { Authorization: 'OAuth ' + page.token, offset: '0', file_size: String(mp4.length) }, body: mp4 })).json();
  if (!up.success) throw new Error('Reel upload: ' + JSON.stringify(up).slice(0, 200));
  const fin = await (await fetch(g + page.id + '/video_reels', { method: 'POST', body: new URLSearchParams({
    upload_phase: 'finish', video_id: start.video_id, video_state: 'PUBLISHED', description: descripcion, access_token: page.token }) })).json();
  if (!fin.success) throw new Error('Reel finish: ' + JSON.stringify(fin.error || fin).slice(0, 200));
  return { id: start.video_id, pageToken: page.token };
}

let _ocupado = false;
async function tickReel({ pool, page, ahora = new Date() }) {
  if (!habilitado() || !pool || !page || !page.token || _ocupado) return;
  _ocupado = true;
  try {
    await asegurarColumnas(pool);
    const fecha = M.fechaCentral(ahora);
    const min = horaMinCentral(ahora);
    if (min < HORA_ENCARGO.h * 60 + HORA_ENCARGO.m) return;
    let row = (await pool.query(`SELECT * FROM maravillas_publicaciones WHERE fecha_central=$1 AND franja='reel'`, [fecha])).rows[0];

    if (!row) {
      if (min >= HORA_LIMITE * 60) return;
      const ins = await pool.query(`INSERT INTO maravillas_publicaciones (fecha_central, franja, estado) VALUES ($1,'reel','encargando')
        ON CONFLICT (fecha_central, franja) DO NOTHING RETURNING id`, [fecha]);
      if (!ins.rowCount) return;
      const base = (await pool.query(`SELECT afirmacion, referencia FROM maravillas_publicaciones WHERE fecha_central=$1 AND franja IN ('tarde','manana')
        AND estado='publicado' ORDER BY (franja='tarde') DESC LIMIT 1`, [fecha])).rows[0];
      try {
        const r = await factory('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandId: 'maravillas-del-reino', topic: construirTema(base), seconds: 25 }) });
        const j = await r.json();
        if (!j.id) throw new Error('Fábrica: ' + JSON.stringify(j).slice(0, 200));
        await pool.query(`UPDATE maravillas_publicaciones SET estado='generando', job_id=$2, afirmacion=$3, referencia=$4, updated_at=NOW() WHERE id=$1`,
          [ins.rows[0].id, j.id, base && base.afirmacion, base && base.referencia]);
        console.log('[Maravillas-Reel] encargado a la fábrica:', j.id);
      } catch (e) {
        await pool.query(`UPDATE maravillas_publicaciones SET estado='fallido', error=$2, updated_at=NOW() WHERE id=$1`, [ins.rows[0].id, e.message]);
        console.error('[Maravillas-Reel] no se pudo encargar:', e.message);
      }
      return;
    }

    if (row.estado !== 'generando') return;
    const fallar = async msg => {
      await pool.query(`UPDATE maravillas_publicaciones SET estado='fallido', error=$2, updated_at=NOW() WHERE id=$1`, [row.id, msg]);
      console.error('[Maravillas-Reel] fallido:', msg);
    };
    const job = await (await factory('/api/jobs/' + row.job_id)).json();
    if (['FAILED', 'QA_FAILED'].includes(job.status)) return fallar('Fábrica ' + job.status + ': ' + (job.error || 'control de calidad'));
    if (job.status !== 'DONE') { if (min >= HORA_LIMITE * 60) await fallar('No terminó a tiempo (' + job.status + ')'); return; }
    if (min < HORA_PUBLICAR.h * 60 + HORA_PUBLICAR.m) return;

    // Marca antes de subir: si algo se corta a mitad, no se reintenta y no hay duplicado.
    const lock = await pool.query(`UPDATE maravillas_publicaciones SET estado='publicando', updated_at=NOW() WHERE id=$1 AND estado='generando'`, [row.id]);
    if (!lock.rowCount) return;
    try {
      const vr = await factory('/files/reels/' + row.job_id + '/reel.mp4');
      if (!vr.ok) throw new Error('Descarga MP4 HTTP ' + vr.status);
      const mp4 = Buffer.from(await vr.arrayBuffer());
      const descripcion = String(job.publication || '').replace(/\n---[\s\S]*$/, '').trim().slice(0, 2000);
      const { id, pageToken } = await publicarReelFacebook({ page, mp4, descripcion });
      await pool.query(`UPDATE maravillas_publicaciones SET estado='publicado', fb_post_id=$2, updated_at=NOW() WHERE id=$1`, [row.id, id]);
      console.log('[Maravillas-Reel] ✅ Reel publicado:', id);
      // Copia en Instagram (aislada; un fallo aquí no cambia el estado de Facebook).
      require('./MaravillasInstagramV1').publicarReelDeFacebook({ videoId: id, pageToken, caption: descripcion })
        .catch(e => console.error('[Maravillas-Instagram]', e.message));
    } catch (e) { await fallar(e.message); }
  } catch (e) {
    console.error('[Maravillas-Reel] error:', e.message);
  } finally { _ocupado = false; }
}

module.exports = { tickReel, construirTema, horaMinCentral, publicarReelFacebook };
