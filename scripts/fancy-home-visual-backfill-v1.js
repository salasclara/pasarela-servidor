'use strict';
// One-shot generation of a reviewed HOME image for an already-approved Fancy article.
// It never changes the public site, editorial feed, scheduler, Facebook or Instagram.
const path = require('node:path');
const RUNTIME_ROOT = process.env.FANCY_HOME_RUNTIME_ROOT || path.resolve(__dirname, '..');
const service = name => path.join(RUNTIME_ROOT, 'src', 'services', name);
const { Pool } = require('pg');
const budget = require(service('FancyHomeProductionBudgetV1'));
const { renderFancyHomeVisual } = require(service('FancyHomeAIVisualV1'));
const { createFancyDraftReviewStore } = require(service('FancyDraftReviewStoreV1'));
const { validateHomeArticle } = require(service('FancyHomeViralEditorialV1'));
const { selectHomeArtDirection } = require(service('FancyHomeArtDirectionV1'));

const FEED_URL = 'https://www.fancybyroxette.com/editorial-feed.json';
const VISUAL_BRIEFS = Object.freeze({
  'organizar-cajones-cocina-sin-comprar':
    'Editorial photograph of one real, compact kitchen drawer pulled open, everyday cooking utensils arranged in simple functional groups. Warm natural daylight, honest wood and metal textures, attainable lived-in home, clean composition. No brands, labels, text, packaging, hands, staged before-and-after, or fictional retail products.'
});
const requiredFlags = [
  'FANCY_HOME_VISUAL_BACKFILL_ENABLED',
  'FANCY_HOME_AI_VISUAL_ENABLED',
  'FANCY_HOME_SAVE_REVIEW',
  'FANCY_HOME_PRODUCTION_BUDGET_ENABLED'
];
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
function safeHtml(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, ' ').trim();
}
function requireFlags(env) {
  for (const key of requiredFlags) if (env[key] !== 'yes') throw Error(key + '_MUST_BE_yes');
  for (const key of ['TIKTOK_MCP_DATABASE_URL', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'FANCY_EDITORIAL_GITHUB_TOKEN'])
    if (!env[key]) throw Error(key + '_REQUIRED');
}
async function readApprovedArticle(slug, fetchImpl) {
  const response = await fetchImpl(FEED_URL, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error('FANCY_FEED_UNAVAILABLE');
  const feed = await response.json();
  if (feed?.schema_version !== 1 || feed?.category !== 'HOME' || !Array.isArray(feed.articles))
    throw Error('FANCY_FEED_SCHEMA_INVALID');
  const article = feed.articles.find(x => x.slug === slug);
  if (!article || article.status !== 'published' || article.category !== 'HOME' ||
      !article.reviewed_by || !article.approved_at ||
      article.url !== 'https://www.fancybyroxette.com/home/' + slug + '/' ||
      article.visual) throw Error('ARTICLE_NOT_ELIGIBLE_FOR_VISUAL_BACKFILL');
  const sections = Array.isArray(article.sections) ? article.sections.map(s => ({
    heading: clean(s?.heading), body: clean(s?.body)
  })) : [];
  const draft = validateHomeArticle({
    category: 'HOME', slug, title: clean(article.title), summary: clean(article.summary),
    intro: clean(article.intro), sections
  });
  return { article, draft };
}
async function run({ env = process.env, fetchImpl = globalThis.fetch, PoolClass = Pool } = {}) {
  requireFlags(env);
  const slug = String(env.FANCY_HOME_VISUAL_SLUG || '');
  const visualBrief = VISUAL_BRIEFS[slug];
  if (!visualBrief) throw Error('FANCY_HOME_VISUAL_SLUG_NOT_IN_APPROVED_QUEUE');
  const cfg = budget.config(env, new Date());
  if (!cfg) throw Error('FANCY_HOME_BUDGET_CONFIGURATION_INVALID_OR_WRONG_MONTH');
  const pool = new PoolClass({ connectionString: env.TIKTOK_MCP_DATABASE_URL, max: 1, connectionTimeoutMillis: 10000 });
  let budgetId = null;
  let outcome = null;
  try {
    const { article, draft } = await readApprovedArticle(slug, fetchImpl);
    const artStyle = selectHomeArtDirection({ title: draft.title, visualBrief }).id;
    const proposal = {
      status: 'draft', generatedBy: 'FancyHomeAIVisualV1',
      requiresEditorialReview: true, distributionApproved: false, revision: null,
      draft, visualBrief, artStyle, visualPolicyVersion: 'FANCY_HOME_ART_DIRECTION_V1',
      discovery: {
        brand: 'fancy_home', topic: draft.title, observedAt: new Date().toISOString(),
        signalType: 'EDITORIAL_IMAGE_BACKFILL', socialViralityConfirmed: false,
        searchTrafficLowerBound: null, signals: [], researchSources: []
      },
      productsVerified: false, imagesRightsReviewed: false, affiliateDisclosureReviewed: false,
      editorialImageUpdateFor: { slug, currentRevision: article.revision ?? null }
    };
    const reviewStore = createFancyDraftReviewStore({
      token: env.FANCY_EDITORIAL_GITHUB_TOKEN, dryRun: false, fetchImpl
    });
    const available = await reviewStore.canSave(proposal);
    if (!available.ok) throw Error('PRIVATE_REVIEW_BLOCKED_' + available.reason);
    budgetId = await budget.reservePackage(pool, cfg, 'visual-backfill:' + slug);
    if (!budgetId) throw Error('FANCY_HOME_BUDGET_LIMIT_DUPLICATE_OR_UNCERTAIN');
    const generated = await renderFancyHomeVisual(
      { ...draft, visualBrief, artStyle },
      { pool, env, fetcher: fetchImpl, budgetId }
    );
    if (generated.status !== 'AI_EDITORIAL_APPROVED') {
      outcome = {
        status: generated.status, saved: false, published: false, socialSent: false,
        visualScore: generated.visualEvidence?.visualScore ?? null,
        matchScore: generated.visualEvidence?.matchScore ?? null,
        reason: generated.visualEvidence?.reason ?? null
      };
      return outcome;
    }
    proposal.visual = generated.visual;
    proposal.visualEvidence = generated.visualEvidence;
    proposal.visualStatus = generated.status;
    proposal.aiDisclosure = generated.aiDisclosure;
    const saved = await reviewStore.save(proposal);
    outcome = {
      status: 'STAGED_FOR_PRIVATE_REVIEW', saved: saved.saved, reviewPath: saved.path,
      reviewBranch: saved.branch, assets: saved.assets,
      imageSha256: generated.visual.imageSha256,
      visualScore: generated.visualEvidence.visualScore,
      matchScore: generated.visualEvidence.matchScore,
      published: false, socialSent: false
    };
    return outcome;
  } finally {
    if (budgetId) {
      const row = (await pool.query(
        'SELECT paid_calls,cost_unknown,status FROM fancy_home_production_budget_v1 WHERE id=$1',
        [budgetId]
      )).rows[0];
      if (row && row.cost_unknown === false && Number(row.paid_calls) > 0)
        await budget.settlePackage(pool, budgetId);
      else if (row && row.cost_unknown === false && Number(row.paid_calls) === 0)
        await budget.reconcileUnused(pool, budgetId, { confirmedZeroPaidCalls: true });
    }
    await pool.end();
  }
}
if (require.main === module) run().then(result => console.log(JSON.stringify(result)))
  .catch(error => {
    const message = String(error?.message || '');
    const reason = /^(FANCY_|ARTICLE_|PRIVATE_REVIEW_|TIKTOK_MCP_DATABASE_URL_|OPENAI_API_KEY_|ANTHROPIC_API_KEY_|FANCY_EDITORIAL_GITHUB_TOKEN_)/.test(message)
      ? message : 'FANCY_HOME_VISUAL_BACKFILL_FAILED';
    console.log(JSON.stringify({ status: reason, saved: false, published: false, socialSent: false }));
    process.exitCode = 1;
  });
module.exports = { run, readApprovedArticle, VISUAL_BRIEFS };
