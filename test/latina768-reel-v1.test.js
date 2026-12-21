'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/services/Latina768ReelV1');

const ENV = { LATINA768_REEL_ENABLED: 'yes', REELS_FACTORY_URL: 'https://fab', REELS_SERVICE_TOKEN: 's', LATINA768_PAGE_ID: 'PAGE', LATINA768_PAGE_TOKEN: 'tok' };
const T = (d, hhmm) => new Date('2026-12-' + d + 'T' + hhmm + ':00-06:00');

function fakePool() {
  const rows = {};
  return { rows, query: async (sql, p = []) => {
    if (/CREATE TABLE/.test(sql)) return { rowCount: 0, rows: [] };
    if (/^SELECT \*/.test(sql)) return { rows: rows[p[0]] ? [rows[p[0]]] : [] };
    if (/INSERT INTO/.test(sql)) { if (rows[p[0]]) return { rowCount: 0 }; rows[p[0]] = { fecha_central: p[0], estado: 'encargando', tema: p[1] }; return { rowCount: 1 }; }
    const r = rows[p[0]];
    if (/estado='generando', job_id/.test(sql)) { Object.assign(r, { estado: 'generando', job_id: p[1] }); return { rowCount: 1 }; }
    if (/estado='fallido'/.test(sql)) { Object.assign(r, { estado: 'fallido', error: p[1] }); return { rowCount: 1 }; }
    if (/estado='publicando'/.test(sql)) { if (r.estado !== 'generando') return { rowCount: 0 }; r.estado = 'publicando'; return { rowCount: 1 }; }
    if (/estado='publicado'/.test(sql)) { Object.assign(r, { estado: 'publicado', fb_video_id: p[1] }); return { rowCount: 1 }; }
    if (/ig_media_id=/.test(sql)) { Object.assign(r, { ig_media_id: p[1], error: p[2] }); return { rowCount: 1 }; }
    throw new Error('sql ' + sql);
  } };
}

function fakeFetch(log, job) {
  return async (url, o = {}) => {
    url = String(url); log.push(url);
    const ok = x => ({ ok: true, json: async () => x, arrayBuffer: async () => new ArrayBuffer(8) });
    if (url === 'https://fab/api/jobs') { log.body = JSON.parse(o.body); return ok({ id: 'J1' }); }
    if (url === 'https://fab/api/jobs/J1') return ok(job);
    if (url.endsWith('/reel.mp4')) return ok({});
    if (url.includes('instagram_business_account')) return ok({ instagram_business_account: { id: 'IG1' } });
    if (url.includes('VID1?fields=source')) return ok({ source: 'https://cdn/v.mp4' });
    if (url.endsWith('IG1/media')) return ok({ id: 'C1' });
    if (url.includes('C1?fields=status_code')) return ok({ status_code: 'FINISHED' });
    if (url.endsWith('IG1/media_publish')) return ok({ id: 'IGR1' });
    throw new Error('url ' + url);
  };
}
const fb = calls => async ({ page, descripcion }) => { calls.push({ page, descripcion }); return { id: 'VID1', pageToken: page.token }; };

test('apagado sin el interruptor o sin credenciales', () => {
  assert.equal(R.habilitado({}), false);
  assert.equal(R.habilitado({ ...ENV, LATINA768_REEL_ENABLED: 'no' }), false);
  assert.equal(R.habilitado(ENV), true);
});

