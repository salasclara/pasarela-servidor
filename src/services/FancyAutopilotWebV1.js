'use strict';
// Fancy Autopilot V1 — publishes ONE owner-approved article to the Fancy website repo
// in a single atomic commit (HTML + 3 images + feed + sitemap). New slugs only.
const ORIGIN = 'https://www.fancybyroxette.com';
const AFFILIATE_TAG = 'fancybyroxette-20';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function renderArticleHtml({ draft, social }) {
  const slug = draft.slug, url = `${ORIGIN}/home/${slug}/`, img = `${ORIGIN}/images/home/${slug}`;
  const amazon = social.amazon.map(a => `<li><a href="https://www.amazon.com/s?k=${encodeURIComponent(a.query).replace(/%20/g, '+')}&amp;tag=${AFFILIATE_TAG}" target="_blank" rel="sponsored nofollow noopener">${esc(a.label)}</a></li>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow"><link rel="canonical" href="${url}"><meta name="description" content="${esc(draft.summary)}"><meta property="og:type" content="article"><meta property="og:title" content="${esc(draft.title)} | Fancy By Roxette"><meta property="og:description" content="${esc(draft.summary)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${img}-facebook.jpg"><meta property="og:image:alt" content="${esc(social.alt)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${img}-facebook.jpg"><title>${esc(draft.title)} | Fancy By Roxette</title><link rel="stylesheet" href="../../styles.css"></head>`
    + `<body><header class="header"><a class="brand" href="../../index.html">FANCY <small>BY ROXETTE</small></a></header><main class="story"><div class="label">HOME · FANCY JOURNAL</div><h1>${esc(draft.title)}</h1><p class="intro">${esc(draft.summary)}</p>`
    + `<figure style="margin:30px 0"><img src="/images/home/${slug}-web.jpg" alt="${esc(social.alt)}" width="1200" height="1500" style="display:block;width:100%;height:auto"><figcaption style="font:13px/1.5 Arial,sans-serif;color:#68645f;margin-top:8px">Imagen ilustrativa generada con inteligencia artificial.</figcaption></figure>`
    + `<p>${esc(draft.intro)}</p>${draft.sections.map(s => `<section><h2>${esc(s.heading)}</h2><p>${esc(s.body)}</p></section>`).join('')}`
    + `<aside class="hr30"><div class="label">HOME RESET 30™</div><h2>${esc(social.hr30Title)}</h2><p>Home Reset 30™ es el plan de Fancy By Roxette para ordenar tu casa en 30 días con tareas de 15 minutos, sin compras ni perfeccionismo. Incluye rutinas de mañana y noche, checklists imprimibles y una app para tu celular.</p><a class="hr30-btn" href="/home-reset-30/">Conocer el plan · $27 USD →</a></aside>`
    + `<section class="shop-later"><h2>Si después de una semana decides que sí necesitas algo</h2><p>Estas búsquedas en Amazon te ayudan a comparar opciones. Mide antes de comprar.</p><ul>${amazon}</ul></section>`
    + `<aside class="disclosure">Contenido editorial revisado. Fancy By Roxette participa en el Programa de Afiliados de Amazon. Si compras desde estos enlaces, podemos recibir una comisión sin costo adicional para ti. <a href="../../afiliados/">Más información</a>.</aside>`
    + `<a class="back" href="../../index.html">← Volver a HOME</a></main><footer><b>FANCY BY ROXETTE</b><p><a href="../../privacidad/">Privacidad</a> · <a href="../../afiliados/">Afiliados</a> · <a href="../../contacto/">Contacto</a></p></footer></body></html>`;
}
function feedEntry({ draft, social, shas }, approvedAt) {
  const url = `${ORIGIN}/home/${draft.slug}/`, img = `${ORIGIN}/images/home/${draft.slug}`, who = 'propietaria de Fancy By Roxette';
  return {
    category: 'HOME', slug: draft.slug, title: draft.title, summary: draft.summary, intro: draft.intro, sections: draft.sections,
    status: 'published', url, reviewed_by: who, approved_at: approvedAt, distributionApproved: true, revision: 1,
    visual: { url: img + '-web.jpg', sha256: shas.web, rightsReviewed: true, reviewedBy: who, reviewedAt: approvedAt, sourceUrl: img + '-web.jpg', alt: social.alt, credit: 'Fancy By Roxette · imagen ilustrativa generada con IA' },
    socialVisuals: { facebook: { url: img + '-facebook.jpg', sha256: shas.facebook }, instagram: { url: img + '-instagram.jpg', sha256: shas.instagram } }
  };
}
function createWebRepo({ token, repo = 'salasclara/fancy-by-roxette-web', branch = 'main', fetchImpl = globalThis.fetch }) {
  if (!token) throw Error('FANCY_WEB_GITHUB_TOKEN required');
  const api = (path, opts = {}) => fetchImpl('https://api.github.com/repos/' + repo + path, {
    ...opts, headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' }
  }).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw Error('GitHub ' + path.split('/').slice(0, 3).join('/') + ' HTTP ' + r.status); return j; });
  return {
    async readText(path, ref) {
      const j = await api('/contents/' + path + '?ref=' + encodeURIComponent(ref));
      return Buffer.from(j.content, 'base64').toString('utf8');
    },
    async exists(path, ref) {
      try { await api('/contents/' + path + '?ref=' + encodeURIComponent(ref)); return true; }
      catch (e) { if (/HTTP 404/.test(e.message)) return false; throw e; }
    },
    // files: [{path, content: Buffer}] -> one commit, fast-forward only.
    async commit(files, message) {
      const ref = await api('/git/ref/heads/' + branch);
      const parent = ref.object.sha;
      const base = await api('/git/commits/' + parent);
      const tree = [];
      for (const f of files) {
        const blob = await api('/git/blobs', { method: 'POST', body: JSON.stringify({ content: f.content.toString('base64'), encoding: 'base64' }) });
        tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const t = await api('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: base.tree.sha, tree }) });
      const c = await api('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: t.sha, parents: [parent] }) });
      await api('/git/refs/heads/' + branch, { method: 'PATCH', body: JSON.stringify({ sha: c.sha, force: false }) });
      return { commit: c.sha, parent };
    },
    branch
  };
}
async function publishApprovedArticle({ item, repo, approvedAt = new Date().toISOString() }) {
  const p = item.payload, slug = p.draft.slug;
  if (item.kind !== 'article' || item.status !== 'approved') throw Error('Only approved articles are published');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw Error('Invalid slug');
  if (!item.img_web || !item.img_facebook || !item.img_instagram) throw Error('Reviewed images missing');
  // New articles only: never overwrite an existing page.
  if (await repo.exists(`home/${slug}/index.html`, repo.branch)) throw Error('Page already exists: ' + slug);
  const feed = JSON.parse(await repo.readText('editorial-feed.json', repo.branch));
  if (feed.schema_version !== 1 || !Array.isArray(feed.articles)) throw Error('Unexpected feed schema');
  if (feed.articles.some(a => a.slug === slug)) throw Error('Slug already in feed: ' + slug);
  feed.articles.unshift(feedEntry(p, approvedAt));
  let sitemap = await repo.readText('sitemap.xml', repo.branch);
  const url = `${ORIGIN}/home/${slug}/`;
  if (!sitemap.includes(url)) sitemap = sitemap.replace('</urlset>', `  <url><loc>${url}</loc></url>\n</urlset>`);
  const files = [
    { path: `home/${slug}/index.html`, content: Buffer.from(renderArticleHtml(p)) },
    { path: `images/home/${slug}-web.jpg`, content: Buffer.from(item.img_web) },
    { path: `images/home/${slug}-facebook.jpg`, content: Buffer.from(item.img_facebook) },
    { path: `images/home/${slug}-instagram.jpg`, content: Buffer.from(item.img_instagram) },
    { path: 'editorial-feed.json', content: Buffer.from(JSON.stringify(feed, null, 2) + '\n') },
    { path: 'sitemap.xml', content: Buffer.from(sitemap) }
  ];
  const result = await repo.commit(files, `Publish owner-approved HOME review: ${slug} (Fancy Autopilot)`);
  return { ...result, url };
}
module.exports = { renderArticleHtml, feedEntry, createWebRepo, publishApprovedArticle, ORIGIN };
