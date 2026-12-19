'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/services/Latina768V1');

const ENV = { LATINA768_ENABLED: 'yes', LATINA768_PAGE_ID: 'PAGE', LATINA768_PAGE_TOKEN: 'tok', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: '' };
const T = hhmm => new Date('2026-12-19T' + hhmm + ':00-06:00');

function fakePool() {
  const rows = [];
  const find = (f, k) => rows.find(r => r.fecha_central === f && r.franja === k);
  return { rows, query: async (sql, p = []) => {
    if (/CREATE TABLE/.test(sql)) return { rowCount: 0, rows: [] };
    if (/SELECT titulo/.test(sql)) return { rows: rows.filter(r => r.titulo).map(r => ({ titulo: r.titulo })) };
    if (/INSERT INTO/.test(sql)) { if (find(p[0], p[1])) return { rowCount: 0 }; rows.push({ fecha_central: p[0], franja: p[1], estado: 'generando' }); return { rowCount: 1 }; }
    if (/UPDATE latina768/.test(sql)) { Object.assign(find(p[0], p[1]), { estado: p[2], pilar: p[3], titulo: p[4], fb: p[5], ig: p[6], error: p[7] }); return { rowCount: 1 }; }
    throw new Error('sql ' + sql);
  } };
}

function fakeFetch(log, { igLinked = true } = {}) {
  return async (url, o = {}) => {
    url = String(url); log.push(url);
    const ok = x => ({ json: async () => x });
    if (url.includes('anthropic')) return ok({ content: [{ text: '{"titulo_es":"Automatiza tus citas hoy","titulo_en":"Automate your bookings today","caption":"Hola\\n— — —\\nHello","escena":"office"}' }] });
    if (url.endsWith('PAGE/photos')) return ok({ id: 'PH1', post_id: 'PAGE_1' });
    if (url.includes('instagram_business_account')) return ok(igLinked ? { instagram_business_account: { id: 'IG1', username: 'latina768' } } : {});
    if (url.includes('PH1?fields=images')) return ok({ images: [{ source: 'https://cdn/x.jpg' }] });
    if (url.endsWith('IG1/media')) return ok({ id: 'C1' });
    if (url.includes('C1?fields=status_code')) return ok({ status_code: 'FINISHED' });
    if (url.endsWith('IG1/media_publish')) return ok({ id: 'IGM1' });
    throw new Error('url ' + url);
  };
}

test('franjas 10 a. m. y 4 p. m. con margen de 50 min', () => {
  assert.equal(L.franjaActual(10 * 60).key, 'manana');
  assert.equal(L.franjaActual(16 * 60 + 49).key, 'tarde');
  assert.equal(L.franjaActual(10 * 60 + 50), null);
  assert.equal(L.franjaActual(9 * 60), null);
});

test('pilares distintos en las dos franjas del día', () => {
  assert.notEqual(L.pilarDelDia('2026-12-19', 'manana').key, L.pilarDelDia('2026-12-19', 'tarde').key);
});

test('desactivado sin flag o sin credenciales', () => {
  assert.equal(L.habilitado({}), false);
  assert.equal(L.habilitado({ ...ENV, LATINA768_PAGE_TOKEN: '' }), false);
  assert.equal(L.habilitado(ENV), true);
});

test('publica en Facebook y copia en Instagram, una sola vez por franja', async () => {
  L._reset(); const pool = fakePool(), log = [];
  await L.tick({ pool, ahora: T('10:05'), env: ENV, fetchImpl: fakeFetch(log), sleep: async () => {} });
  assert.equal(pool.rows.length, 1);
  assert.equal(pool.rows[0].estado, 'publicado');
  assert.equal(pool.rows[0].fb, 'PAGE_1');
  assert.equal(pool.rows[0].ig, 'IGM1');
  const n = log.length;
  await L.tick({ pool, ahora: T('10:20'), env: ENV, fetchImpl: fakeFetch(log), sleep: async () => {} });
  assert.equal(log.length, n, 'no repite la franja');
});

test('si Instagram falla, Facebook queda publicado y se anota el error', async () => {
  L._reset(); const pool = fakePool();
  await L.tick({ pool, ahora: T('16:01'), env: ENV, fetchImpl: fakeFetch([], { igLinked: false }), sleep: async () => {} });
  assert.equal(pool.rows[0].estado, 'publicado');
  assert.equal(pool.rows[0].fb, 'PAGE_1');
  assert.match(pool.rows[0].error, /^IG:/);
});

test('fuera de franja no hace nada', async () => {
  L._reset(); const pool = fakePool();
  await L.tick({ pool, ahora: T('12:00'), env: ENV, fetchImpl: () => { throw new Error('no'); } });
  assert.equal(pool.rows.length, 0);
});
