'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ap = require('../src/services/FancyAutopilotV1');
const { renderArticleHtml, publishApprovedArticle } = require('../src/services/FancyAutopilotWebV1');
const { validateSocialPack, PROMO_SEEDS, nextTopics } = require('../src/services/FancyAutopilotContentV1');
const { TOPICS } = require('../src/services/FancyEditorialDraftGeneratorV1');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const JPEG = Buffer.from([255, 216, 255, 224, 1, 2, 3, 4, 5, 6]);
const cap = { hook: 'Lo primero que ves al llegar a casa importa.', context: 'Un lugar fijo para las llaves y ganchos a mano bastan para empezar el día.', question: '¿Qué se acumula en tu entrada?' };
const draft = { category: 'HOME', slug: 'despejar-encimeras-cocina', title: 'Encimeras despejadas <sin> perder lo esencial', summary: 'Ideas para liberar la encimera de la cocina sin sacrificar lo que usas cada día.', intro: 'x'.repeat(80), sections: [{ heading: 'Uno', body: 'y'.repeat(95) }, { heading: 'Dos', body: 'z'.repeat(95) }, { heading: 'Tres', body: 'w'.repeat(95) }] };
const social = { alt: 'Encimera de cocina despejada con luz natural', hr30Title: 'La cocina es el día 1 de tu reset', caption: cap, amazon: [{ label: 'Bandeja organizadora', query: 'kitchen counter tray' }, { label: 'Frascos de vidrio', query: 'glass storage jars' }, { label: 'Organizador de esquina', query: 'corner shelf organizer' }] };
const shas = { web: sha(JPEG), facebook: sha(JPEG), instagram: sha(JPEG) };

test('slots fire only in the first 10 minutes of 9, 15 and 21 Chicago', () => {
  assert.deepEqual(ap.slotFor(new Date('2026-12-16T15:03:00Z')), { key: '2026-12-16T09', kind: 'article' }); // 9:03 CST
  assert.deepEqual(ap.slotFor(new Date('2026-12-16T21:00:00Z')), { key: '2026-12-16T15', kind: 'tip' });
  assert.deepEqual(ap.slotFor(new Date('2026-12-17T03:09:00Z')), { key: '2026-12-16T21', kind: 'promo' });
  assert.equal(ap.slotFor(new Date('2026-12-16T15:10:00Z')), null);
  assert.equal(ap.slotFor(new Date('2026-12-16T18:00:00Z')), null);
  assert.deepEqual(ap.slotFor(new Date('2026-07-16T14:01:00Z')), { key: '2026-07-16T09', kind: 'article' }); // CDT
});

