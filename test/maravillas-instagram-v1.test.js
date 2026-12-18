'use strict';
const test = require('node:test');
const assert = require('node:assert');
const IG = require('../src/services/MaravillasInstagramV1');
const env = { MARAVILLAS_INSTAGRAM_ENABLED: 'yes', MARAVILLAS_INSTAGRAM_TOKEN: 'T', MARAVILLAS_INSTAGRAM_USER_ID: '1402427610030236' };
const sleep = async () => {};

test('apagado: no llama a nada', async () => {
  let n = 0; const r = await IG.publicarImagen({ imageUrl: 'u', caption: 'c', env: { ...env, MARAVILLAS_INSTAGRAM_ENABLED: 'no' }, fetchImpl: async () => { n++; } });
  assert.equal(r.reason, 'desactivado'); assert.equal(n, 0);
});

test('sin Instagram vinculado a la página: no publica y lo explica', async () => {
  IG._reset();
  const r = await IG.publicarImagen({ imageUrl: 'u', caption: 'c', env, sleep, fetchImpl: async () => ({ json: async () => ({ id: 'page' }) }) });
  assert.equal(r.ok, false); assert.match(r.reason, /no tiene una cuenta profesional/);
});

test('el ID de la página no se usa como cuenta de Instagram; se detecta la vinculada', async () => {
  IG._reset(); const urls = [];
  const fetchImpl = async (u, o) => {
    urls.push(String(u));
    if (String(u).includes('instagram_business_account')) return { json: async () => ({ instagram_business_account: { id: 'IG9', username: 'mr' } }) };
    if (String(u).includes('status_code')) return { json: async () => ({ status_code: 'FINISHED' }) };
    if (String(u).endsWith('/media')) return { json: async () => ({ id: 'C1' }) };
    if (String(u).endsWith('/media_publish')) return { json: async () => ({ id: 'M1' }) };
  };
  const r = await IG.publicarImagen({ imageUrl: 'u', caption: 'Hola #Fe', env, sleep, fetchImpl });
  assert.deepEqual(r, { ok: true, id: 'M1' });
  assert.ok(urls.some(u => u.includes('IG9/media')) && !urls.some(u => u.includes('1402427610030236/media')));
});
