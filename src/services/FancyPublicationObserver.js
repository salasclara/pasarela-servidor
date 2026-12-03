'use strict';

const { createObservation } = require('./FancyAnalyticsObservation');
const { saveFancyObservation } = require('./FancyAnalyticsPersistence');

function createFancyPublicationObserver(pool) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('Existing PASARELA_PG pool is required');

  async function observeFacebookPublication(input) {
    let productionCostMicros = null;
    if (input.externalPostId) {
      try {
        const budget = require('./FancyHomeProductionBudgetV1');
        productionCostMicros = input.productionBudgetId
          ? await budget.linkFacebookPost(pool, input.productionBudgetId, input.externalPostId)
          : input.articleSlug
            ? await budget.linkFacebookPostByDraftSlug(pool, input.articleSlug, input.externalPostId)
            : null;
      } catch (_error) {
        // A missing cost link must never block recording a successful publication.
      }
    }
    const observation = createObservation({
      tipoEditorial: input.tipoEditorial,
      categoria: input.category,
      intencion: input.intention,
      strategy: input.visualStrategy,
      headline: input.headline,
      subtitulo: input.microtext,
      canal: 'facebook',
      horario: input.scheduledSlot || null,
      estado: 'published',
      externalPostId: input.externalPostId || null,
      asin: input.asin || null,
      productTitle: input.productTitle || null,
      price: input.price || null,
      affiliateUrlPresent: Boolean(input.affiliateUrlPresent),
      productionBudgetId: input.productionBudgetId || null,
      productionCostMicros,
    });
    return saveFancyObservation(pool, observation);
  }

  return Object.freeze({ observeFacebookPublication });
}

module.exports = { createFancyPublicationObserver };