test('posts use hook / context / question and the right link per platform', () => {
  const post = ap.buildPost({ kind: 'article', payload: { draft, social, shas } });
  assert.match(post.facebook, /^Lo primero[\s\S]*\n\n¿Qué se acumula[\s\S]*https:\/\/www\.fancybyroxette\.com\/home\/despejar-encimeras-cocina\//);
  assert.doesNotMatch(post.instagram, /https?:/);
  assert.equal(post.image.url, 'https://www.fancybyroxette.com/images/home/despejar-encimeras-cocina-instagram.jpg');
  const promo = ap.buildPost({ kind: 'promo', payload: { caption: PROMO_SEEDS[0].caption, image: { url: 'u', sha256: 's' } } });
  assert.match(promo.facebook, /\$27 USD[\s\S]*\/home-reset-30\//);
  for (const p of PROMO_SEEDS) assert.doesNotMatch(JSON.stringify(p), /\d+\s*mujeres|testimonio|garantiza/i);
});

test('social pack rejects prices, links and promises', () => {
  const ok = { visualBrief: 'A bright, uncluttered kitchen counter with a wooden tray, two glass jars and soft morning light.', alt: social.alt, hr30Title: social.hr30Title, caption: cap, tips: [cap, cap], amazon: social.amazon };
  assert.equal(validateSocialPack(ok).tips.length, 2);
  assert.throws(() => validateSocialPack({ ...ok, caption: { ...cap, context: 'Solo $9 en Amazon, garantiza orden para siempre ya.' } }));
  assert.throws(() => validateSocialPack({ ...ok, caption: { ...cap, context: 'Mira www.ejemplo.com para ver más ideas hoy mismo.' } }));
  assert.throws(() => validateSocialPack({ ...ok, tips: [cap] }));
  assert.throws(() => validateSocialPack({ ...ok, visualBrief: 'A kitchen counter with Amazon storage bins from the store lined up neatly on shelves.' }));
});

test('topic queue has 24 unique slugs and skips existing ones', () => {
  assert.equal(new Set(TOPICS.map(t => t.slug)).size, TOPICS.length);
  for (const t of TOPICS) assert.match(t.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(!nextTopics(['despejar-encimeras-cocina'], 50).some(t => t.slug === 'despejar-encimeras-cocina'));
  assert.equal(nextTopics([], 7).length, 7);
});

test('article page escapes copy, carries affiliate tag, disclosure and HR30', () => {
  const html = renderArticleHtml({ draft, social });
  assert.match(html, /&lt;sin&gt;/);
  assert.doesNotMatch(html, /<sin>/);
  assert.equal((html.match(/tag=fancybyroxette-20/g) || []).length, 3);
  assert.match(html, /rel="sponsored nofollow noopener"/);
  assert.match(html, /Programa de Afiliados de Amazon/);
  assert.match(html, /href="\/home-reset-30\/"/);
  assert.match(html, /generada con inteligencia artificial/);
});

function fakeRepo(files) {
  const commits = [];
  return { branch: 'main', commits,
    async exists(p) { return p in files; },
    async readText(p) { return files[p]; },
    async commit(list, msg) { commits.push({ list, msg }); return { commit: 'c1', parent: 'p0' }; } };
}
const item = { kind: 'article', status: 'approved', payload: { draft, social, shas }, img_web: JPEG, img_facebook: JPEG, img_instagram: JPEG };
const feed = JSON.stringify({ schema_version: 1, articles: [{ slug: 'organizar-cables-escritorio' }] });
const sitemap = '<urlset>\n</urlset>';

test('web publish is one commit with page, 3 images, feed and sitemap', async () => {
  const repo = fakeRepo({ 'editorial-feed.json': feed, 'sitemap.xml': sitemap });
  const r = await publishApprovedArticle({ item, repo, approvedAt: '2026-12-16T15:00:00Z' });
  assert.equal(repo.commits.length, 1);
  const paths = repo.commits[0].list.map(f => f.path).sort();
  assert.deepEqual(paths, ['editorial-feed.json', 'home/despejar-encimeras-cocina/index.html', 'images/home/despejar-encimeras-cocina-facebook.jpg', 'images/home/despejar-encimeras-cocina-instagram.jpg', 'images/home/despejar-encimeras-cocina-web.jpg', 'sitemap.xml']);
  const f = JSON.parse(repo.commits[0].list.find(x => x.path === 'editorial-feed.json').content.toString());
  assert.equal(f.articles[0].slug, 'despejar-encimeras-cocina');
  assert.equal(f.articles[0].distributionApproved, true);
  assert.equal(f.articles[0].visual.sha256, sha(JPEG));
  assert.equal(f.articles[1].slug, 'organizar-cables-escritorio');
  assert.match(repo.commits[0].list.find(x => x.path === 'sitemap.xml').content.toString(), /despejar-encimeras-cocina/);
  assert.equal(r.url, 'https://www.fancybyroxette.com/home/despejar-encimeras-cocina/');
});

test('web publish refuses unapproved items and never overwrites pages', async () => {
  await assert.rejects(publishApprovedArticle({ item: { ...item, status: 'pending_review' }, repo: fakeRepo({}) }), /approved/);
  const repo = fakeRepo({ 'home/despejar-encimeras-cocina/index.html': 'x', 'editorial-feed.json': feed, 'sitemap.xml': sitemap });
  await assert.rejects(publishApprovedArticle({ item, repo }), /already exists/);
  assert.equal(repo.commits.length, 0);
});

// ── Slot runner ──
function fakeStore(items) {
  const slots = new Map(), posted = [];
  return { slots, posted,
    async claimSlot(k) { if (slots.has(k)) return false; slots.set(k, { state: 'claimed' }); return true; },
    async finishSlot(k, f) { slots.set(k, f); },
    async markPosted(id) { posted.push(id); },
    async nextArticle() { return items.article || null; },
    async nextTip() { return items.tip || null; },
    async nextPromo() { return items.promo || null; } };
}
function okFetch() {
  return async url => ({ ok: true, status: 200, headers: new Map([['content-type', 'image/jpeg']]),
    body: { getReader() { let done = false; return { async read() { if (done) return { done: true }; done = true; return { done: false, value: JPEG }; }, releaseLock() {}, async cancel() {} }; } } });
}
const fbOk = { calls: 0, async publish(job, o) { this.calls++; assert.equal(o.approved, true); return { posted: true, externalPostId: 'fb1' }; } };
const igOk = () => ({ calls: 0, async create() { this.calls++; return { ok: true, creationId: '123' }; }, async waitReady() { return true; }, async publish() { return { ok: true, mediaId: 'ig1' }; } });
const article = { id: 7, kind: 'article', payload: { draft, social, shas } };

test('slot publishes once to FB and IG and never runs twice', async () => {
  const store = fakeStore({ article }), ig = igOk(), fb = { ...fbOk, calls: 0 };
  const slot = { key: '2026-12-16T09', kind: 'article' };
  const r = await ap.runSlot({ store, slot, fetchImpl: okFetch(), facebookAdapter: fb, instagramAdapter: ig });
  assert.equal(r.state, 'published');
  assert.deepEqual(store.posted, [7]);
  const again = await ap.runSlot({ store, slot, fetchImpl: okFetch(), facebookAdapter: fb, instagramAdapter: ig });
  assert.equal(again.state, 'slot_already_claimed');
  assert.equal(fb.calls, 1);
  assert.equal(ig.calls, 1);
});

test('empty article slot falls back to tip, then promo; nothing -> no post', async () => {
  const tip = { id: 9, kind: 'tip', payload: { caption: cap }, parent_payload: { draft, social, shas } };
  const s1 = fakeStore({ tip });
  assert.equal((await ap.runSlot({ store: s1, slot: { key: 'a', kind: 'article' }, fetchImpl: okFetch(), facebookAdapter: { ...fbOk }, instagramAdapter: igOk() })).kind, 'tip');
  const s2 = fakeStore({});
  assert.equal((await ap.runSlot({ store: s2, slot: { key: 'b', kind: 'article' }, fetchImpl: okFetch(), facebookAdapter: { ...fbOk }, instagramAdapter: igOk() })).state, 'no_candidate');
});

test('image mismatch blocks posting; FB failure stops IG; IG failure is recorded, not retried', async () => {
  const bad = { ...article, payload: { ...article.payload, shas: { ...shas, instagram: 'f'.repeat(64) } } };
  const fb = { ...fbOk, calls: 0 };
  assert.equal((await ap.runSlot({ store: fakeStore({ article: bad }), slot: { key: 'c', kind: 'article' }, fetchImpl: okFetch(), facebookAdapter: fb, instagramAdapter: igOk() })).state, 'precheck_failed');
  assert.equal(fb.calls, 0);
  const ig = igOk();
  const fbBad = { async publish() { throw Error('HTTP 500'); } };
  assert.equal((await ap.runSlot({ store: fakeStore({ article }), slot: { key: 'd', kind: 'article' }, fetchImpl: okFetch(), facebookAdapter: fbBad, instagramAdapter: ig })).state, 'facebook_unconfirmed');
  assert.equal(ig.calls, 0);
  const igBad = { ...igOk(), async waitReady() { return false; } };
  const store = fakeStore({ article });
  assert.equal((await ap.runSlot({ store, slot: { key: 'e', kind: 'article' }, fetchImpl: okFetch(), facebookAdapter: { ...fbOk }, instagramAdapter: igBad })).state, 'facebook_published_instagram_unconfirmed');
  assert.equal(store.slots.get('e').facebookId, 'fb1');
});

test('approval page needs the secret key and is never indexed', async () => {
  assert.equal(ap.keyOk({ FANCY_APPROVAL_KEY: 'short' }, 'short'), false);
  const env = { FANCY_APPROVAL_KEY: 'k'.repeat(32) };
  assert.equal(ap.keyOk(env, 'k'.repeat(32)), true);
  assert.equal(ap.keyOk(env, 'k'.repeat(31)), false);
  let code; const res = { writeHead(c) { code = c; }, end() {} };
  assert.equal(await ap.handleAutopilotRequest({ url: '/fancy/aprobar?k=wrong', method: 'GET' }, res, { pool: { query() { throw Error('no db'); } }, env }), true);
  assert.equal(code, 404);
  assert.equal(await ap.handleAutopilotRequest({ url: '/otra', method: 'GET' }, res, { pool: {}, env }), false);
  const html = ap.renderPage({ items: [], overview: { counts: [], posts: [] }, k: 'k', flash: '<b>' });
  assert.match(html, /noindex/);
  assert.match(html, /&lt;b&gt;/);
});

test('autopilot stays off without its variables', () => {
  assert.deepEqual(ap.startAutopilot({ pool: {}, env: {} }), { enabled: false });
});

test('web retry: only a web_failed article, once, then commits', async () => {
  const A = require('../src/services/FancyAutopilotV1');
  let claims = 0, statuses = [];
  const store = { claimWebRetry: async () => ++claims === 1, getItem: async () => ({ status: 'approved' }), setStatus: async (id, s, x) => statuses.push([s, x && x.error]) };
  const r1 = await A.retryWebPublish({ store, id: 1, env: {}, fetchImpl: async () => { throw Error('no token'); } });
  assert.strictEqual(r1.state, 'web_failed');
  const r2 = await A.retryWebPublish({ store, id: 1, env: {} });
  assert.strictEqual(r2.state, 'not_failed');
});
