'use strict';
// Pure editorial ranking. No network, credentials, publishing or scheduler.
const SLOT_TYPES = Object.freeze({9:'news',15:'text',21:'photo'});
const TOPICS = [
  ['moda','estilo','fashion','outfit','vestido','pasarela','fashion week','tendencia'],
  ['belleza','maquillaje','cabello','elegancia','armario','vestuario'],
  ['miss universo','alfombra roja','supermodelo','nostalgia','modelo']
];
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
function safeUrl(value) {
  try { const u = new URL(value); return ['http:','https:'].includes(u.protocol) && !u.username && !u.password ? u.href : null; }
  catch { return null; }
}
function rankCandidates(items, {now = Date.now(), maxAgeHours = 72, seen = []} = {}) {
  const used = new Set(seen.map(normalize));
  const ranked = [];
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue;
    const title = String(item.titulo || item.title || '').trim();
    const key = normalize(title);
    const source = String(item.fuente || item.source || '').trim();
    const url = safeUrl(item.link || item.url);
    const published = Date.parse(item.fecha || item.publishedAt || '');
    const ageHours = (now - published) / 3600000;
    if (!title || !source || !url || used.has(key) || !Number.isFinite(ageHours) || ageHours < 0 || ageHours > maxAgeHours) continue;
    const body = normalize(title + ' ' + (item.descripcion || item.description || ''));
    const matches = TOPICS.map(group => group.filter(term => body.includes(term)).length);
    const relevance = Math.min(60, matches[0]*15 + matches[1]*10 + matches[2]*8);
    if (!relevance) continue;
    const freshness = Math.round(40 * (1 - ageHours/maxAgeHours));
    // Editorial proxy only: RSS frequency and recency do not establish virality.
    ranked.push({title, source, url, publishedAt:new Date(published).toISOString(),
      score:relevance+freshness, scoreType:'editorial_proxy', viralMetrics:null,
      searchDemand:null, imageUrl:null, imageRights:'unverified',
      status:'draft_only'});
    used.add(key);
  }
  return ranked.sort((a,b)=>b.score-a.score || a.title.localeCompare(b.title,'es'));
}
function previewPlan(items, options = {}) {
  const ranked = rankCandidates(items, options);
  const news = ranked[0] || null;
  return {mode:'DRY_RUN', published:false, slots:[
    {hour:9,type:SLOT_TYPES[9],candidate:news, action:news?'draft_with_attribution':'skip_no_verified_source'},
    {hour:15,type:SLOT_TYPES[15],candidate:null,action:'draft_original_style_text'},
    {hour:21,type:SLOT_TYPES[21],candidate:null,action:'draft_original_or_licensed_visual'}
  ], storyAdaptations:'draft_only', ranked};
}
module.exports = {rankCandidates,previewPlan,SLOT_TYPES};
