'use strict';
// Fancy Reels V1 — one reel per approved, live article, made by Latina 768 Reels Factory.
// Fancy-only and off by default:
//   FANCY_REELS_GENERATE=yes -> order a reel for each web_published article, store it for owner review
//   FANCY_REELS_POST=yes     -> publish one approved reel per day at 6 pm Chicago (Facebook Reel + Instagram Reel)
// Needs REELS_FACTORY_URL + REELS_SERVICE_TOKEN (factory service key) and FANCY_BY_TOKEN / FANCY_INSTAGRAM_USER_ID.
// Rule kept: no live, approved web article = no reel, and no reel is published without the owner's approval.
const crypto = require('node:crypto');
const { publicarReelFacebook } = require('./MaravillasReelV1');

const ORIGIN = 'https://www.fancybyroxette.com';
const PAGE_ID = '2645809545432358';
const BRAND_ID = 'fancy-by-roxette';
const POST_HOUR = 18;
const GRAPH = 'https://graph.facebook.com/' + (process.env.META_GRAPH_VERSION || 'v26.0') + '/';
const TAGS = '#FancyByRoxette #FancyHome #OrganizaciónDelHogar #HomeReset30';

const MIGRATION = `CREATE TABLE IF NOT EXISTS fancy_reels_v1 (
  id serial PRIMARY KEY,
  article_id integer NOT NULL UNIQUE,
  slug text NOT NULL,
  job_id text,
  status text NOT NULL DEFAULT 'ordering',
  publication text,
  mp4 bytea,
  public_token text,
  slot_key text UNIQUE,
  facebook_id text,
  instagram_id text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now())`;

function chicago(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}
function postSlot(date) {
  const c = chicago(date);
  return c.hour === POST_HOUR && c.minute < 10 ? 'reel-' + c.day : null;
}
function buildTopic(article, tips) {
  const d = article.payload.draft;
  const parts = [`${d.title}.`, d.summary ? d.summary + '.' : ''];
  const t = tips.slice(0, 2).map(x => x.payload.caption && x.payload.caption.hook).filter(Boolean);
  if (t.length) parts.push('Consejos: ' + t.join(' / '));
  parts.push('Cierre: la guía completa está en fancybyroxette.com. Sin precios ni testimonios.');
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 590);
}
function captions(reel) {
  const url = `${ORIGIN}/home/${reel.slug}/`;
  const base = String(reel.publication || '').replace(/\n---[\s\S]*$/, '').trim().slice(0, 1800);
  return {
    url,
    facebook: `${base}\n\nGuía completa 👉 ${url}`.slice(0, 2200),
    instagram: `${base}\n\nGuía completa en fancybyroxette.com 🔗\n${TAGS}`.slice(0, 2200),
  };
}

