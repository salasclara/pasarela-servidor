'use strict';
// Fancy HOME uses the shared Pexels selector, with a brand-specific duplicate table.
// The local enhancement is applied to the photograph only; no Pasarela branding is rendered.
const { createHash } = require('node:crypto');
const { createCanvas } = require('@napi-rs/canvas');
const { getPhoto } = require('./PasarelaEditorialPhotoV2');
const { enhanceEditorialCanvas } = require('./PasarelaFashionEnhancementV1');
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
async function prepareFancyHomeVisual({ query, slug, pool, apiKey = process.env.PEXELS_API_KEY,
  fetcher = globalThis.fetch } = {}) {
  if (!SLUG.test(String(slug || ''))) throw Error('INVALID_FANCY_HOME_SLUG');
  const search = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  if (!search) throw Error('FANCY_HOME_IMAGE_QUERY_REQUIRED');
  const photo = await getPhoto(search, { pool, apiKey, fetcher, brand: 'fancy_home' });
  if (!photo) return { status: 'NO_RELEVANT_PEXELS_IMAGE', visual: null };
  const width = 1200, height = 630;
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  const scale = Math.max(width / photo.image.width, height / photo.image.height);
  ctx.drawImage(photo.image, (width - photo.image.width * scale) / 2,
    (height - photo.image.height * scale) / 2,
    photo.image.width * scale, photo.image.height * scale);
  enhanceEditorialCanvas(ctx, width, height);
  const bytes = canvas.toBuffer('image/jpeg', 82);
  if (!Buffer.isBuffer(bytes) || bytes.length < 2000 || bytes.length > 3_000_000 ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
    throw Error('FANCY_HOME_IMAGE_RENDER_FAILED');
  const imageBase64 = bytes.toString('base64');
  return {
    status: 'PEXELS_IMAGE_READY_FOR_REVIEW',
    visual: {
      url: 'https://www.fancybyroxette.com/images/home/' + slug + '-web.jpg',
      sourceUrl: photo.source, alt: photo.alt, credit: photo.photographer,
      rightsReviewed: false, mimeType: 'image/jpeg', width, height,
      imageBase64, imageSha256: createHash('sha256').update(bytes).digest('hex'),
      selectionProvider: 'Pexels', pexelsPhotoId: photo.id
    }
  };
}
module.exports = { prepareFancyHomeVisual };
