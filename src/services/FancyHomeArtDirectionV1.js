'use strict';
// Fancy HOME visual policy. Brand configuration for the shared editorial image pipeline.
const STYLES = Object.freeze({
  INTERIOR_DESIGN_EDITORIAL: Object.freeze({
    label: 'Interior Design Editorial',
    description: 'Editorial interior photography with realistic scale, natural materials, lived-in detail and balanced light.',
    cues: /interior|design|decor|room|living|bedroom|bath|home|espacio|interiorismo|decoracion|decoración/i
  }),
  HOME_ORGANIZATION: Object.freeze({
    label: 'Home Organization',
    description: 'Practical, believable home organization with functional zones, realistic containers and clear visual order.',
    cues: /organ|drawer|cabinet|pantry|closet|storage|kitchen|cajon|cajón|despensa|armario|alacena|almacenamiento/i
  }),
  PRODUCT_STYLING: Object.freeze({
    label: 'Product Styling',
    description: 'Editorial still life of generic, unbranded home objects; never imply a generated object is a real retail product.',
    cues: /product|affiliate|amazon|buy|purchase|product|producto|comprar|afiliad/i
  }),
  LIFESTYLE_HOME: Object.freeze({
    label: 'Lifestyle Home',
    description: 'Warm, attainable everyday home lifestyle photography with natural materials and authentic details.',
    cues: /lifestyle|routine|cozy|comfort|family|daily|hogar|rutina|acogedor|bienestar/i
  }),
  LUXURY_DETAIL: Object.freeze({
    label: 'Luxury Detail',
    description: 'Restrained close-up of material, finish or craftsmanship; preserve truthful texture, scale and color.',
    cues: /luxury|detail|texture|marble|wood|brass|linen|lujo|detalle|textura|madera|marmol|mármol/i
  }),
  BEFORE_AFTER: Object.freeze({
    label: 'Before & After',
    description: 'Only use when based on real, supplied before-and-after photographs of the same space; never synthesize a deceptive transformation.',
    cues: /before.?after|transformation|makeover|antes|despues|después|transformacion|transformación/i
  })
});
const STYLE_IDS = Object.freeze(Object.keys(STYLES));
const MIN_SCORE = 85;
const REVIEW_MAX = Object.freeze({ relevance: 25, editorialQuality: 20, composition: 15, materialFidelity: 15, lighting: 10, realism: 15 });
function selectHomeArtDirection({ title = '', visualBrief = '' } = {}) {
  const text = String(title) + ' ' + String(visualBrief);
  const id = STYLE_IDS.find(key => STYLES[key].cues.test(text)) || 'INTERIOR_DESIGN_EDITORIAL';
  return { id, ...STYLES[id] };
}
function productImagePolicy({ hasSpecificRetailProduct = false, authorizedProductImage = false } = {}) {
  if (hasSpecificRetailProduct && !authorizedProductImage) {
    return { allowed: false, reason: 'SPECIFIC_RETAIL_PRODUCT_REQUIRES_AUTHORIZED_IMAGE' };
  }
  return { allowed: true, mode: hasSpecificRetailProduct ? 'AUTHORIZED_PRODUCT_IMAGE' : 'ILLUSTRATIVE_EDITORIAL' };
}
function buildFancyHomeImagePrompt({ title = '', visualBrief = '', artStyle } = {}) {
  const direction = STYLES[artStyle] ? { id: artStyle, ...STYLES[artStyle] } : selectHomeArtDirection({ title, visualBrief });
  if (direction.id === 'BEFORE_AFTER') {
    return { allowed: false, reason: 'BEFORE_AFTER_REQUIRES_REAL_MATCHED_PHOTOGRAPHS', artStyle: direction.id };
  }
  const subject = String(visualBrief || title).split(String.fromCharCode(13)).join(' ').split(String.fromCharCode(10)).join(' ').replace(/ +/g, ' ').slice(0, 500);
  return {
    allowed: true, artStyle: direction.id, sourceSize: '1024x1536', minimumScore: MIN_SCORE,
    evaluationModel: 'claude-sonnet-4-6',
    prompt: [
      'Create an original, photorealistic editorial photograph for Fancy By Roxette HOME.',
      direction.description,
      'Subject: ' + subject,
      'Use unbranded illustrative objects only. Do not depict logos, legible labels, recognizable proprietary products, prices, text, watermarks or fabricated Amazon products.',
      'If the article recommends a specific retail product, use its separately authorized real product image instead of generating that product.',
      'Preserve physically plausible architecture, object scale, materials, surface texture and natural color. Do not fabricate a before-and-after transformation.',
      'Refined magazine art direction, high quality natural light, believable lived-in details, portrait composition, full intended scene in frame.'
    ].join(' '),
    reviewCriteria: REVIEW_MAX
  };
}
function evaluateHomeVisual(raw) {
  if (!raw || raw.matchesTheme !== true || raw.noMisleadingProduct !== true || raw.noCriticalDefects !== true) return null;
  let score = 0;
  for (const [key, max] of Object.entries(REVIEW_MAX)) {
    if (!Number.isInteger(raw[key]) || raw[key] < 0 || raw[key] > max) return null;
    score += raw[key];
  }
  if (score < MIN_SCORE) return null;
  return { approved: true, score, minimumScore: MIN_SCORE, criteria: Object.fromEntries(Object.keys(REVIEW_MAX).map(k => [k, raw[k]])), model: 'claude-sonnet-4-6' };
}
module.exports = { STYLES, STYLE_IDS, MIN_SCORE, REVIEW_MAX, selectHomeArtDirection, productImagePolicy, buildFancyHomeImagePrompt, evaluateHomeVisual };
