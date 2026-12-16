'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/services/AmarEsReelV1');

function fakePool() {
  const rows = [];
  const find = f => rows.find(r => r.fecha_central === f);
  return { rows, query: async (sql, p = []) => {
    if (/CREATE TABLE/.test(sql)) return { rowCount: 0, rows: [] };
    if (/SELECT \* FROM amar_es_reels/.test(sql)) return { rows: rows.filter(r => r.fecha_central === p[0]) };
    if (/INSERT INTO amar_es_reels/.test(sql)) { if (find(p[0])) return { rowCount: 0 }; rows.push({ fecha_central: p[0], estado: 'encargando', tema: p[1] }); return { rowCount: 1 }; }
    if (/estado='generando', job_id/.test(sql)) { Object.assign(find(p[0]), { estado: 'generando', job_id: p[1] }); return { rowCount: 1 }; }
    if (/estado='publicando'/.test(sql)) { const r = find(p[0]); if (r && r.estado === 'generando') { r.estado = 'publicando'; return { rowCount: 1 }; } return { rowCount: 0 }; }
    if (/estado='publicado'/.test(sql)) { Object.assign(find(p[0]), { estado: 'publicado', fb_video_id: p[1] }); return { rowCount: 1 }; }
    if (/estado='fallido'/.test(sql)) { Object.assign(find(p[0]), { estado: 'fallido', error: p[1] }); return { rowCount: 1 }; }
    throw new Error('sql no esperado: ' + sql);
  } };
}
const T = hhmm => new Date('2026-12-16T' + hhmm + ':00-06:00');
const env = () => { process.env.AMAR_ES_REEL_ENABLED = 'yes'; process.env.REELS_FACTORY_URL = 'https://f'; process.env.REELS_SERVICE_TOKEN = 'x'.repeat(30); };

test('flujo completo: encarga 19:00 con marca amar-es y publica 19:30 una sola vez', async () => {
  env(); const pool = fakePool(); const page = { id: 'P', token: 'T' };
  let status = 'RUNNING'; const posted = []; let pedido;
  global.fetch = async (url, o = {}) => {
    url = String(url);
    if (url === 'https://f/api/jobs') { pedido = JSON.parse(o.body); return { json: async () => ({ id: 'job1' }) }; }
    if (url === 'https://f/api/jobs/job1') return { json: async () => ({ status, publication: 'Texto #AmarEs\n---\ncréditos' }) };
    if (url.endsWith('/reel.mp4')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(10) };
    if (url.includes('video_reels')) { const ph = o.body.get('upload_phase'); posted.push(ph); if (ph === 'finish') assert.equal(o.body.get('description'), 'Texto #AmarEs'); return { json: async () => ph === 'start' ? { video_id: 'V1' } : { success: true } }; }
    if (url.includes('rupload')) return { json: async () => ({ success: true }) };
    throw new Error('url ' + url);
  };
  await R.tickReel({ pool, page, ahora: T('18:59') }); assert.equal(pool.rows.length, 0);
  await R.tickReel({ pool, page, ahora: T('19:01') }); assert.equal(pool.rows[0].estado, 'generando'); assert.equal(pedido.brandId, 'amar-es');
  status = 'DONE';
  await R.tickReel({ pool, page, ahora: T('19:15') }); assert.equal(pool.rows[0].estado, 'generando');
  await R.tickReel({ pool, page, ahora: T('19:31') }); assert.equal(pool.rows[0].estado, 'publicado');
  await R.tickReel({ pool, page, ahora: T('19:32') }); assert.deepEqual(posted, ['start', 'finish']);
});

test('si la fábrica falla calidad, no publica', async () => {
  env(); const pool = fakePool();
  global.fetch = async url => String(url).endsWith('/api/jobs') ? { json: async () => ({ id: 'j' }) } : { json: async () => ({ status: 'QA_FAILED' }) };
  await R.tickReel({ pool, page: { id: 'P', token: 'T' }, ahora: T('19:00') });
  await R.tickReel({ pool, page: { id: 'P', token: 'T' }, ahora: T('19:40') });
  assert.equal(pool.rows[0].estado, 'fallido');
});

test('desactivado sin AMAR_ES_REEL_ENABLED', async () => {
  delete process.env.AMAR_ES_REEL_ENABLED; const pool = fakePool();
  await R.tickReel({ pool, page: { id: 'P', token: 'T' }, ahora: T('19:10') });
  assert.equal(pool.rows.length, 0);
});

test('el tema rota de pilar cada día', () => {
  assert.notEqual(R.construirTema('2026-12-16'), R.construirTema('2026-12-17'));
  assert.ok(R.construirTema('2026-12-16').length <= 590);
});
