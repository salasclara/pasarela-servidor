'use strict';

const { createHash } = require('node:crypto');
const ORIGIN = 'https://www.fancybyroxette.com';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ASIN = /^[A-Z0-9]{10}$/;
const TEN_MINUTES = 600_000;
const SOURCE_PREFIX = 'fancy-home-web:';
const INTENTS = [
  [/despensa|pantry/, 'airtight food storage containers', [/food/, /storage/, /container/]],
  [/cajon|drawer/, 'kitchen drawer utensil organizer', [/drawer/, /utensil|cutlery|silverware/, /organiz|divider|tray/]],
  [/cocina|kitchen|gabinete/, 'kitchen cabinet shelf organizer', [/cabinet|cupboard/, /shel(f|ves)|riser/, /kitchen|pantry|organiz/]],
  [/mesa de centro|coffee table|superficies limpias/, 'coffee table decorative tray', [/tray/, /coffee table|decorativ/]],
  [/entrada|zapato|entryway/, 'entryway narrow shoe rack', [/shoe/, /rack|shelf|bench/]],
  [/bano|bathroom/, 'bathroom counter organizer', [/bathroom/, /counter|vanity/, /organiz|shelf|tray/]]
];

const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const htmlText = value => value.replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function verifiedEntry(entry) {
  return entry?.category === 'HOME' && entry.status === 'published' &&
    typeof entry.slug === 'string' && entry.slug.length <= 120 && SLUG.test(entry.slug) &&
    typeof entry.reviewed_by === 'string' && Boolean(entry.reviewed_by.trim()) &&
    typeof entry.approved_at === 'string' && Number.isFinite(Date.parse(entry.approved_at)) &&
    typeof entry.title === 'string' && Boolean(entry.title.trim()) &&
    entry.url === ORIGIN + '/home/' + entry.slug + '/';
}

function searchPlan(entry) {
  const headline = fold([entry.slug.replaceAll('-', ' '), entry.title].join(' '));
  const sections = Array.isArray(entry.sections) ? entry.sections.slice(0, 15) : [];
  const body = fold([entry.summary, entry.intro, ...sections.flatMap(s => [s?.heading, s?.body])].join(' ')).slice(0, 40_000);
  const match = INTENTS.find(([pattern]) => pattern.test(headline)) || INTENTS.find(([pattern]) => pattern.test(body));
  return match ? { keyword: match[1], terms: match[2] } : null;
}

function amazonProductLink(value, asin, tag) {
  if (typeof value !== 'string' || !ASIN.test(asin) || !tag) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['www.amazon.com', 'amazon.com'].includes(url.host) &&
      !url.username && !url.password && !url.hash &&
      new RegExp('^/(?:[^/]+/)?(?:dp|gp/product)/' + asin + '/?$').test(url.pathname) &&
      url.searchParams.getAll('tag').length === 1 && url.searchParams.get('tag') === tag;
  } catch {
    return false;
  }
}

function amazonImage(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      ['m.media-amazon.com', 'images-na.ssl-images-amazon.com'].includes(url.host) &&
      !url.username && !url.password && !url.hash && url.pathname.startsWith('/images/I/');
  } catch {
    return false;
  }
}

