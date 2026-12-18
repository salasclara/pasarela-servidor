'use strict';
// Maravillas del Reino — copia en Instagram de lo que ya se publicó en Facebook (fotos 9/15/21 h y reel 18 h).
// Segundo destino independiente: un fallo aquí nunca afecta a Facebook y no se reintenta (sin duplicados).
// Solo con MARAVILLAS_INSTAGRAM_ENABLED=yes. Usa MARAVILLAS_INSTAGRAM_TOKEN (nunca tokens de otras marcas).
// La cuenta de Instagram se toma de la página (instagram_business_account); MARAVILLAS_INSTAGRAM_USER_ID
// solo se usa si es un ID de Instagram distinto del de la página.
const { publishInstagramReel } = require('./FancyReelsV1');
const { adaptarCaption } = require('./AmarEsInstagramV1');

const G = 'https://graph.facebook.com/v19.0/';
const PAGE_ID = '1402427610030236';

function habilitado(env = process.env) {
  return env.MARAVILLAS_INSTAGRAM_ENABLED === 'yes' && !!env.MARAVILLAS_INSTAGRAM_TOKEN;
}

let _igId = null;
async function cuentaInstagram({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (_igId) return _igId;
  const token = env.MARAVILLAS_INSTAGRAM_TOKEN;
  const manual = env.MARAVILLAS_INSTAGRAM_USER_ID;
  if (manual && manual !== PAGE_ID) return (_igId = manual);
  const d = await (await fetchImpl(G + PAGE_ID + '?fields=instagram_business_account{id,username}&access_token=' + encodeURIComponent(token))).json();
  const ig = d.instagram_business_account;
  if (!ig || !ig.id) throw new Error('la página no tiene una cuenta profesional de Instagram vinculada');
  console.log('[Maravillas-Instagram] cuenta:', ig.username || ig.id);
  return (_igId = ig.id);
}

async function graph(path, params, token, fetchImpl) {
  const r = await fetchImpl(G + path, { method: 'POST', body: new URLSearchParams({ ...params, access_token: token }) });
  const j = await r.json();
  if (j.error || !j.id) throw new Error((j.error && j.error.message) || 'Instagram sin id');
  return j.id;
}

async function publicarImagen({ imageUrl, caption, env = process.env, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  if (!habilitado(env)) return { ok: false, reason: 'desactivado' };
  try {
    const token = env.MARAVILLAS_INSTAGRAM_TOKEN;
    const igId = await cuentaInstagram({ env, fetchImpl });
    const creation = await graph(igId + '/media', { image_url: imageUrl, caption: adaptarCaption(caption) }, token, fetchImpl);
    for (let i = 0; i < 10; i++) {
      const s = await (await fetchImpl(G + creation + '?fields=status_code&access_token=' + encodeURIComponent(token))).json();
      if (s.status_code === 'FINISHED') {
        const id = await graph(igId + '/media_publish', { creation_id: creation }, token, fetchImpl);
        console.log('[Maravillas-Instagram] ✅ foto publicada:', id);
        return { ok: true, id };
      }
      if (['ERROR', 'EXPIRED'].includes(s.status_code)) throw new Error('contenedor ' + s.status_code);
      await sleep(3000);
    }
    throw new Error('el contenedor no estuvo listo a tiempo');
  } catch (e) {
    console.error('[Maravillas-Instagram] foto no publicada:', e.message);
    return { ok: false, reason: e.message };
  }
}

async function publicarFotoDeFacebook({ photoId, pageToken, caption, env = process.env, fetchImpl = globalThis.fetch, sleep }) {
  if (!habilitado(env)) return { ok: false, reason: 'desactivado' };
  try {
    const d = await (await fetchImpl(G + photoId + '?fields=images&access_token=' + encodeURIComponent(pageToken))).json();
    const img = (d.images || []).find(x => x && x.source);
    if (!img) throw new Error('Facebook no devolvió la URL de la foto');
    return publicarImagen({ imageUrl: img.source, caption, env, fetchImpl, sleep });
  } catch (e) {
    console.error('[Maravillas-Instagram] foto no publicada:', e.message);
    return { ok: false, reason: e.message };
  }
}

async function publicarReelDeFacebook({ videoId, pageToken, caption, env = process.env, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  if (!habilitado(env)) return { ok: false, reason: 'desactivado' };
  try {
    const igId = await cuentaInstagram({ env, fetchImpl });
    let source = null;
    for (let i = 0; i < 20 && !source; i++) {
      const d = await (await fetchImpl(G + videoId + '?fields=source&access_token=' + encodeURIComponent(pageToken))).json();
      source = d.source || null;
      if (!source) await sleep(15000);
    }
    if (!source) throw new Error('Facebook no dio la URL del vídeo a tiempo');
    const id = await publishInstagramReel({ env: { FANCY_BY_TOKEN: env.MARAVILLAS_INSTAGRAM_TOKEN, FANCY_INSTAGRAM_USER_ID: igId }, fetchImpl, videoUrl: source, caption: adaptarCaption(caption), sleep });
    console.log('[Maravillas-Instagram] ✅ reel publicado:', id);
    return { ok: true, id };
  } catch (e) {
    console.error('[Maravillas-Instagram] reel no publicado:', e.message);
    return { ok: false, reason: e.message };
  }
}

function _reset() { _igId = null; }
module.exports = { publicarImagen, publicarFotoDeFacebook, publicarReelDeFacebook, cuentaInstagram, habilitado, _reset };