test('encarga a las 6:30 pm con la marca latina768 y publica a las 7 pm en Facebook e Instagram', async () => {
  R._reset(); const pool = fakePool(), log = [], calls = [];
  const job = { status: 'DONE', publication: 'Responde tus reseñas hoy.\n---\nnotas internas' };
  await R.tickReel({ pool, ahora: T(21, '18:29'), env: ENV, fetchImpl: fakeFetch(log, job), publicarFb: fb(calls) });
  assert.equal(log.length, 0, 'antes de las 18:30 no hace nada');
  await R.tickReel({ pool, ahora: T(21, '18:30'), env: ENV, fetchImpl: fakeFetch(log, job), publicarFb: fb(calls) });
  assert.equal(log.body.brandId, 'latina768');
  assert.match(log.body.topic, /Prohibido citar estudios/);
  await R.tickReel({ pool, ahora: T(21, '18:45'), env: ENV, fetchImpl: fakeFetch(log, job), publicarFb: fb(calls) });
  assert.equal(calls.length, 0, 'listo pero antes de las 19:00 no publica');
  await R.tickReel({ pool, ahora: T(21, '19:00'), env: ENV, fetchImpl: fakeFetch(log, job), publicarFb: fb(calls), sleep: async () => {} });
  const r = pool.rows['2026-12-21'];
  assert.equal(r.estado, 'publicado'); assert.equal(r.fb_video_id, 'VID1'); assert.equal(r.ig_media_id, 'IGR1');
  assert.equal(calls[0].page.id, 'PAGE');
  assert.match(calls[0].descripcion, /^Responde tus reseñas hoy\.\n\n#Latina768/);
  await R.tickReel({ pool, ahora: T(21, '19:05'), env: ENV, fetchImpl: fakeFetch(log, job), publicarFb: fb(calls), sleep: async () => {} });
  assert.equal(calls.length, 1, 'nunca duplica');
});

test('no publica si el texto trae cifras o estudios sin fuente', async () => {
  R._reset(); const pool = fakePool(), calls = [];
  const job = { status: 'DONE', publication: 'Según estudios, vendes un 40% más' };
  for (const h of ['18:30', '19:00']) await R.tickReel({ pool, ahora: T(21, h), env: ENV, fetchImpl: fakeFetch([], job), publicarFb: fb(calls) });
  assert.equal(calls.length, 0);
  assert.equal(pool.rows['2026-12-21'].estado, 'fallido');
  assert.match(pool.rows['2026-12-21'].error, /sin fuente/);
});

test('si la fábrica no termina antes de las 20:30, queda como fallido', async () => {
  R._reset(); const pool = fakePool();
  const job = { status: 'RUNNING' };
  for (const h of ['18:30', '20:30']) await R.tickReel({ pool, ahora: T(21, h), env: ENV, fetchImpl: fakeFetch([], job), publicarFb: fb([]) });
  assert.match(pool.rows['2026-12-21'].error, /No terminó a tiempo/);
});

test('un fallo de Instagram no cambia Facebook', async () => {
  R._reset(); require('../src/services/Latina768V1')._reset(); const pool = fakePool(), calls = [];
  const base = fakeFetch([], { status: 'DONE', publication: 'Hola' });
  const f = async (url, o) => String(url).includes('instagram_business_account') ? { json: async () => ({}) } : base(url, o);
  for (const h of ['18:30', '19:00']) await R.tickReel({ pool, ahora: T(22, h), env: ENV, fetchImpl: f, publicarFb: fb(calls), sleep: async () => {} });
  assert.equal(pool.rows['2026-12-22'].estado, 'publicado');
  assert.match(pool.rows['2026-12-22'].error, /^IG:/);
});

test('el tema rota a diario y respeta el límite de la fábrica', () => {
  assert.notEqual(R.construirTema('2026-12-21'), R.construirTema('2026-12-22'));
  assert.ok(R.construirTema('2026-12-21').length <= 590);
});

test('no repite hashtags si la fábrica ya los trae', async () => {
  R._reset(); require('../src/services/Latina768V1')._reset(); const pool = fakePool(), calls = [];
  const job = { status: 'DONE', publication: 'Consejo.\n\n#NegociosLatinos #MarketingDigital' };
  for (const h of ['18:30', '19:00']) await R.tickReel({ pool, ahora: T(23, h), env: ENV, fetchImpl: fakeFetch([], job), publicarFb: fb(calls), sleep: async () => {} });
  assert.equal(calls[0].descripcion, 'Consejo.\n\n#NegociosLatinos #MarketingDigital');
});
