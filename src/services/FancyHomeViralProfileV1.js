'use strict';
// Fancy HOME profile for the shared trend-first discovery engine.
const FANCY_HOME = Object.freeze({
  id: 'fancy_home',
  regions: ['US', 'MX'],
  angle: 'home organization OR kitchen organization OR pantry OR home cleaning OR home decor OR small spaces OR closet organization OR hogar OR cocina OR despensa OR limpieza del hogar OR organizacion del hogar OR decoracion',
  measured: Object.freeze({
    id: 'fancy_home',
    queries: ['home organization kitchen pantry cleaning', 'small space storage closet organization', 'home decor budget DIY laundry organization'],
    topicPattern: /\\b(home|home decor|home organization|kitchen|pantry|cleaning|storage|closet|small space|bedroom|laundry|organizing|organization|organization hacks|home reset)\\b/i,
    minViews: 100000
  }),
  niche: /\b(home|hogar|kitchen|cocina|pantry|despensa|cleaning|limpieza|organization|organizacion|organización|storage|almacenamiento|closet|clóset|decor|decoracion|decoración|interior|bedroom|dormitorio|laundry|lavanderia|lavandería|small space|espacio pequeño|home reset|hogar acogedor|diy)\b/i
});
const HOME_EXCLUDED = /\b(fashion|moda|runway|pasarela|makeup|maquillaje|beauty|belleza|miss universe|miss universo|celebrity|celebridad|gaming|videojuegos|recipes|recetas)\b/i;
function isHomeTopic(value) {
 const text = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
 return FANCY_HOME.niche.test(text) && !HOME_EXCLUDED.test(text);
}
module.exports = { FANCY_HOME, HOME_EXCLUDED, isHomeTopic };