function selectProducts(products, plan, tag) {
  const candidates = products.filter(product => product && ASIN.test(product.asin) &&
    typeof product.title === 'string' && product.title.trim() && product.title.length <= 1000 &&
    ['INSTOCK', 'INSTOCKSCARCE'].includes(String(product.availabilityType).replaceAll('_', '').toUpperCase()) &&
    amazonProductLink(product.detailPageURL, product.asin, tag) && amazonImage(product.image) &&
    plan.terms.every(term => term.test(fold(product.title))));
  const seenAsins = new Set();
  const seenTitles = new Set();
  // SearchItems order breaks ties after all topic terms have matched.
  return candidates.filter(product => {
    const title = fold(product.title).replace(/[^a-z0-9]+/g, ' ').trim();
    if (seenAsins.has(product.asin) || seenTitles.has(title)) return false;
    seenAsins.add(product.asin);
    seenTitles.add(title);
    return true;
  }).slice(0, 3);
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS fancy_home_article_products (
    slug TEXT PRIMARY KEY,
    editorial_fingerprint TEXT NOT NULL,
    asins TEXT[] NOT NULL DEFAULT '{}',
    confirmed_at TIMESTAMPTZ NOT NULL,
    refresh_after TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;

function createHomeAffiliates({ pool, search, save, tag, fetchImpl = globalThis.fetch,
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  async function readPublic(url) {
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Fancy web source unavailable');
    return response;
  }

  async function refresh() {
    const db = await pool.connect();
    let failure;
    try {
      // Keep one worker across replicas, independent of all publication schedules.
      const lock = await db.query('SELECT pg_try_advisory_lock(72441, 9613) AS acquired');
      if (!lock.rows[0].acquired) return;
      try {
        await db.query(`DELETE FROM fancy_product_catalog
          WHERE source_keyword LIKE $1 AND last_verified_at <= NOW() - INTERVAL '20 hours'`, [SOURCE_PREFIX + '%']);
        const feed = await (await readPublic(ORIGIN + '/editorial-feed.json')).json();
        if (feed?.schema_version !== 1 || feed.category !== 'HOME' || !Array.isArray(feed.articles)) return;
        const entries = new Map(feed.articles.slice(0, 100).filter(verifiedEntry).map(entry => [entry.slug, entry]));
        await db.query("DELETE FROM fancy_home_article_products WHERE slug <> '' AND NOT (slug = ANY($1::text[]))", [[...entries.keys()]]);
        const cooldown = await db.query("SELECT 1 FROM fancy_home_article_products WHERE slug = '' AND refresh_after > NOW()");
        let paused = cooldown.rowCount > 0;
        let searches = 0;
        for (const entry of entries.values()) {
          const plan = searchPlan(entry);
          if (!plan) continue;
          const fingerprint = createHash('sha256').update(JSON.stringify([
            entry.approved_at, entry.revision, entry.title, entry.summary, entry.intro, entry.sections, plan.keyword
          ])).digest('hex');
          let html;
          try {
            html = await (await readPublic(entry.url)).text();
          } catch {
            continue;
          }
          if (!html.includes('rel="canonical" href="' + entry.url + '"') ||
              !html.includes('<title>' + htmlText(entry.title) + ' | Fancy By Roxette</title>')) continue;
          const state = await db.query(`INSERT INTO fancy_home_article_products AS article
              (slug, editorial_fingerprint, confirmed_at) VALUES ($1, $2, NOW())
            ON CONFLICT (slug) DO UPDATE SET
              asins = CASE WHEN article.editorial_fingerprint = $2 THEN article.asins ELSE '{}' END,
              refresh_after = CASE WHEN article.editorial_fingerprint = $2 THEN article.refresh_after ELSE NOW() END,
              editorial_fingerprint = $2, confirmed_at = NOW()
            RETURNING refresh_after <= NOW() AS due`, [entry.slug, fingerprint]);
          if (!tag || paused || searches >= 3 || !state.rows[0].due) continue;
          if (searches++) await delay(1100);
          // Persist the interval before requesting Amazon, including on a crash or a denied request.
          await db.query(`UPDATE fancy_home_article_products SET refresh_after = NOW() + INTERVAL '6 hours'
            WHERE slug = $1`, [entry.slug]);
          try {
            const selected = selectProducts(await search(plan.keyword, 10), plan, tag);
            await db.query('BEGIN');
            try {
              const asins = [];
              for (const product of selected) {
                // Store only what this web feature needs. No prices, ratings or image binaries.
                const { asin, title, image, detailPageURL } = product;
                if (await save({ asin, title, image, detailPageURL }, {
                  category: 'HOME', status: 'active', sourceKeyword: SOURCE_PREFIX + plan.keyword,
                  homeAffiliate: true, db
                })) asins.push(asin);
              }
              await db.query('UPDATE fancy_home_article_products SET asins = $2 WHERE slug = $1', [entry.slug, asins]);
              await db.query('COMMIT');
            } catch (error) {
              await db.query('ROLLBACK');
              throw error;
            }
          } catch {
            // Include the entire HOME cohort in the backoff after an API/configuration failure.
            await db.query("UPDATE fancy_home_article_products SET asins = '{}'");
            await db.query(`INSERT INTO fancy_home_article_products
                (slug, editorial_fingerprint, confirmed_at, refresh_after)
              VALUES ('', '', NOW(), NOW() + INTERVAL '1 hour')
              ON CONFLICT (slug) DO UPDATE SET refresh_after = EXCLUDED.refresh_after`);
            paused = true;
          }
        }
      } finally {
        await db.query('SELECT pg_advisory_unlock(72441, 9613)');
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      db.release(failure);
    }
  }

  async function products(slug) {
    if (!tag || slug.length > 120 || !SLUG.test(slug)) return [];
    const { rows } = await pool.query(`
      SELECT p.asin, p.title, p.detail_url, p.image_url,
        p.last_verified_at + INTERVAL '20 hours' AS expires_at
      FROM fancy_home_article_products a
      JOIN LATERAL unnest(a.asins) WITH ORDINALITY AS s(asin, rank) ON TRUE
      JOIN fancy_product_catalog p ON p.asin = s.asin
      WHERE a.slug = $1 AND a.confirmed_at > NOW() - INTERVAL '20 minutes'
        AND p.category = 'HOME' AND p.status = 'active' AND p.source_keyword LIKE $2
        AND p.last_verified_at > NOW() - INTERVAL '20 hours'
      ORDER BY s.rank LIMIT 3`, [slug, SOURCE_PREFIX + '%']);
    return rows.filter(row => amazonProductLink(row.detail_url, row.asin, tag) && amazonImage(row.image_url))
      .map(row => ({ asin: row.asin, title: row.title, url: row.detail_url, image: row.image_url, expiresAt: row.expires_at }));
  }

  async function start() {
    await pool.query(SCHEMA);
    const run = () => refresh().catch(() => console.error('[Fancy HOME] Affiliate refresh unavailable'));
    await run();
    setInterval(run, TEN_MINUTES).unref();
  }

  async function respond(req, res, slug) {
    const allowed = req.headers.origin === ORIGIN;
    res.setHeader('Access-Control-Allow-Origin', ORIGIN);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    let items = [];
    if (allowed) {
      try { items = await products(slug); } catch { /* Editorial fallback. */ }
    }
    res.end(JSON.stringify({ products: items }));
  }

  return { start, refresh, products, respond };
}

module.exports = { createHomeAffiliates, verifiedEntry, searchPlan, selectProducts };
