'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHomeAffiliates, verifiedEntry, searchPlan, selectProducts } = require('../src/services/FancyHomeAffiliates');

const tag = 'fixture-20';
const entry = {
  category: 'HOME', slug: 'cajones', title: 'Organizar los cajones', status: 'published',
  url: 'https://www.fancybyroxette.com/home/cajones/', reviewed_by: 'Editorial',
  approved_at: '2026-11-12', distributionApproved: false
};
const candidate = (id, changes = {}) => {
  const asin = 'T00000000' + id;
  return {
    asin, title: 'Kitchen Drawer Utensil Organizer ' + id,
    detailPageURL: 'https://www.amazon.com/dp/' + asin + '?tag=' + tag,
    image: 'https://m.media-amazon.com/images/I/fixture.jpg', availabilityType: 'IN_STOCK',
    ...changes
  };
};

test('requires evidence of web approval independently of social authorization', () => {
  assert.equal(verifiedEntry(entry), true);
  assert.equal(verifiedEntry({ ...entry, distributionApproved: true, reviewed_by: '' }), false);
  assert.equal(verifiedEntry({ ...entry, status: 'approved' }), false);
  assert.equal(verifiedEntry({ ...entry, approved_at: 'pending' }), false);
  assert.equal(verifiedEntry({ ...entry, url: entry.url.replace('www.', 'preview.') }), false);
});

test('selects topic phrases from the headline or the article text', () => {
  assert.equal(searchPlan(entry).keyword, 'kitchen drawer utensil organizer');
  assert.equal(searchPlan({ slug: 'zonas', title: 'Organiza por zonas', sections: [{ body: 'En la despensa...' }] }).keyword,
    'airtight food storage containers');
  assert.equal(searchPlan({ slug: 'tema', title: 'Luz para leer' }), null);
});

test('keeps the first three relevant, complete, available and distinct products', () => {
  const inputs = [
    candidate(1, { title: 'Garden drawer organizer' }),
    candidate(2, { availabilityType: 'OUT_OF_STOCK' }),
    candidate(3, { availabilityType: null }),
    candidate(4, { image: null }),
    candidate(5, { detailPageURL: 'https://www.amazon.com/s?k=utensil&tag=' + tag }),
    candidate(6, { detailPageURL: 'https://www.amazon.com/dp/T000000007?tag=' + tag }),
    candidate(7, { detailPageURL: 'https://www.amazon.com/dp/T000000007?tag=other-20' }),
    candidate(8),
    candidate(8, { title: 'Other Kitchen Drawer Utensil Organizer' }),
    candidate(9, { title: candidate(8).title.toUpperCase() }),
    candidate(0, { availabilityType: 'IN_STOCK_SCARCE' }),
    candidate('A'),
    candidate('B')
  ];
  assert.deepEqual(selectProducts(inputs, searchPlan(entry), tag).map(item => item.asin),
    ['T000000008', 'T000000000', 'T00000000A']);
});

test('a denied API request clears stale links, backs off and never saves a product', async () => {
  const queries = [];
  const db = {
    async query(sql) {
      queries.push(sql);
      if (sql.includes('try_advisory_lock')) return { rows: [{ acquired: true }] };
      if (sql.includes('RETURNING refresh_after')) return { rows: [{ due: true }] };
      if (sql.includes('SELECT 1 FROM')) return { rowCount: queries.some(q => q.includes("VALUES ('', ''")) ? 1 : 0 };
      return { rows: [] };
    },
    release() {}
  };
  let calls = 0;
  const feed = { schema_version: 1, category: 'HOME', articles: [entry, { ...entry, slug: 'otra', url: entry.url.replace('cajones', 'otra') }] };
  const app = createHomeAffiliates({
    pool: { connect: async () => db, query: db.query },
    tag,
    search: async () => { calls++; throw Object.assign(new Error('denied'), { status: 403 }); },
    save: async () => assert.fail('A denied search must not write a product'),
    fetchImpl: async url => ({
      ok: true, json: async () => feed,
      text: async () => '<link rel="canonical" href="' + url + '"><title>' + entry.title + ' | Fancy By Roxette</title>'
    })
  });
  await app.refresh();
  await app.refresh();
  assert.equal(calls, 1);
  assert(queries.some(sql => sql.includes("SET asins = '{}'")));
  assert(queries.some(sql => sql.includes("INTERVAL '1 hour'")));
  assert.deepEqual(await app.products(entry.slug), []);
});

test('missing tag and unavailable database both leave the article without purchase cards', async () => {
  const pool = { query: async () => { throw new Error('database unavailable'); } };
  const disabled = createHomeAffiliates({ pool });
  assert.deepEqual(await disabled.products(entry.slug), []);
  const app = createHomeAffiliates({ pool, tag });
  const headers = new Map();
  let result;
  await app.respond({ headers: { origin: 'https://www.fancybyroxette.com' } }, {
    setHeader: (name, value) => headers.set(name, value),
    end: body => { result = JSON.parse(body); }
  }, entry.slug);
  assert.deepEqual(result, { products: [] });
  assert.equal(headers.get('Cache-Control'), 'private, no-store');
});
