'use strict';
// Amar es — reel diario automático (aislado de las demás marcas).
// 19:00 Central: encarga el reel a Latina 768 Reels Factory (marca 'amar-es').
// 19:30 Central en adelante: si está listo y pasó calidad, lo publica como Reel de Facebook.
// Tabla propia amar_es_reels (una fila por día): sobrevive a reinicios y evita duplicados.
// Reutiliza la subida de reels y la fecha Central de Maravillas sin modificarlas.
const { fechaCentral } = require('./MaravillasV1');
const { horaMinCentral, publicarReelFacebook } = require('./MaravillasReelV1');

const HORA_ENCARGO = 19 * 60;
const HORA_PUBLICAR = 19 * 60 + 30;
const HORA_LIMITE = 21 * 60; // después de las 21:00 se da por fallido

const PILARES = [
  'Amor de pareja: un pequeño gesto cotidiano que dice te quiero sin palabras.',
  'Amor propio: elegirte a ti misma sin culpa.',
  'Relaciones sanas: la diferencia entre amor y apego.',
  'Pequeños gestos cotidianos: el café de la mañana, la mano en la espalda, el mensaje a tiempo.',
  'Sanar y dejar ir: soltar lo que dolió y abrir espacio a algo nuevo.',
  'Familia y complicidad: el amor que se construye en casa.',
  'Reflexión nocturna: lo que el amor verdadero no te hace sentir.',
];

function habilitado() {
  return process.env.AMAR_ES_REEL_ENABLED === 'yes' && process.env.REELS_FACTORY_URL && process.env.REELS_SERVICE_TOKEN;
}

function construirTema(fecha) {
  const dia = Math.floor(Date.parse(fecha + 'T12:00:00Z') / 86400000);
  const pilar = PILARES[((dia % PILARES.length) + PILARES.length) % PILARES.length];
  return ('Microhistoria o reflexión romántica para mujeres latinas, en segunda persona, con gancho emocional en la primera frase ' +
    'y una pregunta final que invite a comentar. Protagoniza la pareja chibi de Amar es. Tema del día: ' + pilar).slice(0, 590);
}

function factory(pathname, opts = {}) {
  return fetch(process.env.REELS_FACTORY_URL.replace(/\/$/, '') + pathname, {
    ...opts, headers: { Authorization: 'Bearer ' + process.env.REELS_SERVICE_TOKEN, ...(opts.headers || {}) },
  });
}

async function asegurarTabla(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS amar_es_reels (fecha_central DATE PRIMARY KEY, estado TEXT NOT NULL, job_id TEXT,
    tema TEXT, fb_video_id TEXT, error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
}

let _ocupado = false;
async function tickReel({ pool, page, ahora = new Date() }) {
  if (!habilitado() || !pool || !page || !page.token || _ocupado) return;
  _ocupado = true;
  try {
    const min = horaMinCentral(ahora);
    if (min < HORA_ENCARGO) return;
    await asegurarTabla(pool);
    const fecha = fechaCentral(ahora);
    const row = (await pool.query(`SELECT * FROM amar_es_reels WHERE fecha_central=$1`, [fecha])).rows[0];
    const fallar = async msg => {
      await pool.query(`UPDATE amar_es_reels SET estado='fallido', error=$2, updated_at=NOW() WHERE fecha_central=$1`, [fecha, msg]);
      console.error('[AmarEs-Reel] fallido:', msg);
    };

    if (!row) {
      if (min >= HORA_LIMITE) return;
      const tema = construirTema(fecha);
      const ins = await pool.query(`INSERT INTO amar_es_reels (fecha_central, estado, tema) VALUES ($1,'encargando',$2)
        ON CONFLICT (fecha_central) DO NOTHING`, [fecha, tema]);
      if (!ins.rowCount) return;
      try {
        const j = await (await factory('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandId: 'amar-es', topic: tema, seconds: 25 }) })).json();
        if (!j.id) throw new Error('Fábrica: ' + JSON.stringify(j).slice(0, 200));
        await pool.query(`UPDATE amar_es_reels SET estado='generando', job_id=$2, updated_at=NOW() WHERE fecha_central=$1`, [fecha, j.id]);
        console.log('[AmarEs-Reel] encargado a la fábrica:', j.id);
      } catch (e) { await fallar('No se pudo encargar: ' + e.message); }
      return;
    }

    if (row.estado !== 'generando') return;
    const job = await (await factory('/api/jobs/' + row.job_id)).json();
    if (['FAILED', 'QA_FAILED'].includes(job.status)) return fallar('Fábrica ' + job.status + ': ' + (job.error || 'control de calidad'));
    if (job.status !== 'DONE') { if (min >= HORA_LIMITE) await fallar('No terminó a tiempo (' + job.status + ')'); return; }
    if (min < HORA_PUBLICAR) return;

    // Se marca antes de subir: si algo se corta a mitad, no se reintenta y no hay duplicado.
    const lock = await pool.query(`UPDATE amar_es_reels SET estado='publicando', updated_at=NOW() WHERE fecha_central=$1 AND estado='generando'`, [fecha]);
    if (!lock.rowCount) return;
    try {
      const vr = await factory('/files/reels/' + row.job_id + '/reel.mp4');
      if (!vr.ok) throw new Error('Descarga MP4 HTTP ' + vr.status);
      const mp4 = Buffer.from(await vr.arrayBuffer());
      const descripcion = String(job.publication || '').replace(/\n---[\s\S]*$/, '').trim().slice(0, 2000);
      const { id } = await publicarReelFacebook({ page, mp4, descripcion });
      await pool.query(`UPDATE amar_es_reels SET estado='publicado', fb_video_id=$2, updated_at=NOW() WHERE fecha_central=$1`, [fecha, id]);
      console.log('[AmarEs-Reel] ✅ Reel publicado:', id);
      await require('./AmarEsInstagramV1').publicarReelDeFacebook({ videoId: id, pageToken: page.token, caption: descripcion });
    } catch (e) { await fallar(e.message); }
  } catch (e) {
    console.error('[AmarEs-Reel] error:', e.message);
  } finally { _ocupado = false; }
}

module.exports = { tickReel, construirTema, PILARES };
