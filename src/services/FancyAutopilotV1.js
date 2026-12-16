'use strict';
// Fancy Autopilot V1 — owner approval page, weekly proposals and the 9/3/9 Chicago clock.
// Fancy-only. Off unless FANCY_AUTOPILOT_* variables are set. Never touches other brands.
//   9 am  -> next newly published article
//   3 pm  -> quick tip from an already published article
//   9 pm  -> Home Reset 30 promo (approved rotation)
const crypto = require('node:crypto');
const { createAutopilotStore } = require('./FancyAutopilotStoreV1');
// Content (canvas/image libs) is loaded lazily, only when generating proposals.
const content = () => require('./FancyAutopilotContentV1');
const { createWebRepo, publishApprovedArticle, ORIGIN } = require('./FancyAutopilotWebV1');
const { createFacebookLinkAdapter } = require('./FancyFacebookDistributorV1');
const { createMetaAdapter } = require('./FancyInstagramCheckpointPreviewV1');
const { verifyReviewedImage } = require('./FancyReviewedImagePreviewV1');
const { createReelsStore } = require('./FancyReelsV1');

const TZ = 'America/Chicago';
const SLOT_KINDS = Object.freeze({ 9: 'article', 15: 'tip', 21: 'promo' });
const FALLBACK = Object.freeze({ article: ['article', 'tip', 'promo'], tip: ['tip', 'promo'], promo: ['promo'] });
const WEEKLY_ARTICLES = 7;
const LANDING = ORIGIN + '/home-reset-30/';
const PROMO_IMAGE = ORIGIN + '/images/promo/home-reset-30-promo-1080x1350.jpg';
const PAGE_ID = '2645809545432358';

function chicagoParts(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(date).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), weekday: p.weekday };
}
function slotFor(date) {
  const c = chicagoParts(date);
  const kind = SLOT_KINDS[c.hour];
  if (!kind || c.minute >= 10) return null;
  return { key: `${c.day}T${String(c.hour).padStart(2, '0')}`, kind };
}
function captionText(c, linkLine) {
  return [c.hook, '', c.context, '', c.question, '', linkLine].join('\n');
}
const TAGS = '#FancyByRoxette #FancyHome #OrganizaciónDelHogar #HomeReset30';

