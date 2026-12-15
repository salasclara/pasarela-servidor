'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/services/MaravillasV1');

test('franjas 9/15/21 y manual', () => {
  assert.equal(M.franjaFe(9).key, 'manana');
  assert.equal(M.franjaFe(15).key, 'tarde');
  assert.equal(M.franjaFe(21).key, 'noche');
  assert.equal(M.franjaFe(12).key, 'manual');
});

function fakePool() {
  const rows = new Map();
  return { query: async (sql, p) => {
    if (/CREATE TABLE/.test(sql)) return { rowCount: 0, rows: [] };
    if (/INSERT INTO/.test(sql)) {
      const k = p[0] + '|' + p[1]; const ex = rows.get(k);
      if (!ex) { rows.set(k, { id: rows.size + 1, estado: 'reservado' }); return { rowCount: 1, rows: [{ id: rows.size }] }; }
      if (ex.estado === 'fallido') { ex.estado = 'reservado'; return { rowCount: 1, rows: [{ id: ex.id }] }; }
      return { rowCount: 0, rows: [] };
    }
    if (/UPDATE/.test(sql)) { for (const v of rows.values()) if (v.id === p[0]) v.estado = p[1]; return { rowCount: 1 }; }
  } };
}

test('no publica dos veces la misma franja; reintenta si falló', async () => {
  const pool = fakePool();
  const a = await M.reservarFranja(pool, 'manana', '2026-12-15');
  assert.ok(a.ok);
  assert.equal((await M.reservarFranja(pool, 'manana', '2026-12-15')).ok, false);
  assert.ok((await M.reservarFranja(pool, 'tarde', '2026-12-15')).ok);
  await M.cerrarFranja(pool, a, { estado: 'fallido' });
  assert.ok((await M.reservarFranja(pool, 'manana', '2026-12-15')).ok);
});

test('si la base falla, publica sin control', async () => {
  const r = await M.reservarFranja({ query: async () => { throw new Error('down'); } }, 'noche');
  assert.ok(r.ok && r.sinControl);
});

test('imagen IA: usa OpenAI, nunca Pexels', async () => {
  process.env.OPENAI_API_KEY = 'test';
  let url = '';
  const buf = await M.generarImagenFeAI({ hero: 'PAZ', franjaKey: 'noche', fetchImpl: async (u) => { url = u; return { json: async () => ({ data: [{ b64_json: Buffer.from('png').toString('base64') }] }) }; } });
  assert.match(url, /api\.openai\.com/);
  assert.equal(buf.toString(), 'png');
});

test('fecha central', () => {
  assert.equal(M.fechaCentral(new Date('2026-12-16T03:00:00Z')), '2026-12-15');
});
