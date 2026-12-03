'use strict';
// Converts source-backed HOME discovery into a review-only Fancy article proposal.
// This module never writes to the public website or publishes to social platforms.
const { normalizeDraft } = require('./FancyWebPublisherV1');
const { isHomeTopic } = require('./FancyHomeViralProfileV1');
const { selectHomeArtDirection } = require('./FancyHomeArtDirectionV1');
const MODEL = 'claude-sonnet-4-6';
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
function validHttps(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}
function qualifyHomeCandidate(candidate, { now = Date.now() } = {}) {
  if (!candidate || !['RESEARCH_CANDIDATE', 'CORROBORATED_EDITORIAL_TOPIC'].includes(candidate.status) ||
      typeof candidate.theme !== 'string' || !isHomeTopic(candidate.theme)) return null;
  const articles = (candidate.articles || []).filter(a => {
    const age = now - Date.parse(a.publishedAt);
    return a && typeof a.title === 'string' && typeof a.source === 'string' &&
      validHttps(a.url) && Number.isFinite(age) && age >= 0 && age <= 48 * 3600000;
  });
  const bySource = new Map();
  for (const article of articles) {
    const key = article.source.trim().toLowerCase();
    if (key && !bySource.has(key)) bySource.set(key, article);
  }
  if (bySource.size < 2) return null;
  return {
    theme: clean(candidate.theme).slice(0, 180),
    searchTrafficLowerBound: Number.isFinite(candidate.searchTrafficLowerBound) ? candidate.searchTrafficLowerBound : null,
    signals: Array.isArray(candidate.signals) ? candidate.signals : [],
    articles: [...bySource.values()].slice(0, 5)
  };
}
function parseJson(text) {
  let value = String(text || '').trim();
  const fence = String.fromCharCode(96).repeat(3);
  if (value.startsWith(fence)) {
    value = value.slice(3).replace(/^json\s*/i, '').trim();
    if (value.endsWith(fence)) value = value.slice(0, -3).trim();
  }
  const parsed = JSON.parse(value);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw Error('Invalid editorial JSON');
  return parsed;
}
function validateHomeArticle(raw) {
  const draft = normalizeDraft(raw);
  if (draft.category !== 'HOME' || draft.sections.length < 3 || draft.sections.length > 7)
    throw Error('Fancy HOME articles require 3–7 sections');
  if (draft.title.length < 20 || draft.summary.length < 40 || draft.intro.length < 75)
    throw Error('Fancy HOME article is too short');
  for (const section of draft.sections) if (section.body.length < 90)
    throw Error('Fancy HOME section is too short');
  const prose = [draft.title, draft.summary, draft.intro, ...draft.sections.flatMap(s => [s.heading, s.body])].join('\n');
  if (/https?:\/\/|www\.|<[^>]+>|(?:\$|USD\s*)\d|(?:Amazon|afiliad[oa]|descuento exclusivo)/i.test(prose))
    throw Error('Links, prices and affiliate claims require separate review');
  return draft;
}
function createFancyHomeAnthropicAdapter({ apiKey, fetchImpl = globalThis.fetch, model = MODEL, pool, budgetId } = {}) {
  if (typeof fetchImpl !== 'function') throw TypeError('Fetch required');
  return {
    async generate(candidate) {
      if (!apiKey) throw Error('ANTHROPIC_API_KEY required for article generation');
      if (!pool || !budgetId) throw Error('Fancy HOME production budget reservation required');
      const budget = require('./FancyHomeProductionBudgetV1');
      if (!await budget.beginPaid(pool, budgetId)) throw Error('Fancy HOME budget is blocked');
      const sources = candidate.articles.map((a, i) => ({
        id: i + 1, title: a.title.slice(0, 220), publication: a.source.slice(0, 100), url: a.url
      }));
      const prompt = [
        'Escribe un artículo ORIGINAL para Fancy By Roxette, categoría HOME, en español natural y práctico.',
        'El tema fue observado en búsqueda y corroborado por dos o más publicaciones recientes. Esto NO demuestra viralidad social.',
        'Usa la evidencia solo para elegir un tema oportuno. No copies frases ni afirmes hechos que no puedas sostener.',
        'No inventes pruebas de productos, precios, descuentos, enlaces de afiliado, cifras, estadísticas, marcas, ni consejos inseguros.',
        'Redacta una guía útil y evergreen que pueda leerse por sí sola. No menciones tendencias ni el proceso de investigación.',
        'Devuelve SOLAMENTE JSON válido con category="HOME", slug (minúsculas y guiones), title, summary, intro, visualBrief (dirección fotográfica editorial en inglés, específica para HOME; sin texto, logos ni marcas) y artStyle (uno de INTERIOR_DESIGN_EDITORIAL, HOME_ORGANIZATION, PRODUCT_STYLING, LIFESTYLE_HOME, LUXURY_DETAIL, BEFORE_AFTER) y sections (3 a 5 objetos heading/body).',
        'Título 20–150 caracteres, resumen 40–240, introducción 75–1500; cada sección debe aportar una recomendación concreta.',
        'Tema: ' + candidate.theme,
        'Fuentes para revisión editorial (no incluir URLs en el texto): ' + JSON.stringify(sources)
      ].join('\n');
      const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 3000, temperature: 0.4, messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(45000)
      });
      if (!response.ok) throw Error('Editorial model request failed: HTTP ' + response.status);
      const data = await response.json();
      if (!await budget.finishPaid(pool, budgetId, 'claude-sonnet-4-6', data.usage)) throw Error('Editorial usage unknown or over reservation');
      const text = data?.content?.filter(x => x.type === 'text').map(x => x.text).join('\n');
      if (!text) throw Error('Editorial model returned no text');
      return parseJson(text);
    }
  };
}
async function generateFancyHomeDraft({ candidate, adapter, now = new Date() } = {}) {
  const qualified = qualifyHomeCandidate(candidate, { now: now.getTime() });
  if (!qualified) return { status: 'NO_QUALIFIED_HOME_TOPIC', proposal: null };
  if (!adapter || typeof adapter.generate !== 'function') throw Error('Editorial adapter required');
  const raw = await adapter.generate(qualified);
  const visualBrief = clean(raw?.visualBrief).slice(0, 500);
  const artDirection = selectHomeArtDirection({ title: raw?.title, visualBrief });
  if (!visualBrief || /https?:|www\.|@|#/.test(visualBrief)) throw Error('Editorial visual brief is invalid');
  const draft = validateHomeArticle(raw);
  return {
    status: 'DRAFT_READY',
    proposal: {
      status: 'draft', generatedBy: 'AI', requiresEditorialReview: true,
      distributionApproved: false, revision: null, draft, visualBrief,
      artStyle: artDirection.id, visualPolicyVersion: 'FANCY_HOME_ART_DIRECTION_V1',
      discovery: {
        brand: 'fancy_home', topic: qualified.theme, observedAt: now.toISOString(),
        signalType: 'SEARCH_AND_SOURCE_CORROBORATION',
        searchTrafficLowerBound: qualified.searchTrafficLowerBound,
        socialViralityConfirmed: false, signals: qualified.signals,
        researchSources: qualified.articles.map(a => ({
          title: a.title.slice(0, 220), source: a.source.slice(0, 100), url: a.url, publishedAt: a.publishedAt
        }))
      },
      productsVerified: false, imagesRightsReviewed: false, affiliateDisclosureReviewed: false
    }
  };
}
module.exports = { qualifyHomeCandidate, parseJson, validateHomeArticle, createFancyHomeAnthropicAdapter, generateFancyHomeDraft };
