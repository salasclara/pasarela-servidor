'use strict';
// Amar es — copia en Instagram (@amaresmomentos) de lo que ya se publicó en Facebook.
// Segundo destino independiente: un fallo aquí nunca afecta a Facebook y nunca se reintenta (sin duplicados).
// Solo con AMAR_ES_INSTAGRAM_ENABLED=yes. Usa AMAR_ES_INSTAGRAM_TOKEN y AMAR_ES_INSTAGRAM_USER_ID (nunca tokens de otras marcas).
const { publishInstagramReel } = require('./FancyReelsV1');

const G = 'https://graph.facebook.com/v19.0/';

function config(env = process.env) {
  if (env.AMAR_ES_INSTAGRAM_ENABLED !== 'yes' || !env.AMAR_ES_INSTAGRAM_TOKEN || !env.AMAR_ES_INSTAGRAM_USER_ID) return null;
  return { token: env.AMAR_ES_INSTAGRAM_TOKEN, userId: env.AMAR_ES_INSTAGRAM_USER_ID };
}

// Instagram: máx. 2.200 caracteres y 30 hashtags.
function adaptarCaption(texto) {
  let n = 0;
  const s = String(texto || '').replace(/#[\p{L}\p{N}_]+/gu, h => (++n <= 30 ? h : ''));
  return s.length > 2200 ? s.slice(0, 2197) + '…' : s;
}

async function graph(path, params, token, fetchImpl) {
  const r = await fetchImpl(G + path, { method: 'POST', body: new URLSearchParams({ ...params, access_token: token }) });
  const j = await r.json();
  if (j.error || !j.id) throw new Error((j.error && j.error.message) || 'Instagram sin id');
  return j.id;
}

async function publicarImagen({ imageUrl, caption, env = process.env, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const c = config(env);
  if (!c) return { ok: false, reason: 'desactivado' };
  try {
    const creation = await graph(c.userId + '/media', { image_url: imageUrl, caption: adaptarCaption(caption) }, c.token, fetchImpl);
    for (let i = 0; i < 10; i++) {
      const s = await (await fetchImpl(G + creation + '?fields=status_code&access_token=' + encodeURIComponent(c.token))).json();
      if (s.status_code === 'FINISHED') {
        const id = await graph(c.userId + '/media_publish', { creation_id: creation }, c.token, fetchImpl);
        console.log('[AmarEs-Instagram] ✅ foto publicada:', id);
        return { ok: true, id };
      }
      if (['ERROR', 'EXPIRED'].includes(s.status_code)) throw new Error('contenedor ' + s.status_code);
      await sleep(3000);
    }
    throw new Error('el contenedor no estuvo listo a tiempo');
  } catch (e) {
    console.error('[AmarEs-Instagram] foto no publicada:', e.message);
    return { ok: false, reason: e.message };
  }
}

// URL pública de la foto que se acaba de subir a Facebook.
async function publicarFotoDeFacebook({ photoId, pageToken, caption, env = process.env, fetchImpl = globalThis.fetch, sleep }) {
  if (!config(env)) return { ok: false, reason: 'desactivado' };
  try {
    const d = await (await fetchImpl(G + photoId + '?fields=images&access_token=' + encodeURIComponent(pageToken))).json();
    const img = (d.images || []).find(x => x && x.source);
    if (!img) throw new Error('Facebook no devolvió la URL de la foto');
    return publicarImagen({ imageUrl: img.source, caption, env, fetchImpl, sleep });
  } catch (e) {
    console.error('[AmarEs-Instagram] foto no publicada:', e.message);
    return { ok: false, reason: e.message };
  }
}

// Reel: Instagram descarga el vídeo desde la URL pública que da Facebook del reel ya publicado.
async function publicarReelDeFacebook({ videoId, pageToken, caption, env = process.env, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const c = config(env);
  if (!c) return { ok: false, reason: 'desactivado' };
  try {
    let source = null;
    for (let i = 0; i < 20 && !source; i++) { // Facebook tarda unos minutos en procesar el reel
      const d = await (await fetchImpl(G + videoId + '?fields=source&access_token=' + encodeURIComponent(pageToken))).json();
      source = d.source || null;
      if (!source) await sleep(15000);
    }
    if (!source) throw new Error('Facebook no dio la URL del vídeo a tiempo');
    const id = await publishInstagramReel({ env: { FANCY_BY_TOKEN: c.token, FANCY_INSTAGRAM_USER_ID: c.userId }, fetchImpl, videoUrl: source, caption: adaptarCaption(caption), sleep });
    console.log('[AmarEs-Instagram] ✅ reel publicado:', id);
    return { ok: true, id };
  } catch (e) {
    console.error('[AmarEs-Instagram] reel no publicado:', e.message);
    return { ok: false, reason: e.message };
  }
}

module.exports = { publicarImagen, publicarFotoDeFacebook, publicarReelDeFacebook, adaptarCaption, config };
