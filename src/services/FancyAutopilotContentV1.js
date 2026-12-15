'use strict';
// Fancy Autopilot V1 — proposal production. Reuses the existing editorial generator,
// the Fancy HOME art direction, image model and strict visual review.
// Produces review-only proposals: nothing here publishes to the web or Meta.
const { TOPICS, createAnthropicEditorialAdapter, generateHomeDraft } = require('./FancyEditorialDraftGeneratorV1');
const { buildFancyHomeImagePrompt, selectHomeArtDirection, evaluateHomeVisual } = require('./FancyHomeArtDirectionV1');
const { reviewImage, MODEL: IMAGE_MODEL } = require('./FancyHomeAIVisualV1');
const { decodeEditorialJPEG } = require('./FancyHomeJPEGDecodeV1');
const { createCanvas } = require('@napi-rs/canvas');
const crypto = require('node:crypto');

const CLAUDE_MODEL = 'claude-sonnet-4-6';
const UNSAFE = /https?:\/\/|www\.|(?:\$|USD\s*)\d|\d+\s*%|garantiza|cura|el mejor|los mejores|testimonio|clientas? dicen/i;
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function parseJson(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = s.indexOf('{'), end = s.lastIndexOf('}');
  if (start < 0 || end < start) throw Error('Model returned no JSON');
  return JSON.parse(s.slice(start, end + 1));
}
function cleanLine(v, min, max, field) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  if (s.length < min || s.length > max) throw Error('Social pack field out of range: ' + field);
  if (UNSAFE.test(s)) throw Error('Social pack contains links, prices or unverifiable claims: ' + field);
  return s;
}
// Hook / context / question, per brand rule.
function validateCaption(c, field) {
  return { hook: cleanLine(c && c.hook, 15, 140, field + '.hook'), context: cleanLine(c && c.context, 30, 320, field + '.context'), question: cleanLine(c && c.question, 10, 120, field + '.question') };
}
function validateSocialPack(raw) {
  const pack = {
    visualBrief: String(raw.visualBrief || '').replace(/\s+/g, ' ').trim(),
    alt: cleanLine(raw.alt, 20, 160, 'alt'),
    hr30Title: cleanLine(raw.hr30Title, 15, 90, 'hr30Title'),
    caption: validateCaption(raw.caption, 'caption'),
    tips: (Array.isArray(raw.tips) ? raw.tips : []).slice(0, 2).map((t, i) => validateCaption(t, 'tips' + i)),
    amazon: (Array.isArray(raw.amazon) ? raw.amazon : []).slice(0, 3).map((a, i) => ({
      label: cleanLine(a && a.label, 4, 60, 'amazon' + i + '.label'),
      query: String(a && a.query || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
    }))
  };
  // The image prompt itself forbids logos, text and labels; here only reject named retail products.
  if (pack.visualBrief.length < 60 || pack.visualBrief.length > 600 || /amazon|ikea|target|walmart|container store/i.test(pack.visualBrief)) throw Error('Invalid visual brief');
  if (pack.tips.length !== 2) throw Error('Two tips required');
  if (pack.amazon.length !== 3 || pack.amazon.some(a => a.query.length < 4 || a.query.length > 60)) throw Error('Three generic Amazon searches required');
  return pack;
}
async function claudeJson({ apiKey, prompt, fetchImpl, maxTokens = 1800 }) {
  const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens, temperature: 0.5, messages: [{ role: 'user', content: prompt }] })
  });
  if (!r.ok) throw Error('Claude request failed: HTTP ' + r.status);
  const d = await r.json();
  return parseJson((d.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n'));
}
function socialPrompt(draft) {
  return [
    'Eres la editora de redes de Fancy By Roxette (revista HOME, lujo accesible, público latino en EE. UU.).',
    'A partir del artículo aprobado abajo, devuelve SOLO JSON con estos campos:',
    'visualBrief: descripción EN INGLÉS (80-400 caracteres) de UNA foto editorial realista del tema: espacio doméstico real, objetos genéricos sin marcas, luz natural. Sin texto, logos ni etiquetas legibles. Sin antes/después.',
    'alt: texto alternativo en español de esa foto (20-160).',
    'hr30Title: titular corto en español que conecte el artículo con el plan Home Reset 30™ (15-90).',
    'caption: {hook, context, question} para Facebook/Instagram. hook = gancho de una línea (máx. 120 caracteres); context = una o dos frases útiles sacadas del artículo (máx. 240 caracteres); question = pregunta para comentar (máx. 100 caracteres).',
    'tips: exactamente 2 objetos {hook, context, question}, cada uno un consejo distinto y rápido del artículo.',
    'amazon: exactamente 3 objetos {label, query}: label = categoría genérica de producto en español (sin marcas); query = búsqueda de Amazon en inglés para esa categoría.',
    'Reglas: español natural, sin enlaces, sin precios, sin porcentajes, sin marcas, sin promesas ("garantiza", "el mejor"), sin testimonios ni experiencias inventadas. Máximo un emoji por caption.',
    'ARTÍCULO:', JSON.stringify({ title: draft.title, summary: draft.summary, intro: draft.intro, sections: draft.sections })
  ].join('\n');
}
function crop(canvas, w, h, focusY = 0.5) {
  const W = canvas.width, H = canvas.height, r = w / h;
  let cw = W, ch = Math.round(W / r);
  if (ch > H) { ch = H; cw = Math.round(H * r); }
  const sy = Math.max(0, Math.min(H - ch, Math.round(H * focusY - ch / 2))), sx = Math.round((W - cw) / 2);
  const c = createCanvas(w, h); c.getContext('2d').drawImage(canvas, sx, sy, cw, ch, 0, 0, w, h);
  return c.toBuffer('image/jpeg', 88);
}
async function generateImage({ draft, visualBrief, env, fetchImpl, attempts = 2 }) {
  const subject = { title: draft.title, visualBrief };
  const style = selectHomeArtDirection(subject);
  const prompt = buildFancyHomeImagePrompt({ ...subject, artStyle: style.id });
  if (!prompt.allowed) throw Error('Image prompt blocked: ' + prompt.reason);
  let last = null;
  for (let i = 0; i < attempts; i++) {
    const g = await fetchImpl('https://api.openai.com/v1/images/generations', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(240000),
      headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: IMAGE_MODEL, n: 1, size: '1024x1536', quality: 'high', output_format: 'jpeg', output_compression: 95, background: 'opaque', prompt: prompt.prompt })
    });
    const gj = await g.json();
    if (!g.ok || !gj.data || !gj.data[0] || !gj.data[0].b64_json) throw Error('Image generation failed: HTTP ' + g.status);
    const raw = Buffer.from(gj.data[0].b64_json, 'base64');
    const canvas = await decodeEditorialJPEG(raw);
    const rv = await (await reviewImage({ draft: { ...draft, visualBrief }, style, bytes: canvas.toBuffer('image/png'), apiKey: env.ANTHROPIC_API_KEY, fetcher: fetchImpl })).json();
    const tool = (rv.content || []).find(c => c.type === 'tool_use');
    if (!tool) throw Error('Visual review unavailable');
    const evaluation = evaluateHomeVisual(tool.input);
    last = { canvas, evaluation, style: style.id };
    if (evaluation.approved) break;
  }
  if (!last.evaluation.approved) throw Error('Visual review rejected image (score ' + last.evaluation.score + ')');
  const images = { web: crop(last.canvas, 1200, 1500, 0.5), facebook: crop(last.canvas, 1200, 630, 0.55), instagram: crop(last.canvas, 1080, 1350, 0.5) };
  return { images, review: { score: last.evaluation.score, style: last.style, model: IMAGE_MODEL }, shas: { web: sha(images.web), facebook: sha(images.facebook), instagram: sha(images.instagram) } };
}
// One complete proposal: article + image + caption + 2 tips + Amazon searches.
async function produceArticleProposal({ topic, existingSlugs, env = process.env, fetchImpl = globalThis.fetch }) {
  if (!env.ANTHROPIC_API_KEY || !env.OPENAI_API_KEY) throw Error('ANTHROPIC_API_KEY and OPENAI_API_KEY required');
  const proposal = await generateHomeDraft({ topic, adapter: createAnthropicEditorialAdapter({ apiKey: env.ANTHROPIC_API_KEY, fetchImpl }), existingSlugs });
  const draft = proposal.draft;
  let social;
  for (let i = 0; i < 2 && !social; i++) {
    try { social = validateSocialPack(await claudeJson({ apiKey: env.ANTHROPIC_API_KEY, prompt: socialPrompt(draft), fetchImpl })); }
    catch (e) { if (i === 1) throw e; }
  }
  const image = await generateImage({ draft, visualBrief: social.visualBrief, env, fetchImpl });
  return {
    article: { slug: draft.slug, payload: { draft, social: { ...social, tips: undefined }, imageReview: image.review, shas: image.shas }, images: image.images },
    tips: social.tips.map((t, i) => ({ slug: draft.slug + '--tip-' + (i + 1), parentSlug: draft.slug, payload: { caption: t } }))
  };
}
function nextTopics(existing, limit) {
  const seen = new Set(existing);
  return TOPICS.filter(t => !seen.has(t.slug)).slice(0, limit);
}
// Owner-reviewed rotation for the 9 pm Home Reset 30 slot (no figures, no testimonials).
const PROMO_SEEDS = Object.freeze([
  { slug: 'hr30-sistema', caption: { hook: '¿Limpias el sábado y el lunes ya volvió el caos? No es falta de disciplina: te falta un sistema. 🏡', context: 'Home Reset 30™ es un plan de 30 días con tareas de 15 minutos: cocina, sala y entrada, dormitorio y baño. Sin compras y sin perfeccionismo.', question: '¿Qué rincón de tu casa empezarías a ordenar primero?' } },
  { slug: 'hr30-15-minutos', caption: { hook: 'No necesitas un fin de semana libre para ordenar tu casa. Necesitas 15 minutos al día. ⏱️', context: 'Home Reset 30™ te dice exactamente qué hacer cada día, con rutinas de mañana y noche y checklists que puedes imprimir.', question: '¿A qué hora del día te resulta más fácil encontrar 15 minutos?' } },
  { slug: 'hr30-sin-compras', caption: { hook: 'Antes de comprar otro organizador, prueba esto.', context: 'Home Reset 30™ empieza por lo que ya tienes: vaciar, decidir y dar un lugar a cada cosa, un espacio por día.', question: '¿Cuántos organizadores tienes guardados sin usar?' } },
  { slug: 'hr30-app', caption: { hook: 'Tu plan de orden, en el bolsillo. 📱', context: 'Home Reset 30™ incluye una app que se instala en tu celular para marcar tus tareas del día y ver tu progreso.', question: '¿Prefieres checklists en papel o en el celular?' } },
  { slug: 'hr30-noche', caption: { hook: 'Cinco minutos por la noche cambian cómo empieza tu mañana. 🌙', context: 'El reset nocturno de Home Reset 30™ deja la cocina y la entrada listas para el día siguiente, sin maratones de limpieza.', question: '¿Qué es lo primero que ves desordenado al despertar?' } }
]);
module.exports = { produceArticleProposal, nextTopics, validateSocialPack, PROMO_SEEDS, parseJson, crop };
