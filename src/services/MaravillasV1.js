'use strict';
// Maravillas del Reino — módulo aislado. Solo lo usa la página tipo 'fe'.
// 1) Franjas editoriales (mañana / tarde / noche)
// 2) Imagen generada con IA (sin Pexels)
// 3) Control de duplicados por fecha Central + franja en Postgres

const FRANJAS_FE = {
  9:  { key: 'manana', nombre: 'Declaración de la mañana',
        guia: 'FORMATO DE ESTA PUBLICACIÓN: declaración de fe para empezar el día. AFIRMACION en primera persona ("SOY...", "TENGO...", "CAMINO...").' },
  15: { key: 'tarde', nombre: 'Promesa de Dios',
        guia: 'FORMATO DE ESTA PUBLICACIÓN: una promesa de Dios para la tarde. AFIRMACION en voz de promesa ("DIOS ES FIEL", "ÉL TE SOSTIENE"). El versículo debe ser una promesa bíblica.' },
  21: { key: 'noche', nombre: 'Oración de la noche',
        guia: 'FORMATO DE ESTA PUBLICACIÓN: oración de la noche para descansar en Dios. AFIRMACION corta de descanso o confianza ("DESCANSO EN TI", "MI PAZ ES CRISTO"). El CAPTION es una oración breve dirigida a Dios (3 o 4 frases).' },
};

const CTA_FE = [
  'Escribe "Amén" si recibes esta palabra. 🙏',
  'Comparte esta bendición con alguien que la necesita hoy. 💛',
  'Déjanos en los comentarios el nombre de alguien por quien oramos. 🙏',
  'Escribe "Amén" y guarda esta palabra para tu semana. ✨',
];

function franjaFe(hora) {
  return FRANJAS_FE[hora] || { key: 'manual', nombre: 'Publicación', guia: '' };
}

function ctaFe() {
  return CTA_FE[Math.floor(Math.random() * CTA_FE.length)];
}

const ESCENAS_FE = [
  'golden sunrise over misty mountains, rays of light breaking through clouds',
  'peaceful wheat field at golden hour with soft warm light',
  'calm ocean at sunrise, gentle waves, luminous sky',
  'sunlight streaming through tall forest trees onto a quiet path',
  'field of wildflowers in soft morning light',
  'open Bible on a wooden table beside a window with warm morning light',
  'hands gently folded in prayer, soft golden backlight, no face visible',
  'latina mother hugging her child outdoors in warm sunlight, seen from behind',
  'woman with arms open on a hilltop facing the sunrise, seen from behind',
  'family walking together on a country road at sunset, seen from behind',
  'quiet lake reflecting a pastel sky at dawn',
  'olive tree on a hill under a glowing sky',
];
const ESCENAS_NOCHE = [
  'starry night sky over calm hills, soft moonlight, peaceful',
  'candle glowing beside an open Bible at night, warm cozy light',
  'moonlight over a still lake, deep blue tones, serene',
  'cozy window at night with soft lamp light and stars outside',
];

let _escenasRecientes = [];
function elegirEscena(franjaKey) {
  const base = franjaKey === 'noche' ? ESCENAS_NOCHE : ESCENAS_FE;
  const libres = base.filter(e => !_escenasRecientes.includes(e));
  const pool = libres.length ? libres : base;
  const e = pool[Math.floor(Math.random() * pool.length)];
  _escenasRecientes.push(e);
  if (_escenasRecientes.length > 6) _escenasRecientes.shift();
  return e;
}

// Devuelve un Buffer PNG o null. Nunca usa Pexels.
async function generarImagenFeAI({ hero, franjaKey, fetchImpl = fetch } = {}) {
  if (!process.env.OPENAI_API_KEY) { console.error('[Maravillas-AI] OPENAI_API_KEY ausente'); return null; }
  const escena = elegirEscena(franjaKey);
  const prompt = 'Photorealistic, luminous, hopeful Christian inspirational photograph. Scene: ' + escena +
    '. Mood inspired by the words: ' + String(hero || 'fe y esperanza') +
    '. Soft natural light, warm gold and deep blue palette, high detail, calm composition with open space in the center and lower third for text overlay.' +
    ' No text, no letters, no logos, no watermarks, no crosses with figures, no depiction of Jesus or God, no visible faces.';
  try {
    const r = await fetchImpl('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY },
      body: JSON.stringify({
        model: process.env.MARAVILLAS_IMAGE_MODEL || process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst',
        prompt, n: 1, size: '1024x1024', quality: process.env.MARAVILLAS_IMAGE_QUALITY || 'medium',
      }),
    });
    const j = await r.json();
    const b64 = j && j.data && j.data[0] && j.data[0].b64_json;
    if (!b64) { console.error('[Maravillas-AI] sin imagen:', JSON.stringify(j).substring(0, 200)); return null; }
    console.log('[Maravillas-AI] OK | escena:', escena);
    return Buffer.from(b64, 'base64');
  } catch (e) {
    console.error('[Maravillas-AI] error:', e.message);
    return null;
  }
}

function fechaCentral(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

let _tablaLista = false;
async function asegurarTabla(pool) {
  if (_tablaLista) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS maravillas_publicaciones (
    id SERIAL PRIMARY KEY,
    fecha_central DATE NOT NULL,
    franja TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'reservado',
    fb_post_id TEXT,
    afirmacion TEXT,
    referencia TEXT,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (fecha_central, franja)
  )`);
  _tablaLista = true;
}

// true = se puede publicar; false = ya existe esa franja hoy.
// Si la base no responde, permite publicar (comportamiento anterior) y lo registra.
async function reservarFranja(pool, franjaKey, fecha = fechaCentral()) {
  if (!pool || franjaKey === 'manual') return { ok: true, sinControl: true };
  try {
    await asegurarTabla(pool);
    const r = await pool.query(
      `INSERT INTO maravillas_publicaciones (fecha_central, franja) VALUES ($1, $2)
       ON CONFLICT (fecha_central, franja) DO UPDATE SET estado = 'reservado', error = NULL, updated_at = NOW()
         WHERE maravillas_publicaciones.estado = 'fallido'
       RETURNING id`, [fecha, franjaKey]);
    return { ok: r.rowCount === 1, id: r.rows[0] && r.rows[0].id };
  } catch (e) {
    console.error('[Maravillas-DB] reserva no disponible, se publica sin control:', e.message);
    return { ok: true, sinControl: true };
  }
}

async function cerrarFranja(pool, reserva, datos) {
  if (!pool || !reserva || !reserva.id) return;
  try {
    await pool.query(
      `UPDATE maravillas_publicaciones SET estado = $2, fb_post_id = $3, afirmacion = $4, referencia = $5, error = $6, updated_at = NOW() WHERE id = $1`,
      [reserva.id, datos.estado, datos.fbPostId || null, datos.afirmacion || null, datos.referencia || null, datos.error || null]);
  } catch (e) { console.error('[Maravillas-DB] no se pudo cerrar la franja:', e.message); }
}

async function historial(pool, limite = 30) {
  await asegurarTabla(pool);
  const r = await pool.query(`SELECT fecha_central, franja, estado, fb_post_id, afirmacion, referencia, error, updated_at
    FROM maravillas_publicaciones ORDER BY fecha_central DESC, franja LIMIT $1`, [limite]);
  return r.rows;
}

module.exports = { FRANJAS_FE, franjaFe, ctaFe, generarImagenFeAI, fechaCentral, reservarFranja, cerrarFranja, historial };