function createReelsStore(pool) {
  const q = (s, p) => pool.query(s, p);
  return {
    migrate: () => q(MIGRATION),
    async liveArticlesWithoutReel(limit = 1) {
      return (await q(`SELECT a.id, a.slug, a.payload FROM fancy_autopilot_items_v1 a
        WHERE a.kind='article' AND a.status='web_published' AND NOT EXISTS (SELECT 1 FROM fancy_reels_v1 r WHERE r.article_id=a.id)
        ORDER BY a.web_published_at, a.id LIMIT $1`, [limit])).rows;
    },
    async tipsOf(slug) {
      return (await q(`SELECT payload FROM fancy_autopilot_items_v1 WHERE kind='tip' AND parent_slug=$1 ORDER BY id`, [slug])).rows;
    },
    async reserve(articleId, slug) {
      const r = await q(`INSERT INTO fancy_reels_v1(article_id, slug) VALUES($1,$2) ON CONFLICT (article_id) DO NOTHING RETURNING id`, [articleId, slug]);
      return r.rows[0] ? r.rows[0].id : null;
    },
    async set(id, fields) {
      const keys = Object.keys(fields);
      await q(`UPDATE fancy_reels_v1 SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [id, ...keys.map(k => fields[k])]);
    },
    async withStatus(status) {
      return (await q(`SELECT id, article_id, slug, job_id, status, publication, public_token, error, created_at FROM fancy_reels_v1 WHERE status=$1 ORDER BY id`, [status])).rows;
    },
    async decide(id, approve) {
      const r = await q(`UPDATE fancy_reels_v1 SET status=$2, public_token=CASE WHEN $2='approved' THEN $3 ELSE public_token END, updated_at=now()
        WHERE id=$1 AND status='pending_review' RETURNING id, status`, [id, approve ? 'approved' : 'rejected', crypto.randomBytes(24).toString('hex')]);
      return r.rows[0] || null;
    },
    // Atomic: one reel per day slot, oldest approved first.
    async claimForSlot(slotKey) {
      if ((await q(`SELECT 1 FROM fancy_reels_v1 WHERE slot_key=$1`, [slotKey])).rows.length) return null;
      const r = await q(`UPDATE fancy_reels_v1 SET status='publishing', slot_key=$1, updated_at=now()
        WHERE id=(SELECT id FROM fancy_reels_v1 WHERE status='approved' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) AND status='approved'
        RETURNING id, slug, publication, public_token`, [slotKey]);
      return r.rows[0] || null;
    },
    async video(id) { const r = await q(`SELECT mp4 FROM fancy_reels_v1 WHERE id=$1`, [id]); return r.rows[0] && r.rows[0].mp4; },
    async videoByToken(token) {
      if (!/^[a-f0-9]{48}$/.test(String(token))) return null;
      const r = await q(`SELECT mp4 FROM fancy_reels_v1 WHERE public_token=$1 AND status IN ('approved','publishing')`, [token]);
      return r.rows[0] && r.rows[0].mp4;
    },
    async recent() { return (await q(`SELECT id, slug, status, slot_key, error FROM fancy_reels_v1 ORDER BY updated_at DESC LIMIT 8`)).rows; },
  };
}

function factory(env, fetchImpl) {
  const base = String(env.REELS_FACTORY_URL || '').replace(/\/$/, '');
  return (path, opts = {}) => fetchImpl(base + path, { ...opts, signal: AbortSignal.timeout(60000),
    headers: { Authorization: 'Bearer ' + env.REELS_SERVICE_TOKEN, ...(opts.headers || {}) } });
}

// Order at most one new reel per tick; collect finished ones for review.
async function produceReels({ store, env = process.env, fetchImpl = globalThis.fetch, logger = console }) {
  const call = factory(env, fetchImpl);
  for (const a of await store.liveArticlesWithoutReel(1)) {
    const id = await store.reserve(a.id, a.slug);
    if (!id) continue;
    try {
      const r = await call('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandId: BRAND_ID, topic: buildTopic(a, await store.tipsOf(a.slug)), seconds: 25 }) });
      const j = await r.json();
      if (!j.id) throw Error('Fábrica: ' + JSON.stringify(j).slice(0, 200));
      await store.set(id, { status: 'generating', job_id: j.id });
      logger.log('[Fancy Reels] ordered', a.slug, j.id);
    } catch (e) { await store.set(id, { status: 'failed', error: e.message }); logger.error('[Fancy Reels] order failed', a.slug, e.message); }
  }
  for (const reel of await store.withStatus('generating')) {
    try {
      const job = await (await call('/api/jobs/' + reel.job_id)).json();
      if (['FAILED', 'QA_FAILED'].includes(job.status)) { await store.set(reel.id, { status: 'failed', error: 'Fábrica ' + job.status + ': ' + (job.error || 'control de calidad') }); continue; }
      if (job.status !== 'DONE') continue;
      if (!job.quality || job.quality.passed !== true) { await store.set(reel.id, { status: 'failed', error: 'No pasó el control de calidad' }); continue; }
      const v = await call('/files/reels/' + reel.job_id + '/reel.mp4');
      if (!v.ok) throw Error('Descarga MP4 HTTP ' + v.status);
      const mp4 = Buffer.from(await v.arrayBuffer());
      if (mp4.length < 100000 || mp4.length > 60 * 1024 * 1024) throw Error('Tamaño de vídeo inesperado');
      await store.set(reel.id, { status: 'pending_review', mp4, publication: String(job.publication || '') });
      logger.log('[Fancy Reels] ready for review', reel.slug);
    } catch (e) { logger.error('[Fancy Reels] poll error', reel.slug, e.message); }
  }
}

async function publishInstagramReel({ env, fetchImpl, videoUrl, caption, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const post = async (path, params) => {
    const r = await fetchImpl(GRAPH + path, { method: 'POST', body: new URLSearchParams({ ...params, access_token: env.FANCY_BY_TOKEN }), signal: AbortSignal.timeout(60000) });
    const j = await r.json();
    if (!r.ok || j.error) throw Error((j.error && j.error.message) || 'META_HTTP_' + r.status);
    return j;
  };
  const c = await post(env.FANCY_INSTAGRAM_USER_ID + '/media', { media_type: 'REELS', video_url: videoUrl, caption, share_to_feed: 'true' });
  for (let i = 0; i < 30; i++) {
    await sleep(10000);
    const s = await (await fetchImpl(GRAPH + c.id + '?fields=status_code', { headers: { Authorization: 'Bearer ' + env.FANCY_BY_TOKEN }, signal: AbortSignal.timeout(15000) })).json();
    if (s.status_code === 'FINISHED') return (await post(env.FANCY_INSTAGRAM_USER_ID + '/media_publish', { creation_id: c.id })).id;
    if (['ERROR', 'EXPIRED'].includes(s.status_code)) throw Error('Instagram procesó el vídeo con error');
  }
  throw Error('Instagram no terminó de procesar el vídeo');
}

// One reel per day slot, one attempt. Facebook first; ambiguous outcomes are recorded, never retried.
async function publishSlot({ store, slotKey, env = process.env, fetchImpl = globalThis.fetch, publishFacebook = publicarReelFacebook, publishInstagram = publishInstagramReel, sleep }) {
  const reel = await store.claimForSlot(slotKey);
  if (!reel) return { state: 'no_candidate' };
  const c = captions(reel);
  try {
    const page = await fetchImpl(c.url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!page.ok) throw Error('Artículo no está en la web: HTTP ' + page.status);
  } catch (e) { await store.set(reel.id, { status: 'approved', slot_key: null, error: 'Pospuesto: ' + e.message }); return { state: 'precheck_failed' }; }
  const mp4 = await store.video(reel.id);
  let facebookId;
  try { facebookId = await publishFacebook({ page: { id: PAGE_ID, token: env.FANCY_BY_TOKEN }, mp4, descripcion: c.facebook }); }
  catch (e) { await store.set(reel.id, { status: 'facebook_unconfirmed', error: e.message }); return { state: 'facebook_unconfirmed' }; }
  await store.set(reel.id, { facebook_id: String(facebookId) });
  try {
    const base = String(env.FANCY_REELS_PUBLIC_BASE || 'https://pasarela-servidor-production.up.railway.app').replace(/\/$/, '');
    const instagramId = await publishInstagram({ env, fetchImpl, videoUrl: `${base}/fancy/reel/${reel.public_token}.mp4`, caption: c.instagram, sleep });
    await store.set(reel.id, { status: 'published', instagram_id: String(instagramId), error: null });
    return { state: 'published', facebookId, instagramId };
  } catch (e) { await store.set(reel.id, { status: 'facebook_published_instagram_unconfirmed', error: e.message }); return { state: 'facebook_published_instagram_unconfirmed' }; }
}

function enabled(env) {
  return { generate: env.FANCY_REELS_GENERATE === 'yes', post: env.FANCY_REELS_POST === 'yes' };
}
function startReels({ pool, env = process.env, logger = console, now = () => new Date() }) {
  const on = enabled(env);
  if (!on.generate && !on.post) return { enabled: false };
  if (!env.REELS_FACTORY_URL || !env.REELS_SERVICE_TOKEN) { logger.error('[Fancy Reels] missing factory variables'); return { enabled: false }; }
  const store = createReelsStore(pool);
  const ready = store.migrate();
  let busy = false;
  const tick = async () => {
    if (busy) return; busy = true;
    try {
      await ready;
      if (on.generate) await produceReels({ store, env, logger });
      const slot = on.post ? postSlot(now()) : null;
      if (slot) logger.log('[Fancy Reels] slot', slot, JSON.stringify(await publishSlot({ store, slotKey: slot, env })));
    } catch (e) { logger.error('[Fancy Reels] tick error', e.message); }
    finally { busy = false; }
  };
  const timer = setInterval(() => { void tick(); }, 60000);
  logger.log('[Fancy Reels] enabled', JSON.stringify(on));
  return { enabled: true, tick, store, stop() { clearInterval(timer); } };
}

// Public, unguessable MP4 URL for Instagram to fetch (only approved/publishing reels).
async function handlePublicReel(req, res, { pool }) {
  const m = new URL(req.url, 'http://x').pathname.match(/^\/fancy\/reel\/([a-f0-9]{48})\.mp4$/);
  if (!m || req.method !== 'GET') return false;
  const store = createReelsStore(pool);
  await store.migrate();
  const mp4 = await store.videoByToken(m[1]);
  if (!mp4) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return true; }
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': mp4.length, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  res.end(mp4);
  return true;
}

module.exports = { createReelsStore, produceReels, publishSlot, publishInstagramReel, startReels, handlePublicReel, buildTopic, captions, postSlot, MIGRATION };
