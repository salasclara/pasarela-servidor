'use strict';
// One-shot Fancy HOME discovery. Read-only unless a review draft is explicitly requested.
// Never deploys a web article or sends to Facebook/Instagram.
const { FANCY_HOME } = require('../src/services/FancyHomeViralProfileV1');
const { discover } = require('../src/services/ViralFirstDiscoveryV1');
const { discoverMeasured } = require('../src/services/PasarelaMeasuredViralV1');
const { classifyTikTok } = require('../src/services/TikTokTrendEvidenceV1');
const { qualifyHomeCandidate, createFancyHomeAnthropicAdapter, generateFancyHomeDraft } =
  require('../src/services/FancyHomeViralEditorialV1');
const { renderFancyHomeVisual } = require('../src/services/FancyHomeAIVisualV1');
const productionBudget = require('../src/services/FancyHomeProductionBudgetV1');
const { createHomeRecoveryProposal } = require('../src/services/FancyHomeEditorialRecoveryV1');

async function fetchText(url) {
  const allowed = new Set(['news.google.com', 'trends.google.com']);
  let current = new URL(url);
  for (let i = 0; i < 5; i++) {
    if (current.protocol !== 'https:' || !allowed.has(current.hostname) ||
        current.username || current.password || current.port) throw Error('REDIRECT_BLOCKED');
    const response = await fetch(current, {
      signal: AbortSignal.timeout(12000), redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FancyHomeEditorialRadar/1.0)', Accept: 'application/rss+xml, application/xml, text/xml' }
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw Error('REDIRECT_BLOCKED');
      current = new URL(location, current);
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw Error('HTTP_' + response.status);
    const body = await response.text();
    if (body.length > 4000000) throw Error('RESPONSE_TOO_LARGE');
    return body;
  }
  throw Error('REDIRECT_BLOCKED');
}
async function readTikTok(pool, env = process.env) {
  if (!pool || env.TIKTOK_MCP_ENABLED !== 'yes' || !env.TIKTOK_MCP_BOOTSTRAP) {
    return { status: 'NOT_CONFIGURED', opportunities: [], exploratory: [] };
  }
  try {
    const { collect } = require('../src/services/TikTokRenewableDiscoveryV1');
    const snapshot = await collect({ pool, bootstrap: env.TIKTOK_MCP_BOOTSTRAP });
    return {
      status: snapshot.results.some(x => x.ok) ? 'OK' : 'NO_SUCCESSFUL_QUERIES',
      ...classifyTikTok(snapshot.results, {
        brand: 'fancy_home', observedAt: snapshot.observedAt
      })
    };
  } catch (e) {
    const msg = String(e?.message || '');
    return {
      status: /^(HTTP_\d{3}|REFRESH_FAILED|INVALID_BOOTSTRAP|INVALID_TOKEN_ENDPOINT)$/.test(msg) ? msg : 'TIKTOK_DISCOVERY_FAILED',
      opportunities: [], exploratory: []
    };
  }
}
async function runFancyHomeDiscovery({
  env = process.env, fetchTextImpl = fetchText, PoolClass, discovery = discover,
  measuredDiscovery = discoverMeasured, now = new Date()
} = {}) {
  if (env.FANCY_HOME_VIRAL_DISCOVERY_ENABLED !== 'yes')
    return { status: 'DISABLED', brand: 'fancy_home', published: false };
  const needsDb = !!env.YOUTUBE_API_KEY || env.FANCY_HOME_EDITORIAL_GENERATE === 'yes' || env.FANCY_HOME_AI_VISUAL_ENABLED === 'yes' ||
    (env.TIKTOK_MCP_ENABLED === 'yes' && !!env.TIKTOK_MCP_BOOTSTRAP);
  let pool = null;
  let budgetId = null;
  if (needsDb) {
    if (!env.TIKTOK_MCP_DATABASE_URL) throw Error('TIKTOK_MCP_DATABASE_URL required for measured/TikTok discovery and visual attempt ledger');
    const { Pool } = PoolClass ? { Pool: PoolClass } : require('pg');
    pool = new Pool({ connectionString: env.TIKTOK_MCP_DATABASE_URL, max: 1, connectionTimeoutMillis: 10000 });
  }
  try {
    let measured = { status: env.YOUTUBE_API_KEY ? 'DATABASE_REQUIRED' : 'NOT_CONFIGURED', seeds: [] };
    if (pool && env.YOUTUBE_API_KEY)
      measured = await measuredDiscovery({ pool, now, profile: FANCY_HOME.measured });
    const tiktok = await readTikTok(pool, env);
    const result = await discovery({
      brand: FANCY_HOME, fetchText: fetchTextImpl, now: now.getTime(),
      externalThemes: tiktok.opportunities, exploratoryThemes: tiktok.exploratory,
      measuredThemes: measured.seeds, maxThemes: 20
    });
    const qualified = (result.candidates || []).map(candidate => qualifyHomeCandidate(candidate, { now: now.getTime() })).filter(Boolean);
    const summary = {
      status: qualified.length ? 'HOME_TOPICS_READY_FOR_REVIEW' : 'NO_QUALIFIED_HOME_TOPIC',
      brand: 'fancy_home', mode: 'READ_ONLY', published: false,
      tiktokStatus: tiktok.status, youtubeStatus: measured.status,
      youtubeMeasuredVideos: measured.measuredCount ?? null,
      youtubeGrowthCandidates: measured.seeds.length,
      researchedHomeTopics: result.themesInvestigated,
      qualifiedHomeTopics: qualified.map(x => ({
        theme: x.theme, independentSources: x.articles.length,
        searchTrafficLowerBound: x.searchTrafficLowerBound,
        socialViralityConfirmed: false
      }))
    };
    if (env.FANCY_HOME_EDITORIAL_GENERATE !== 'yes' || !qualified.length)
      return { ...summary, draft: null, draftSaved: false };
    const budgetConfig = productionBudget.config(env, now);
    if (!budgetConfig) return { ...summary, status: 'BLOCKED_FANCY_HOME_BUDGET_CONFIGURATION_REQUIRED', draft: null, draftSaved: false, paidCallsMade: false };
    budgetId = await productionBudget.reservePackage(pool, budgetConfig, qualified[0].theme);
    if (!budgetId) return { ...summary, status: 'BLOCKED_FANCY_HOME_BUDGET_LIMIT_OR_DUPLICATE', draft: null, draftSaved: false, paidCallsMade: false };
    const { proposal } = await generateFancyHomeDraft({
      candidate: result.candidates.find(x => qualifyHomeCandidate(x, { now: now.getTime() })),
      adapter: createFancyHomeAnthropicAdapter({ apiKey: env.ANTHROPIC_API_KEY, pool, budgetId }),
      now
    });
    if (proposal) {
      proposal.productionBudgetId = budgetId;
      if (!await productionBudget.attachDraftSlug(pool, budgetId, proposal.draft.slug))
        return { ...summary, draft: null, draftSaved: false, status: 'BLOCKED_FANCY_HOME_BUDGET_DRAFT_LINK' };
    }
    let visualStatus = 'NOT_REQUESTED';
    let reviewStore = null;
    if (proposal && env.FANCY_HOME_AI_VISUAL_ENABLED === 'yes') {
      // Never pay to generate a visual unless it can be staged for editorial review.
      if (env.FANCY_HOME_SAVE_REVIEW !== 'yes' || !env.FANCY_EDITORIAL_GITHUB_TOKEN) {
        return { ...summary, draft: proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle,
          visualStatus: 'BLOCKED_PRIVATE_REVIEW_STORAGE_REQUIRED', draftSaved: false };
      }
      const { createFancyDraftReviewStore } = require('../src/services/FancyDraftReviewStoreV1');
      reviewStore = createFancyDraftReviewStore({ token: env.FANCY_EDITORIAL_GITHUB_TOKEN, dryRun: false });
      const available = await reviewStore.canSave(proposal);
      if (!available.ok) {
        return { ...summary, draft: proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle,
          visualStatus: 'BLOCKED_' + available.reason, draftSaved: false };
      }
      const generated = await renderFancyHomeVisual({ ...proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle, discovery: proposal.discovery }, { pool, env, budgetId });
      visualStatus = generated.status;
      if (generated.status === 'AI_EDITORIAL_APPROVED') {
        proposal.visual = generated.visual;
        proposal.visualEvidence = generated.visualEvidence;
        proposal.aiDisclosure = generated.aiDisclosure;
        proposal.visualStatus = generated.status;
      } else {
        if (generated.status === 'AI_EDITORIAL_REJECTED' && generated.reviewImage && env.FANCY_HOME_SAVE_REVIEW === 'yes') {
          proposal.visual = generated.reviewImage;
          proposal.visualEvidence = generated.visualEvidence;
          proposal.visualStatus = generated.status;
          const rejectedDraft = await reviewStore.save(proposal);
          const recovery = createHomeRecoveryProposal({
            draft: proposal,
            review: generated.visualEvidence,
            sourceEvidence: proposal.discovery,
            imageSha256: generated.reviewImage.imageSha256,
            sourceReviewPath: rejectedDraft.path
          });
          if (recovery) {
            const { createFancyHomeRecoveryReviewStore } = require('../src/services/FancyHomeRecoveryReviewStoreV1');
            const recoveryStore = createFancyHomeRecoveryReviewStore({ token: env.FANCY_EDITORIAL_GITHUB_TOKEN, dryRun: false });
            const availableRecovery = await recoveryStore.canSave(recovery);
            if (availableRecovery.ok) {
              const savedRecovery = await recoveryStore.save(recovery);
              return { ...summary, draft: proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle,
                visualStatus, draftSaved: rejectedDraft.saved, reviewPath: rejectedDraft.path,
                recoveryStatus: recovery.status, recoverySaved: savedRecovery.saved, recoveryPath: savedRecovery.path,
                recoveryRequiresEditorialReview: true, recoveryRequiresNewVisual: false };
            }
            return { ...summary, draft: proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle,
              visualStatus, draftSaved: rejectedDraft.saved, reviewPath: rejectedDraft.path,
              recoveryStatus: 'RECOVERY_REVIEW_BLOCKED_' + availableRecovery.reason,
              recoveryRequiresEditorialReview: true, recoveryRequiresNewVisual: false };
          }
          return { ...summary, draft: proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle,
            visualStatus, draftSaved: rejectedDraft.saved, reviewPath: rejectedDraft.path,
            recoveryStatus: 'NO_SAFE_RECOVERY_SUGGESTION', requiresVisualReview: true };
        }
        return { ...summary, draft: proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle,
          visualStatus, draftSaved: false, requiresVisualReview: true };
      }
    }
    if (env.FANCY_HOME_SAVE_REVIEW !== 'yes')
      return { ...summary, draft: proposal?.draft || null, visualBrief: proposal?.visualBrief || null, artStyle: proposal?.artStyle || null,
        visualPolicyVersion: proposal?.visualPolicyVersion || null, visualStatus, draftSaved: false };
    if (!env.FANCY_EDITORIAL_GITHUB_TOKEN) throw Error('FANCY_EDITORIAL_GITHUB_TOKEN required to save review draft');
    const { createFancyDraftReviewStore } = require('../src/services/FancyDraftReviewStoreV1');
    if (!reviewStore) reviewStore = createFancyDraftReviewStore({ token: env.FANCY_EDITORIAL_GITHUB_TOKEN, dryRun: false });
    const saved = await reviewStore.save(proposal);
    return { ...summary, draft: proposal.draft, visualBrief: proposal.visualBrief, artStyle: proposal.artStyle, visualPolicyVersion: proposal.visualPolicyVersion, visualStatus, visualEvidence: proposal.visualEvidence || null, aiDisclosure: proposal.aiDisclosure || null, draftSaved: saved.saved, reviewPath: saved.path, reviewAssets: saved.assets || {}, reviewBranch: saved.branch };
  } finally {
    if (pool) {
      if (typeof budgetId === 'string') await productionBudget.settlePackage(pool, budgetId).catch(() => {});
      await pool.end();
    }
  }
}
if (require.main === module) {
  runFancyHomeDiscovery().then(result => console.log(JSON.stringify(result)))
    .catch(error => {
      const message = String(error?.message || '');
      console.log(JSON.stringify({ status: 'FANCY_HOME_DISCOVERY_FAILED', published: false,
        reason: /^(HTTP_\d{3}|REDIRECT_BLOCKED|RESPONSE_TOO_LARGE|TIKTOK_MCP_DATABASE_URL required|FANCY_EDITORIAL_GITHUB_TOKEN required|ANTHROPIC_API_KEY required)/.test(message) ? message : 'NETWORK_OR_CONFIGURATION_ERROR' }));
      process.exitCode = 1;
    });
}
module.exports = { fetchText, readTikTok, runFancyHomeDiscovery };
