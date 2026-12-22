'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Reel = require('../src/services/Latina768ReelV1');
const Foto = require('../src/services/Latina768V1');

test('MP4 de un solo uso: sirve el vídeo registrado y 404 para otros', () => {
  const t = Reel.registrarVideo(Buffer.from('abc'));
  const res = () => ({ code: 0, body: null, writeHead(c) { this.code = c; }, end(b) { this.body = b; } });
  const r1 = res();
  assert.strictEqual(Reel.handlePublicVideo({ url: '/latina768/reel/' + t + '.mp4', method: 'GET' }, r1), true);
  assert.strictEqual(r1.code, 200); assert.strictEqual(String(r1.body), 'abc');
  const r2 = res();
  Reel.handlePublicVideo({ url: '/latina768/reel/' + '0'.repeat(48) + '.mp4', method: 'GET' }, r2);
  assert.strictEqual(r2.code, 404);
  assert.strictEqual(Reel.handlePublicVideo({ url: '/otra', method: 'GET' }, res()), false);
});

test('copiarInstagram usa la URL propia y no pide la de Facebook', async () => {
  Foto._reset();
  const urls = [];
  const fetchImpl = async (u, o) => {
    urls.push(String(u) + ' ' + (o && o.body ? String(o.body) : ''));
    if (String(u).includes('instagram_business_account')) return { ok: true, json: async () => ({ instagram_business_account: { id: 'IG1' } }) };
    if (String(u).endsWith('/media')) return { ok: true, json: async () => ({ id: 'C1' }) };
    if (String(u).includes('status_code')) return { ok: true, json: async () => ({ status_code: 'FINISHED' }) };
    if (String(u).endsWith('/media_publish')) return { ok: true, json: async () => ({ id: 'M1' }) };
    return { ok: true, json: async () => ({}) };
  };
  const r = await Reel.copiarInstagram({ videoId: 'V1', videoUrl: 'https://x/latina768/reel/t.mp4', caption: 'hola',
    env: { LATINA768_PAGE_TOKEN: 't', LATINA768_PAGE_ID: 'P' }, fetchImpl, sleep: async () => {} });
  assert.deepStrictEqual(r, { ok: true, id: 'M1' });
  assert.ok(!urls.some(u => u.includes('fields=source')));
  assert.ok(urls.some(u => u.includes(encodeURIComponent('https://x/latina768/reel/t.mp4'))));
});

test('foto: reintenta media_publish si "Media ID is not available"', async () => {
  Foto._reset();
  let intentos = 0;
  const fetchImpl = async (u) => {
    u = String(u);
    if (u.includes('instagram_business_account')) return { json: async () => ({ instagram_business_account: { id: 'IG1' } }) };
    if (u.includes('fields=images')) return { json: async () => ({ images: [{ source: 'https://img' }] }) };
    if (u.endsWith('/media')) return { json: async () => ({ id: 'C1' }) };
    if (u.includes('status_code')) return { json: async () => ({ status_code: 'FINISHED' }) };
    if (u.endsWith('/media_publish')) { intentos++; return { json: async () => intentos < 3 ? ({ error: { message: 'Media ID is not available' } }) : ({ id: 'M9' }) }; }
    return { json: async () => ({}) };
  };
  const r = await Foto.publicarInstagram({ photoId: 'F', caption: 'x', env: { LATINA768_PAGE_TOKEN: 't', LATINA768_PAGE_ID: 'P' }, fetchImpl, sleep: async () => {} });
  assert.deepStrictEqual(r, { ok: true, id: 'M9' });
  assert.strictEqual(intentos, 3);
});
