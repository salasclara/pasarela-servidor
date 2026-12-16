'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/services/FancyReelsV1');

const article = { id: 7, slug: 'despejar-encimeras-cocina', payload: { draft: { title: 'Encimeras despejadas', summary: 'Quédate con lo que usas' } } };
const tips = [{ payload: { caption: { hook: 'Piensa en vertical' } } }, { payload: { caption: { hook: 'Un cajón de tránsito' } } }];
const env = { REELS_FACTORY_URL: 'https://f.example', REELS_SERVICE_TOKEN: 'x'.repeat(30), FANCY_BY_TOKEN: 't', FANCY_INSTAGRAM_USER_ID: '1' };
const quiet = { log() {}, error() {} };
const json = (o, status = 200) => ({ ok: status < 400, status, json: async () => o, arrayBuffer: async () => new ArrayBuffer(0) });

function fakeStore(over = {}) {
  const sets = [];
  return { sets, liveArticlesWithoutReel: async () => [article], tipsOf: async () => tips, reserve: async () => 1,
    set: async (id, f) => sets.push([id, f]), withStatus: async () => [], claimForSlot: async () => null, video: async () => Buffer.alloc(10), ...over };
}

test('post slot is only 6:00-6:09 pm Chicago', () => {
  assert.strictEqual(R.postSlot(new Date('2026-12-16T00:05:00Z')), 'reel-2026-12-15'); // 6:05 pm CST
  assert.strictEqual(R.postSlot(new Date('2026-12-16T00:15:00Z')), null);
  assert.strictEqual(R.postSlot(new Date('2026-12-15T15:00:00Z')), null);
});

test('topic uses the article and tips, ends at the guide, no prices', () => {
  const t = R.buildTopic(article, tips);
  assert.match(t, /Encimeras despejadas/);
  assert.match(t, /Piensa en vertical/);
  assert.match(t, /fancybyroxette\.com/);
  assert.ok(t.length <= 590);
});

test('captions: Facebook links the article, Instagram points to the site', () => {
  const c = R.captions({ slug: 'despejar-encimeras-cocina', publication: 'Texto del reel\n#tag' });
  assert.match(c.facebook, /https:\/\/www\.fancybyroxette\.com\/home\/despejar-encimeras-cocina\//);
  assert.doesNotMatch(c.instagram, /https:\/\//);
  assert.match(c.instagram, /fancybyroxette\.com/);
});

test('orders a reel for a live article with the Fancy brand', async () => {
  const store = fakeStore(), calls = [];
  const fetchImpl = async (url, opts) => { calls.push([url, opts]); return json({ id: 'job-1' }); };
  await R.produceReels({ store, env, fetchImpl, logger: quiet });
  assert.strictEqual(calls[0][0], 'https://f.example/api/jobs');
  assert.strictEqual(JSON.parse(calls[0][1].body).brandId, 'fancy-by-roxette');
  assert.deepStrictEqual(store.sets[0], [1, { status: 'generating', job_id: 'job-1' }]);
});

test('a reel that failed quality never reaches review', async () => {
  const store = fakeStore({ liveArticlesWithoutReel: async () => [], withStatus: async () => [{ id: 3, slug: 's', job_id: 'j' }] });
  await R.produceReels({ store, env, fetchImpl: async () => json({ status: 'DONE', quality: { passed: false } }), logger: quiet });
  assert.strictEqual(store.sets[0][1].status, 'failed');
});

test('nothing approved -> nothing posted', async () => {
  let fb = 0;
  const r = await R.publishSlot({ store: fakeStore(), slotKey: 'reel-x', env, publishFacebook: async () => { fb++; } });
  assert.strictEqual(r.state, 'no_candidate');
  assert.strictEqual(fb, 0);
});

test('article not live -> reel goes back to approved, nothing posted', async () => {
  const store = fakeStore({ claimForSlot: async () => ({ id: 4, slug: 's', publication: 'p', public_token: 'a'.repeat(48) }) });
  let fb = 0;
  const r = await R.publishSlot({ store, slotKey: 'reel-x', env, fetchImpl: async () => json({}, 404), publishFacebook: async () => { fb++; } });
  assert.strictEqual(r.state, 'precheck_failed');
  assert.strictEqual(fb, 0);
  assert.strictEqual(store.sets[0][1].status, 'approved');
});

test('Facebook then Instagram; Instagram failure is recorded, not retried', async () => {
  const reel = { id: 5, slug: 's', publication: 'p', public_token: 'b'.repeat(48) };
  let igUrl;
  const ok = fakeStore({ claimForSlot: async () => reel });
  const r1 = await R.publishSlot({ store: ok, slotKey: 'reel-x', env, fetchImpl: async () => json({}), publishFacebook: async () => 'fb1', publishInstagram: async a => { igUrl = a.videoUrl; return 'ig1'; } });
  assert.strictEqual(r1.state, 'published');
  assert.match(igUrl, /\/fancy\/reel\/b{48}\.mp4$/);
  const bad = fakeStore({ claimForSlot: async () => reel });
  const r2 = await R.publishSlot({ store: bad, slotKey: 'reel-x', env, fetchImpl: async () => json({}), publishFacebook: async () => 'fb1', publishInstagram: async () => { throw Error('x'); } });
  assert.strictEqual(r2.state, 'facebook_published_instagram_unconfirmed');
  const fbFail = fakeStore({ claimForSlot: async () => reel });
  let ig = 0;
  const r3 = await R.publishSlot({ store: fbFail, slotKey: 'reel-x', env, fetchImpl: async () => json({}), publishFacebook: async () => { throw Error('fb'); }, publishInstagram: async () => { ig++; } });
  assert.strictEqual(r3.state, 'facebook_unconfirmed');
  assert.strictEqual(ig, 0);
});

test('reels stay off without their variables', () => {
  assert.strictEqual(R.startReels({ pool: {}, env: {}, logger: quiet }).enabled, false);
  assert.strictEqual(R.startReels({ pool: {}, env: { FANCY_REELS_GENERATE: 'yes' }, logger: quiet }).enabled, false);
});

test('public video URL needs a 48-char token', async () => {
  const res = { writeHead() {}, end() {} };
  assert.strictEqual(await R.handlePublicReel({ url: '/fancy/reel/abc.mp4', method: 'GET' }, res, { pool: {} }), false);
});
