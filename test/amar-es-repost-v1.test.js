'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/services/AmarEsRepostV1');

function fakePool(usados = []) {
  const rows = [];
  const find = (f, k) => rows.find(r => r.fecha_central === f && r.franja === k);
  return { rows, query: async (sql, p = []) => {
    if (/CREATE TABLE/.test(sql)) return { rowCount: 0, rows: [] };
    if (/SELECT post_original/.test(sql)) return { rows: [...usados, ...rows.filter(r => r.post_original)].map(x => ({ post_original: x.post_original || x })) };
    if (/INSERT INTO/.test(sql)) { if (find(p[0], p[1])) return { rowCount: 0 }; rows.push({ fecha_central: p[0], franja: p[1], estado: p[2] || 'eligiendo' }); return { rowCount: 1 }; }
    if (/UPDATE amar_es_republicaciones/.test(sql)) { Object.assign(find(p[0], p[1]), { estado: p[2], post_original: p[3], fb_post_id: p[4], error: p[5] }); return { rowCount: 1 }; }
    throw new Error('sql no esperado: ' + sql);
  } };
}
const T = hhmm => new Date('2026-12-16T' + hhmm + ':00-06:00');
const viejo = '2026-10-01T10:00:00+0000', nuevo = '2026-12-10T10:00:00+0000';
function fakeGraph(posted) {
  global.fetch = async (url, o = {}) => {
    url = String(url);
    if (url.includes('/posts?')) return { json: async () => ({ data: [
      { id: 'A', created_time: viejo, message: 'texto A', full_picture: 'https://img/a', attachments: { data: [{ media_type: 'photo' }] } },
      { id: 'B', created_time: viejo, message: 'texto B', full_picture: 'https://img/b', attachments: { data: [{ media_type: 'photo' }] } },
      { id: 'N', created_time: nuevo, message: 'reciente', full_picture: 'https://img/n', attachments: { data: [{ media_type: 'photo' }] } },
      { id: 'V', created_time: viejo, message: 'video', full_picture: 'https://img/v', attachments: { data: [{ media_type: 'video' }] } },
    ] }) };
    if (url.endsWith('/photos')) { posted.push({ url: o.body.get('url'), caption: o.body.get('caption') }); return { json: async () => ({ id: 'ph', post_id: 'P_' + posted.length }) }; }
    throw new Error('url ' + url);
  };
}

test('franjas: 12 p. m. y 3 p. m., con 50 min de margen', () => {
  assert.equal(R.franjaActual(12 * 60).key, 'mediodia');
  assert.equal(R.franjaActual(12 * 60 + 49).key, 'mediodia');
  assert.equal(R.franjaActual(12 * 60 + 50), null); assert.equal(R.franjaActual(0), null);
  assert.equal(R.franjaActual(15 * 60 + 5).key, 'tarde');
  assert.equal(R.franjaActual(9 * 60), null);
});

test('republica una foto antigua con su texto, una sola vez por franja', async () => {
  process.env.AMAR_ES_REPOST_ENABLED = 'yes';
  const pool = fakePool(); const posted = []; fakeGraph(posted);
  await R.tickRepost({ pool, page: { id: 'P', token: 'T' }, ahora: T('12:01'), rnd: () => 0 });
  await R.tickRepost({ pool, page: { id: 'P', token: 'T' }, ahora: T('12:02'), rnd: () => 0 });
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0], { url: 'https://img/a', caption: 'texto A' });
  assert.equal(pool.rows[0].estado, 'publicado'); assert.equal(pool.rows[0].post_original, 'A');
});

test('no repite una foto usada en los últimos 60 días, ni usa recientes ni vídeos', async () => {
  process.env.AMAR_ES_REPOST_ENABLED = 'yes';
  const pool = fakePool(['A']); const posted = []; fakeGraph(posted);
  await R.tickRepost({ pool, page: { id: 'P', token: 'T' }, ahora: T('15:00'), rnd: () => 0 });
  assert.equal(posted[0].caption, 'texto B');
});

test('fuera de franja o apagado no hace nada', async () => {
  const posted = []; fakeGraph(posted);
  process.env.AMAR_ES_REPOST_ENABLED = 'yes';
  await R.tickRepost({ pool: fakePool(), page: { id: 'P', token: 'T' }, ahora: T('09:00') });
  delete process.env.AMAR_ES_REPOST_ENABLED;
  await R.tickRepost({ pool: fakePool(), page: { id: 'P', token: 'T' }, ahora: T('12:05') });
  assert.equal(posted.length, 0);
});
