'use strict';
// Publishes one human-approved Fancy HOME review draft to Vercel through GitHub.
// Dry-run by default. Social approval is separate; this script never sends to Meta.
const { approveDraft, buildArticleUrl, publishApprovedArticle } = require('../src/services/FancyWebPublisherV1');
const { createGitHubWebAdapter, normalizeVisual } = require('../src/services/FancyGitHubWebAdapterV1');
const { createFancyFeedUpdater } = require('../src/services/FancyWebFeedPublisherV1');
const { validateHomeArticle } = require('../src/services/FancyHomeViralEditorialV1');
const REVIEW_REPO = 'salasclara/fancy-by-roxette-web';
const REVIEW_BRANCH = 'fancy-editorial-drafts';
const SOCIAL_CONFIRM = slug => 'APROBAR-REDES-FANCY:' + slug;
const WEB_CONFIRM = slug => 'PUBLICAR-FANCY-HOME:' + slug;
function parseReviewPath(value) {
  const path = String(value || '');
  const match = path.match(/^editorial-drafts\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/);
  if (!match) throw Error('FANCY_HOME_REVIEW_FILE must be editorial-drafts/<slug>.json');
  return { path, slug: match[1] };
}
async function readReviewDraft({ path, token, fetchImpl = globalThis.fetch } = {}) {
  if (!token) throw Error('FANCY_EDITORIAL_GITHUB_TOKEN required');
  const file = parseReviewPath(path);
  const url = 'https://api.github.com/repos/' + REVIEW_REPO + '/contents/' + file.path +
    '?ref=' + encodeURIComponent(REVIEW_BRANCH);
  const response = await fetchImpl(url, {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'FancyHomeReviewPublisher' },
    redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('Fancy review draft read failed: HTTP ' + response.status);
  const fileData = await response.json();
  const proposal = JSON.parse(Buffer.from(String(fileData.content || '').replace(/\s/g, ''), 'base64').toString('utf8'));
  if (proposal.status !== 'draft' || proposal.requiresEditorialReview !== true ||
      proposal.distributionApproved !== false || proposal.draft?.category !== 'HOME' ||
      proposal.discovery?.brand !== 'fancy_home' || proposal.draft.slug !== file.slug)
    throw Error('Review file is not an eligible Fancy HOME proposal');
  if (proposal.visual?.imagePath) {
    const expectedImagePath = 'editorial-drafts/assets/' + file.slug + '-web.jpg';
    if (proposal.visual.imagePath !== expectedImagePath) throw Error('Review image path mismatch');
    const imageUrl = 'https://api.github.com/repos/' + REVIEW_REPO + '/contents/' + expectedImagePath +
      '?ref=' + encodeURIComponent(REVIEW_BRANCH);
    const imageResponse = await fetchImpl(imageUrl, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'FancyHomeReviewPublisher' },
      redirect: 'error', signal: AbortSignal.timeout(15000)
    });
    if (!imageResponse.ok) throw Error('Fancy review image read failed: HTTP ' + imageResponse.status);
    const imageFile = await imageResponse.json();
    if (typeof imageFile.content !== 'string' || imageFile.encoding !== 'base64')
      throw Error('Fancy review image is not available as base64');
    proposal.visual.imageBase64 = imageFile.content.replace(/\s/g, '');
  }
  return { proposal, slug: file.slug };
}
function approveReviewedProposal(proposal) {
  const review = proposal.review;
  if (!review || review.approved !== true || typeof review.reviewed_by !== 'string' ||
      !review.reviewed_by.trim() || typeof review.approved_at !== 'string' ||
      !Number.isFinite(Date.parse(review.approved_at)) ||
      review.productsVerified !== true || review.imagesRightsReviewed !== true ||
      review.affiliateDisclosureReviewed !== true)
    throw Error('Human review metadata and all required checks must be complete');
  const draft = validateHomeArticle(proposal.draft);
  const article = approveDraft(draft, review);
  let visualInput = proposal.visual;
  if (visualInput?.imagePath) {
    const expectedPath = 'editorial-drafts/assets/' + draft.slug + '-web.jpg';
    if (visualInput.imagePath !== expectedPath || typeof visualInput.imageBase64 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(visualInput.imageSha256 || ''))
      throw Error('Generated review image is incomplete or does not match this article');
    const publicUrl = 'https://www.fancybyroxette.com/images/home/' + draft.slug + '-web.jpg';
    visualInput = {
      ...visualInput,
      url: publicUrl,
      sourceUrl: publicUrl,
      credit: 'Imagen editorial generada con IA para Fancy By Roxette',
      mimeType: 'image/jpeg',
      rightsReviewed: review.imagesRightsReviewed === true
    };
  }
  const visual = normalizeVisual(visualInput);
  article.visual = { ...visual, rightsReviewed: review.imagesRightsReviewed === true, mimeType: visualInput.mimeType,
    imageBase64: visualInput.imageBase64, imageSha256: visualInput.imageSha256 };
  if (!article.visual) throw Error('A licensed, reviewed hero image is required before web publication');
  article.discovery = proposal.discovery;
  return { article, review };
}
async function verifyVisual(url, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url, {
    method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  const type = String(response.headers.get('content-type') || '').toLowerCase();
  if (!response.ok || !/^image\/(jpeg|png|webp)(?:;|$)/.test(type))
    throw Error('Reviewed hero image is unavailable or has an unsupported type');
  return true;
}
async function publishReviewedHome({
  env = process.env, fetchImpl = globalThis.fetch, dryRun = env.FANCY_HOME_WEB_LIVE !== 'yes'
} = {}) {
  const { proposal, slug } = await readReviewDraft({
    path: env.FANCY_HOME_REVIEW_FILE, token: env.FANCY_EDITORIAL_GITHUB_TOKEN, fetchImpl
  });
  const { article, review } = approveReviewedProposal(proposal);
  const socialApproved = review.socialApproved === true &&
    env.FANCY_HOME_SOCIAL_APPROVE === 'yes' &&
    env.FANCY_HOME_SOCIAL_CONFIRM === SOCIAL_CONFIRM(slug);
  if (review.socialApproved === true && env.FANCY_HOME_SOCIAL_APPROVE === 'yes' && !socialApproved)
    throw Error('Exact separate social approval confirmation required');
  if (!dryRun && env.FANCY_HOME_WEB_CONFIRM !== WEB_CONFIRM(slug))
    throw Error('Exact web publication confirmation required for this slug');
  const url = buildArticleUrl(article);
  const adapter = createGitHubWebAdapter({
    token: env.FANCY_WEB_GITHUB_TOKEN, dryRun, fetchImpl
  });
  const visualUpload = await adapter.publishVisual(article.visual, slug);
  if (dryRun) {
    const result = await adapter.publish(article, url);
    return { mode: 'DRY_RUN', published: false, slug, url, path: result.path,
      imagePath: visualUpload.path, imageSha256: visualUpload.sha256, socialApproved: false };
  }
  if (!env.FANCY_WEB_GITHUB_TOKEN) throw Error('FANCY_WEB_GITHUB_TOKEN required for live web publication');
  if (!(await adapter.waitUntilVisualPublished(article.visual)))
    throw Error('Reviewed image has not been confirmed on the public Fancy site; article publication stopped');
  await verifyVisual(article.visual.url, fetchImpl);
  const published = await publishApprovedArticle(article, adapter);
  published.distributionApproved = socialApproved;
  published.revision = socialApproved ? (Number.isSafeInteger(review.revision) && review.revision > 0 ? review.revision : 1) : null;
  const listed = await createFancyFeedUpdater({
    token: env.FANCY_WEB_GITHUB_TOKEN, dryRun: false, fetchImpl
  }).addPublished(published, { verified: true });
  return { mode: 'LIVE_WEB', published: true, slug, url,
    feedListed: listed.added || listed.alreadyListed,
    socialApproved, socialSent: false };
}
if (require.main === module) {
  publishReviewedHome().then(result => console.log(JSON.stringify(result)))
    .catch(error => {
      const message = String(error?.message || '');
      const safe = /^(FANCY_|Human review|Review file|An approved|A licensed|Reviewed hero|Exact |Fancy review draft read failed|GitHub file write failed|GitHub destination access failed)/.test(message)
        ? message : 'Fancy HOME publication failed; inspect the workflow without exposing credentials';
      console.log(JSON.stringify({ status: 'FANCY_HOME_PUBLICATION_FAILED', published: false, reason: safe }));
      process.exitCode = 1;
    });
}
module.exports = { parseReviewPath, readReviewDraft, approveReviewedProposal, verifyVisual, publishReviewedHome, SOCIAL_CONFIRM, WEB_CONFIRM };
