'use strict';
const test = require('node:test');
const assert = require('node:assert');
const IG = require('../src/services/AmarEsInstagramV1');

const env = { AMAR_ES_INSTAGRAM_ENABLED: 'yes', AMAR_ES_INSTAGRAM_TOKEN: 'IGT', AMAR_ES_INSTAGRAM_USER_ID: '178' };
const sleep = async () => {};

test('apagado sin AMAR_ES_INSTAGRAM_ENABLED: no llama a nada', async () => {
  const fetchImpl = async () => { throw new Error('no debe llamar'); };
  const r = await IG.publicarImagen({ imageUrl: 'u', caption: 'c', env: { ...env, AMAR_ES_INSTAGRAM_ENABLED: 'no' }, fetchImpl });
  assert.equal(r.ok, false);
});

test('foto: crea contenedor con el token de Amar es, espera y publica', async () => {
  const calls = [];
  const fetchImpl = async (url, o = {}) => {
    url = String(url); calls.push(url);
    if (url.endsWith('/178/media')) { assert.equal(o.body.get('access_token'), 'IGT'); assert.equal(o.body.get('image_url'), 'https://img'); return { json: async () => ({ id: 'C1' }) }; }
    if (url.includes('C1?fields=status_code')) return { json: async () => ({ status_code: 'FINISHED' }) };
    if (url.endsWith('/178/media_publish')) return { json: async () => ({ id: 'M1' }) };
    throw new Error('url ' + url);
  };
  const r = await IG.publicarImagen({ imageUrl: 'https://img', caption: 'hola #AmarEs', env, fetchImpl, sleep });
  assert.deepEqual(r, { ok: true, id: 'M1' });
});

test('un error de Instagram no lanza excepción (Facebook no se ve afectado)', async () => {
  const fetchImpl = async () => ({ json: async () => ({ error: { message: 'aspect ratio' } }) });
  const r = await IG.publicarImagen({ imageUrl: 'u', caption: 'c', env, fetchImpl, sleep });
  assert.equal(r.ok, false); assert.match(r.reason, /aspect ratio/);
});

test('reel: toma la URL del vídeo de Facebook y lo publica como Reel', async () => {
  let pedido;
  const fetchImpl = async (url, o = {}) => {
    url = String(url);
    if (url.includes('V9?fields=source')) return { json: async () => ({ source: 'https://video.fbcdn/v.mp4' }) };
    if (url.endsWith('178/media')) { pedido = Object.fromEntries(o.body); return { ok: true, json: async () => ({ id: 'C2' }) }; }
    if (url.includes('C2?fields=status_code')) return { json: async () => ({ status_code: 'FINISHED' }) };
    if (url.endsWith('178/media_publish')) return { ok: true, json: async () => ({ id: 'R1' }) };
    throw new Error('url ' + url);
  };
  const r = await IG.publicarReelDeFacebook({ videoId: 'V9', pageToken: 'PT', caption: 'reel', env, fetchImpl, sleep });
  assert.deepEqual(r, { ok: true, id: 'R1' });
  assert.equal(pedido.media_type, 'REELS'); assert.equal(pedido.video_url, 'https://video.fbcdn/v.mp4'); assert.equal(pedido.access_token, 'IGT');
});

test('caption: máximo 30 hashtags y 2.200 caracteres', () => {
  const tags = Array.from({ length: 35 }, (_, i) => '#t' + i).join(' ');
  assert.equal((IG.adaptarCaption(tags).match(/#/g) || []).length, 30);
  assert.ok(IG.adaptarCaption('x'.repeat(3000)).length <= 2200);
});
