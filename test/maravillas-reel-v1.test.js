'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/services/MaravillasReelV1');

// Pool falso mínimo: guarda filas de maravillas_publicaciones
function fakePool() {
  const rows = []; let id = 0;
  return { rows, query: async (sql, p = []) => {
    if (/CREATE TABLE|ALTER TABLE/.test(sql)) return { rowCount: 0, rows: [] };
    if (/SELECT \* FROM maravillas_publicaciones/.test(sql)) return { rows: rows.filter(r => r.fecha_central === p[0] && r.franja === 'reel') };
    if (/SELECT afirmacion/.test(sql)) return { rows: [{ afirmacion: 'DIOS ES FIEL', referencia: 'Salmos 4:8' }] };
    if (/INSERT INTO/.test(sql)) { if (rows.some(r => r.fecha_central === p[0] && r.franja === 'reel')) return { rowCount: 0, rows: [] }; const r = { id: ++id, fecha_central: p[0], franja: 'reel', estado: 'encargando' }; rows.push(r); return { rowCount: 1, rows: [{ id: r.id }] }; }
    if (/estado='generando', job_id/.test(sql)) { Object.assign(rows.find(r => r.id === p[0]), { estado: 'generando', job_id: p[1] }); return { rowCount: 1 }; }
    if (/estado='publicando'/.test(sql)) { const r = rows.find(r => r.id === p[0] && r.estado === 'generando'); if (r) r.estado = 'publicando'; return { rowCount: r ? 1 : 0 }; }
    if (/estado='publicado'/.test(sql)) { Object.assign(rows.find(r => r.id === p[0]), { estado: 'publicado', fb_post_id: p[1] }); return { rowCount: 1 }; }
    if (/estado='fallido'/.test(sql)) { Object.assign(rows.find(r => r.id === p[0]), { estado: 'fallido', error: p[1] }); return { rowCount: 1 }; }
    throw new Error('sql no esperado: ' + sql);
  } };
}
const T = (hhmm) => new Date('2026-12-16T' + hhmm + ':00-06:00'); // hora Central (CST)

test('flujo completo: encarga 17:30, espera, publica 18:00 una sola vez', async () => {
  process.env.MARAVILLAS_REEL_ENABLED = 'yes'; process.env.REELS_FACTORY_URL = 'https://f'; process.env.REELS_SERVICE_TOKEN = 'x'.repeat(30);
  const pool = fakePool(); const page = { id: 'P', token: 'T' };
  let status = 'RUNNING'; const posted = [];
  global.fetch = async (url, o = {}) => {
    url = String(url);
    if (url === 'https://f/api/jobs') return { json: async () => ({ id: 'job1' }) };
    if (url === 'https://f/api/jobs/job1') return { json: async () => ({ status, publication: 'Título\n\nTexto #Fe\n' }) };
    if (url.endsWith('/reel.mp4')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(10) };
    if (url.includes('video_reels')) { const ph = o.body.get('upload_phase'); posted.push(ph); return { json: async () => ph === 'start' ? { video_id: 'V1' } : { success: true } }; }
    if (url.includes('rupload')) return { json: async () => ({ success: true }) };
    throw new Error('url ' + url);
  };
  await R.tickReel({ pool, page, ahora: T('17:10') }); assert.equal(pool.rows.length, 0);
  await R.tickReel({ pool, page, ahora: T('17:31') }); assert.equal(pool.rows[0].estado, 'generando');
  status = 'DONE';
  await R.tickReel({ pool, page, ahora: T('17:45') }); assert.equal(pool.rows[0].estado, 'generando'); // listo, pero aún no son las 6
  await R.tickReel({ pool, page, ahora: T('18:01') }); assert.equal(pool.rows[0].estado, 'publicado'); assert.equal(pool.rows[0].fb_post_id, 'V1');
  await R.tickReel({ pool, page, ahora: T('18:02') }); assert.deepEqual(posted, ['start', 'finish']);
});

test('si la fábrica falla calidad, no publica', async () => {
  const pool = fakePool(); const page = { id: 'P', token: 'T' };
  global.fetch = async (url) => String(url).endsWith('/api/jobs') ? { json: async () => ({ id: 'j' }) } : { json: async () => ({ status: 'QA_FAILED' }) };
  await R.tickReel({ pool, page, ahora: T('17:30') });
  await R.tickReel({ pool, page, ahora: T('18:05') });
  assert.equal(pool.rows[0].estado, 'fallido');
});

test('desactivado sin MARAVILLAS_REEL_ENABLED', async () => {
  delete process.env.MARAVILLAS_REEL_ENABLED; const pool = fakePool();
  await R.tickReel({ pool, page: { id: 'P', token: 'T' }, ahora: T('17:40') });
  assert.equal(pool.rows.length, 0);
});

test('tema incluye versículo base', () => assert.match(R.construirTema({ afirmacion: 'A', referencia: 'Juan 3:16' }), /Juan 3:16/));