// Build the two platform messages for a selected item.
function buildPost(item) {
  if (item.kind === 'article') {
    const p = item.payload, url = `${ORIGIN}/home/${p.draft.slug}/`;
    return { url, image: { url: `${ORIGIN}/images/home/${p.draft.slug}-instagram.jpg`, sha256: p.shas.instagram },
      facebook: captionText(p.social.caption, 'Guía completa 👉 ' + url + '\n' + TAGS),
      instagram: captionText(p.social.caption, 'Guía completa en fancybyroxette.com 🔗\n' + TAGS) };
  }
  if (item.kind === 'tip') {
    const parent = item.parent_payload, slug = parent.draft.slug, url = `${ORIGIN}/home/${slug}/`;
    return { url, image: { url: `${ORIGIN}/images/home/${slug}-instagram.jpg`, sha256: parent.shas.instagram },
      facebook: captionText(item.payload.caption, 'Más ideas 👉 ' + url + '\n' + TAGS),
      instagram: captionText(item.payload.caption, 'Más ideas en fancybyroxette.com 🔗\n' + TAGS) };
  }
  return { url: LANDING, image: item.payload.image,
    facebook: captionText(item.payload.caption, '$27 USD · acceso inmediato 👉 ' + LANDING + '\n#HomeReset30 #FancyByRoxette #OrganizaciónDelHogar'),
    instagram: captionText(item.payload.caption, '$27 USD · acceso inmediato. Enlace en la bio 🔗\n#HomeReset30 #FancyByRoxette #OrganizaciónDelHogar') };
}
async function selectItem(store, kind) {
  for (const k of FALLBACK[kind]) {
    const item = k === 'article' ? await store.nextArticle() : k === 'tip' ? await store.nextTip() : await store.nextPromo();
    if (item) return item;
  }
  return null;
}
// One slot, one attempt. Ambiguous Meta outcomes are recorded, never retried.
async function runSlot({ store, slot, env = process.env, fetchImpl = globalThis.fetch, facebookAdapter, instagramAdapter }) {
  if (!(await store.claimSlot(slot.key, slot.kind))) return { state: 'slot_already_claimed' };
  const item = await selectItem(store, slot.kind);
  if (!item) { await store.finishSlot(slot.key, { state: 'no_candidate' }); return { state: 'no_candidate' }; }
  const post = buildPost(item);
  try {
    const page = await fetchImpl(post.url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!page.ok) throw Error('Destination not live: HTTP ' + page.status);
    await verifyReviewedImage({ url: post.image.url, sha256: post.image.sha256, fetchImpl });
  } catch (e) { await store.finishSlot(slot.key, { state: 'precheck_failed', itemId: item.id, error: e.message }); return { state: 'precheck_failed' }; }
  const fb = facebookAdapter || createFacebookLinkAdapter({ token: env.FANCY_BY_TOKEN, fetchImpl, dryRun: false });
  let facebookId;
  try {
    const r = await fb.publish({ platform: 'facebook', pageId: PAGE_ID, status: 'pending_review', idempotencyKey: 'fancy-autopilot:' + slot.key, url: post.url, message: post.facebook }, { approved: true });
    facebookId = r.externalPostId;
  } catch (e) { await store.finishSlot(slot.key, { state: 'facebook_unconfirmed', itemId: item.id, error: e.message }); return { state: 'facebook_unconfirmed' }; }
  await store.markPosted(item.id);
  const ig = instagramAdapter || createMetaAdapter({ enabled: true, fetchImpl });
  try {
    const created = await ig.create({ imageUrl: post.image.url, mediaReview: { sha256: post.image.sha256 }, message: post.instagram });
    if (!created || created.ok !== true || !created.creationId) throw Error('Container not created');
    if (await ig.waitReady(created.creationId) !== true) throw Error('Container not ready');
    const pub = await ig.publish(created.creationId);
    if (!pub || pub.ok !== true || !pub.mediaId) throw Error('Publish unconfirmed');
    await store.finishSlot(slot.key, { state: 'published', itemId: item.id, facebookId, instagramId: pub.mediaId });
    return { state: 'published', itemId: Number(item.id), kind: item.kind, facebookId, instagramId: pub.mediaId };
  } catch (e) {
    await store.finishSlot(slot.key, { state: 'facebook_published_instagram_unconfirmed', itemId: item.id, facebookId, error: e.message });
    return { state: 'facebook_published_instagram_unconfirmed' };
  }
}
async function seedPromos({ store, fetchImpl = globalThis.fetch }) {
  const known = new Set(await store.knownSlugs('promo'));
  const missing = content().PROMO_SEEDS.filter(p => !known.has(p.slug));
  if (!missing.length) return 0;
  const r = await fetchImpl(PROMO_IMAGE, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error('Promo image unavailable');
  const sha256 = crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex');
  for (const p of missing) await store.insertItem({ kind: 'promo', slug: p.slug, payload: { caption: p.caption, image: { url: PROMO_IMAGE, sha256 } } });
  return missing.length;
}
// Weekly batch: top the queue up to 7 article proposals (pending or approved-unposted).
async function generateWeek({ store, env = process.env, fetchImpl = globalThis.fetch, limit = WEEKLY_ARTICLES, logger = console }) {
  const open = await store.countByStatus('article', ['pending_review', 'approved', 'web_committed']);
  const want = Math.max(0, limit - open);
  const feed = await (await fetchImpl(ORIGIN + '/editorial-feed.json', { redirect: 'error', signal: AbortSignal.timeout(15000) })).json();
  const existing = [...(feed.articles || []), ...(feed.existingWebArticles || []), ...(feed.retiredWebArticles || [])].map(a => a.slug).concat(await store.knownSlugs('article'));
  const result = { promosSeeded: await seedPromos({ store, fetchImpl }), created: [], failed: [] };
  for (const topic of content().nextTopics(existing, want)) {
    try {
      const p = await content().produceArticleProposal({ topic, existingSlugs: existing, env, fetchImpl });
      await store.insertItem({ kind: 'article', slug: p.article.slug, payload: p.article.payload, images: p.article.images });
      for (const t of p.tips) await store.insertItem({ kind: 'tip', slug: t.slug, parentSlug: t.parentSlug, payload: t.payload });
      result.created.push(topic.slug);
    } catch (e) { result.failed.push({ slug: topic.slug, error: e.message }); logger.error('[Fancy Autopilot] proposal failed', topic.slug, e.message); }
  }
  return result;
}
async function decideAndPublish({ store, id, approve, env = process.env, fetchImpl = globalThis.fetch }) {
  const d = await store.decide(id, approve);
  if (!d) return { state: 'not_pending' };
  if (!approve || d.kind !== 'article') return { state: d.status };
  return commitToWeb({ store, id, env, fetchImpl });
}
async function retryWebPublish({ store, id, env = process.env, fetchImpl = globalThis.fetch }) {
  if (!(await store.claimWebRetry(id))) return { state: 'not_failed' };
  return commitToWeb({ store, id, env, fetchImpl });
}
async function commitToWeb({ store, id, env, fetchImpl }) {
  const item = await store.getItem(id);
  try {
    const repo = createWebRepo({ token: env.FANCY_WEB_GITHUB_TOKEN, branch: env.FANCY_WEB_BRANCH || 'main', fetchImpl });
    const r = await publishApprovedArticle({ item, repo });
    await store.setStatus(id, 'web_committed', { payload: { webCommit: r.commit } });
    return { state: 'web_committed', url: r.url };
  } catch (e) { await store.setStatus(id, 'web_failed', { error: e.message }); return { state: 'web_failed', error: e.message }; }
}
// Promote committed articles once Vercel serves the exact reviewed image.
async function confirmLive({ store, fetchImpl = globalThis.fetch }) {
  for (const item of await store.itemsWithStatus('article', 'web_committed')) {
    try {
      const slug = item.payload.draft.slug;
      const r = await fetchImpl(`${ORIGIN}/home/${slug}/`, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      await verifyReviewedImage({ url: `${ORIGIN}/images/home/${slug}-instagram.jpg`, sha256: item.payload.shas.instagram, fetchImpl });
      await store.setStatus(item.id, 'web_published');
    } catch (_) { /* not live yet; next tick */ }
  }
}
function startAutopilot({ pool, env = process.env, logger = console, now = () => new Date() }) {
  const generate = env.FANCY_AUTOPILOT_GENERATE === 'yes', post = env.FANCY_AUTOPILOT_POST === 'yes';
  if (!generate && !post) return { enabled: false };
  const store = createAutopilotStore(pool);
  let busy = false, ready = store.migrate().catch(e => { logger.error('[Fancy Autopilot] migrate failed', e.message); throw e; });
  const tick = async () => {
    if (busy) return; busy = true;
    try {
      await ready;
      await confirmLive({ store });
      const date = now(), c = chicagoParts(date);
      if (generate && c.weekday === 'Sun' && c.hour === 8 && await store.claimRun('week-' + c.day)) {
        const r = await generateWeek({ store, env, logger });
        await store.finishRun('week-' + c.day, r);
        logger.log('[Fancy Autopilot] weekly proposals', JSON.stringify({ created: r.created.length, failed: r.failed.length }));
      }
      const slot = post ? slotFor(date) : null;
      if (slot) logger.log('[Fancy Autopilot] slot', slot.key, JSON.stringify(await runSlot({ store, slot, env })));
    } catch (e) { logger.error('[Fancy Autopilot] tick error', e.message); }
    finally { busy = false; }
  };
  const timer = setInterval(() => { void tick(); }, 60000);
  logger.log('[Fancy Autopilot] enabled', JSON.stringify({ generate, post }));
  return { enabled: true, tick, store, stop() { clearInterval(timer); } };
}

// ── Owner approval page ─────────────────────────────────────────────────────
function keyOk(env, given) {
  const want = String(env.FANCY_APPROVAL_KEY || '');
  if (want.length < 24 || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(want).digest(), b = crypto.createHash('sha256').update(given).digest();
  return crypto.timingSafeEqual(a, b);
}
const h = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function capHtml(c) { return `<p class="cap"><b>${h(c.hook)}</b><br>${h(c.context)}<br><i>${h(c.question)}</i></p>`; }
function renderPage({ items, overview, k, flash, reels = [], failed = [] }) {
  const enc = encodeURIComponent(k);
  const btn = (id, label, approve, cls) => `<form method="post" action="/fancy/aprobar/decidir?k=${enc}"><input type="hidden" name="id" value="${id}"><input type="hidden" name="d" value="${approve ? 'si' : 'no'}"><button class="${cls}">${label}</button></form>`;
  const articles = items.filter(i => i.kind === 'article'), promos = items.filter(i => i.kind === 'promo');
  const tipsOf = slug => items.filter(i => i.kind === 'tip' && i.parent_slug === slug);
  const card = a => { const d = a.payload.draft, s = a.payload.social; return `<article class="card"><img src="/fancy/aprobar/img/${a.id}/instagram?k=${enc}" alt="${h(s.alt)}"><div class="b"><div class="lbl">ARTÍCULO · puntuación imagen ${h(a.payload.imageReview && a.payload.imageReview.score)}</div><h2>${h(d.title)}</h2><p>${h(d.summary)}</p><details><summary>Leer artículo completo</summary><p>${h(d.intro)}</p>${d.sections.map(x => `<h3>${h(x.heading)}</h3><p>${h(x.body)}</p>`).join('')}</details><div class="lbl">POST 9 AM</div>${capHtml(s.caption)}<div class="lbl">CONSEJOS 3 PM</div>${tipsOf(d.slug).map(t => capHtml(t.payload.caption)).join('')}<div class="lbl">AMAZON</div><p>${s.amazon.map(x => h(x.label)).join(' · ')}</p><div class="act">${btn(a.id, '✓ Aprobar y publicar', true, 'ok')}${btn(a.id, 'Rechazar', false, 'no')}</div></div></article>`; };
  const promoCard = p => `<article class="card promo"><div class="b"><div class="lbl">PROMO HOME RESET 30™ · 9 PM</div>${capHtml(p.payload.caption)}<div class="act">${btn(p.id, '✓ Aprobar', true, 'ok')}${btn(p.id, 'Rechazar', false, 'no')}</div></div></article>`;
  const reelCard = r => `<article class="card"><video src="/fancy/aprobar/reel/${r.id}.mp4?k=${enc}" controls playsinline preload="metadata" style="width:100%;display:block;background:#000"></video><div class="b"><div class="lbl">REEL · 6 PM · ${h(r.slug)}</div><p class="cap" style="white-space:pre-line">${h(r.publication)}</p><div class="act"><form method="post" action="/fancy/aprobar/reel-decidir?k=${enc}"><input type="hidden" name="id" value="${r.id}"><input type="hidden" name="d" value="si"><button class="ok">✓ Aprobar reel</button></form><form method="post" action="/fancy/aprobar/reel-decidir?k=${enc}"><input type="hidden" name="id" value="${r.id}"><input type="hidden" name="d" value="no"><button class="no">Rechazar</button></form></div></div></article>`;
  const failedCard = a => `<article class="card promo"><div class="b"><div class="lbl">ARTÍCULO APROBADO · LA WEB FALLÓ</div><h2>${h(a.payload.draft.title)}</h2><p class="meta">${h(a.error)}</p><form method="post" action="/fancy/aprobar/reintentar?k=${enc}"><input type="hidden" name="id" value="${a.id}"><button class="ok">↻ Reintentar publicación en la web</button></form></div></article>`;
  const counts = overview.counts.map(c => `${h(c.kind)} ${h(c.status)}: ${c.n}`).join(' · ');
  const posts = overview.posts.map(p => `<li>${h(p.slot_key)} · ${h(p.kind)} · <b>${h(p.state)}</b>${p.error ? ' · ' + h(p.error) : ''}</li>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Fancy · Aprobaciones</title><style>
body{margin:0;background:#fcfaf7;color:#292924;font:16px/1.6 Georgia,serif}header{padding:18px 20px;border-bottom:1px solid #e7e1d9;letter-spacing:.12em;font-weight:bold}main{max-width:720px;margin:0 auto;padding:16px}
.card{background:#fff;border:1px solid #e5e0d7;margin:18px 0;overflow:hidden}.card img{width:100%;display:block}.b{padding:18px}h2{font-weight:normal;font-size:24px;line-height:1.2;margin:6px 0}.lbl{font:11px Arial,sans-serif;letter-spacing:.15em;color:#6a735e;margin-top:14px}
.cap{background:#f2eee8;padding:12px;font:15px/1.6 Arial,sans-serif;margin:8px 0}details{font:15px/1.7 Arial,sans-serif;color:#54534e}.act{display:flex;gap:10px;margin-top:16px}.act form{flex:1}
button{width:100%;padding:16px;font:15px Arial,sans-serif;border:0;cursor:pointer}.ok{background:#292924;color:#fcfaf7}.no{background:#eee8df;color:#292924}.flash{background:#e9efe4;padding:12px;font:14px Arial,sans-serif}.meta{font:13px Arial,sans-serif;color:#68645f}
</style></head><body><header>FANCY · APROBACIONES</header><main>${flash ? `<p class="flash">${h(flash)}</p>` : ''}
<p class="meta">${articles.length} artículos y ${promos.length} promos esperan tu decisión. Al aprobar un artículo se publica en la web; sus posts salen solos a las 9 am, 3 pm y 9 pm (Chicago).</p>
${failed.map(failedCard).join('')}${articles.map(card).join('')}${reels.map(reelCard).join('')}${promos.map(promoCard).join('')}${!items.length && !reels.length ? '<p>No hay nada pendiente. Las propuestas nuevas llegan cada domingo.</p>' : ''}
<form method="post" action="/fancy/aprobar/generar?k=${enc}"><button class="no">Generar propuestas ahora</button></form>
<p class="meta">Estado: ${counts || '—'}</p><ul class="meta">${posts}</ul></main></body></html>`;
}
async function readForm(req) {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 4096) throw Error('Body too large'); }
  return Object.fromEntries(new URLSearchParams(body));
}
// Returns true when the request was handled.
async function handleAutopilotRequest(req, res, { pool, env = process.env, fetchImpl = globalThis.fetch }) {
  const u = new URL(req.url, 'http://x');
  if (!u.pathname.startsWith('/fancy/aprobar')) return false;
  const send = (code, body, type = 'text/html; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); res.end(body); };
  const k = u.searchParams.get('k');
  if (!keyOk(env, k)) { send(404, 'Not found', 'text/plain'); return true; }
  const store = createAutopilotStore(pool);
  await store.migrate();
  const back = msg => { res.writeHead(303, { Location: '/fancy/aprobar?k=' + encodeURIComponent(k) + '&m=' + encodeURIComponent(msg) }); res.end(); };
  const img = u.pathname.match(/^\/fancy\/aprobar\/img\/(\d+)\/(web|facebook|instagram)$/);
  if (img && req.method === 'GET') { const b = await store.image(Number(img[1]), img[2]); if (!b) send(404, 'Not found', 'text/plain'); else send(200, b, 'image/jpeg'); return true; }
  if (u.pathname === '/fancy/aprobar/decidir' && req.method === 'POST') {
    const f = await readForm(req), id = Number(f.id);
    if (!Number.isSafeInteger(id) || !['si', 'no'].includes(f.d)) { back('Solicitud no válida'); return true; }
    const r = await decideAndPublish({ store, id, approve: f.d === 'si', env, fetchImpl });
    back(r.state === 'web_committed' ? 'Aprobado: el artículo se está publicando en la web.' : r.state === 'approved' ? 'Aprobado.' : r.state === 'rejected' ? 'Rechazado.' : r.state === 'web_failed' ? 'Aprobado, pero la web falló: ' + r.error : 'Ya estaba decidido.');
    return true;
  }
  const reelStore = createReelsStore(pool);
  await reelStore.migrate();
  const vid = u.pathname.match(/^\/fancy\/aprobar\/reel\/(\d+)\.mp4$/);
  if (vid && req.method === 'GET') { const b = await reelStore.video(Number(vid[1])); if (!b) send(404, 'Not found', 'text/plain'); else send(200, b, 'video/mp4'); return true; }
  if (u.pathname === '/fancy/aprobar/reel-decidir' && req.method === 'POST') {
    const f = await readForm(req), id = Number(f.id);
    if (!Number.isSafeInteger(id) || !['si', 'no'].includes(f.d)) { back('Solicitud no válida'); return true; }
    const r = await reelStore.decide(id, f.d === 'si');
    back(!r ? 'Ya estaba decidido.' : r.status === 'approved' ? 'Reel aprobado: sale a las 6 pm.' : 'Reel rechazado.');
    return true;
  }
  if (u.pathname === '/fancy/aprobar/reintentar' && req.method === 'POST') {
    const f = await readForm(req), id = Number(f.id);
    if (!Number.isSafeInteger(id)) { back('Solicitud no válida'); return true; }
    const r = await retryWebPublish({ store, id, env, fetchImpl });
    back(r.state === 'web_committed' ? 'Listo: el artículo se está publicando en la web.' : r.state === 'web_failed' ? 'La web volvió a fallar: ' + r.error : 'Ese artículo ya no estaba pendiente de reintento.');
    return true;
  }
  if (u.pathname === '/fancy/aprobar/generar' && req.method === 'POST') {
    if (env.FANCY_AUTOPILOT_GENERATE !== 'yes') { back('La generación está apagada.'); return true; }
    const day = chicagoParts(new Date()).day;
    if (!(await store.claimRun('manual-' + day))) { back('Ya se generaron propuestas hoy.'); return true; }
    void generateWeek({ store, env, fetchImpl }).then(r => store.finishRun('manual-' + day, r)).catch(e => store.finishRun('manual-' + day, { error: e.message }));
    back('Generando propuestas: vuelve en 10–15 minutos.');
    return true;
  }
  if (u.pathname === '/fancy/aprobar' && req.method === 'GET') {
    send(200, renderPage({ items: await store.listForReview(), overview: await store.overview(), k, flash: u.searchParams.get('m'), reels: await reelStore.withStatus('pending_review'), failed: await store.itemsWithStatus('article', 'web_failed') }));
    return true;
  }
  send(404, 'Not found', 'text/plain');
  return true;
}
module.exports = { startAutopilot, handleAutopilotRequest, runSlot, retryWebPublish, slotFor, chicagoParts, buildPost, generateWeek, decideAndPublish, confirmLive, seedPromos, keyOk, renderPage };
