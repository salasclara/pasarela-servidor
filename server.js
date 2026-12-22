const http = require('http');
const https = require('https');
const { Pool } = require('pg');

// ============================================================
// GLOBAL ERROR HANDLERS — captura crashes silenciosos
// ============================================================
process.on('uncaughtException', (err) => {
  console.error('[CRASH] uncaughtException:', err.message);
  console.error(err.stack);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('[CRASH] unhandledRejection:', reason);
});


try {
  const { ThinkingEngine } = require('./src/services/ThinkingEngine');
  const t = new ThinkingEngine();
  const test = t.analyze('test idea pasarela');
  console.log('[ThinkingEngine] OK — hero:', test.hero.text);
} catch(e) {
  console.error('[ThinkingEngine] FALLO AL CARGAR:', e.message);
}

const API_KEY = process.env.ANTHROPIC_API_KEY;
const MaravillasV1 = require('./src/services/MaravillasV1');

const pool = new Pool({
  connectionString: process.env.PASARELA_PG,
  ssl: false,
});

// Fancy Analytics — usa el mismo pool PASARELA_PG.
// El GET del endpoint controlado solo verifica la tabla; no inserta observaciones.
const { createFancyAnalyticsTestHandler } = require('./src/services/FancyAnalyticsTestEndpoint');
const handleFancyAnalyticsTest = createFancyAnalyticsTestHandler(pool);
const { createFancyAnalyticsSummaryHandler } = require('./src/services/FancyAnalyticsSummaryEndpoint');
const handleFancyAnalyticsSummary = createFancyAnalyticsSummaryHandler(pool);
const { createFancyAnalyticsDashboardHandler } = require('./src/services/FancyAnalyticsDashboard');
const handleFancyAnalyticsDashboard = createFancyAnalyticsDashboardHandler();
const { createFancyAnalyticsHistoryHandler } = require('./src/services/FancyAnalyticsHistoryEndpoint');
const handleFancyAnalyticsHistory = createFancyAnalyticsHistoryHandler(pool);
const { createFancyPublicationObserver } = require('./src/services/FancyPublicationObserver');
const fancyPublicationObserver = createFancyPublicationObserver(pool);

// Migracion automatica — agrega columna imagen si no existe
pool.query("ALTER TABLE noticias ADD COLUMN IF NOT EXISTS imagen TEXT DEFAULT ''")
  .then(() => console.log('[DB] Columna imagen verificada OK'))
  .catch(e => console.error('[DB] Migracion imagen error:', e.message));
// Fuente RSS de cada artículo: permite no volver a publicar la misma noticia.
pool.query("ALTER TABLE noticias ADD COLUMN IF NOT EXISTS fuente TEXT DEFAULT ''").catch(e => console.error('[DB] fuente:', e.message));

// Catálogo Maestro de Fancy — almacenamiento independiente del scheduler.
// Conserva referencias y fechas de actualización; nunca descarga ni almacena
// binarios de imágenes de Amazon.
const fancyCatalogReady = pool.query(`
  CREATE TABLE IF NOT EXISTS fancy_product_catalog (
    id BIGSERIAL PRIMARY KEY,
    asin VARCHAR(10) NOT NULL UNIQUE,
    title TEXT NOT NULL,
    category VARCHAR(20) NOT NULL CHECK (category IN ('STYLE', 'BEAUTY', 'HOME', 'TECH')),
    detail_url TEXT NOT NULL,
    image_url TEXT,
    price_display VARCHAR(80),
    price_amount NUMERIC(12,2),
    currency VARCHAR(3),
    rating NUMERIC(3,2),
    review_count INTEGER,
    availability VARCHAR(80),
    commission_rate NUMERIC(6,3),
    commission_estimate NUMERIC(12,2),
    source_keyword TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'active'
      CHECK (status IN ('active', 'out_of_stock', 'discarded', 'pending')),
    price_fetched_at TIMESTAMPTZ,
    last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS idx_fancy_catalog_category_status
    ON fancy_product_catalog (category, status);
  CREATE INDEX IF NOT EXISTS idx_fancy_catalog_last_verified
    ON fancy_product_catalog (last_verified_at DESC);
`)
  .then(() => {
    console.log('[DB] Catálogo Maestro Fancy verificado OK');
    return true;
  })
  .catch(e => {
    console.error('[DB] Migración catálogo Fancy error:', e.message);
    return false;
  });

const FUENTES = [
  // Moda Internacional
  { nombre: 'Vogue México', url: 'https://www.vogue.mx/feed/rss', scope: 'Moda' },
  { nombre: 'Harper\'s Bazaar MX', url: 'https://www.harpersbazaar.com.mx/feed/', scope: 'Moda' },
  { nombre: 'Elle España', url: 'https://www.elle.com/es/rss/all.xml/', scope: 'Moda' },
  { nombre: 'InStyle España', url: 'https://www.instyle.es/rss/all.xml', scope: 'Moda' },
  { nombre: 'Trendencias', url: 'https://www.trendencias.com/feedburner.xml', scope: 'Moda' },
  { nombre: 'El País Moda', url: 'https://feeds.elpais.com/mrss-s/list/ep/site/elpais.com/section/smoda', scope: 'Moda' },
  { nombre: 'Glamour MX', url: 'https://www.glamour.mx/feed/rss', scope: 'Moda' },
  // Belleza
  { nombre: 'Marie Claire', url: 'https://www.marie-claire.es/rss/all.xml', scope: 'Belleza' },
  { nombre: 'Cosmopolitan ES', url: 'https://www.cosmopolitan.com/es/rss/all.xml/', scope: 'Belleza' },
  { nombre: 'Vanity Fair ES', url: 'https://www.revistavanityfair.es/rss/all.xml', scope: 'Belleza' },
  // Talento y Entretenimiento
  { nombre: 'People en Español', url: 'https://peopleenespanol.com/feed/', scope: 'Talento' },
  { nombre: 'Variety Latino', url: 'https://variety.com/v/latino/feed/', scope: 'Talento' },
  { nombre: 'Billboard ES', url: 'https://www.billboard.com/feed/', scope: 'Talento' },
  // Dallas / Comunidad Latina
  { nombre: 'Dallas Morning News', url: 'https://www.dallasnews.com/arc/outboundfeeds/rss/', scope: 'Dallas' },
  { nombre: 'Univision', url: 'https://www.univision.com/rss/noticias', scope: 'Dallas' },
  { nombre: 'Telemundo', url: 'https://www.telemundo.com/rss/noticias.xml', scope: 'Dallas' },
  { nombre: 'Al Día Dallas', url: 'https://aldiatx.com/feed/', scope: 'Dallas' },
  // Pasarelas y Fashion Week
  { nombre: 'Infobae Moda', url: 'https://www.infobae.com/arc/outboundfeeds/rss/category/tendencias/', scope: 'Moda' },
  { nombre: 'Vogue US ES', url: 'https://www.vogue.com/feed/rss', scope: 'Moda' },
  { nombre: 'WWD', url: 'https://wwd.com/feed/', scope: 'Moda' },
];

const CATEGORIAS_KEYWORDS = {
  'Moda': ['moda', 'fashion', 'diseño', 'ropa', 'tendencia', 'pasarela', 'coleccion', 'outfit', 'estilo', 'temporada', 'fashion week', 'diseñador', 'marca', 'lujo'],
  'Belleza': ['belleza', 'maquillaje', 'skincare', 'cabello', 'piel', 'cosmetic', 'perfume', 'tratamiento', 'labial', 'cuidado', 'rutina'],
  'Talento': ['modelo', 'modelaje', 'casting', 'agencia', 'talento', 'carrera', 'pasarela', 'editorial', 'shooting', 'fotografia', 'artista'],
  'Entretenimiento': ['cine', 'musica', 'serie', 'pelicula', 'celebridad', 'alfombra roja', 'premio', 'festival', 'concierto'],
  'Dallas': ['dallas', 'texas', 'latino', 'hispano', 'comunidad', 'dfw', 'carrollton'],
  'Lifestyle': ['viaje', 'fitness', 'bienestar', 'salud', 'nutricion', 'yoga', 'meditacion', 'hogar', 'decoracion'],
};

function detectarCategoria(titulo, descripcion) {
  const texto = (titulo + ' ' + descripcion).toLowerCase();
  for (const [cat, keywords] of Object.entries(CATEGORIAS_KEYWORDS)) {
    if (keywords.some(k => texto.includes(k))) return cat;
  }
  return 'Moda';
}

function fetchUrl(urlStr) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const mod = parsed.protocol === 'https:' ? https : http;
    const options = {
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: { 'User-Agent': 'PasarelaStudio/1.0' },
      timeout: 8000,
    };
    const req = mod.request(options, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.end();
  });
}

function parsearRSS(xml, fuente) {
  const noticias = [];
  const items = xml.match(/<item>([\s\S]*?)<\/item>/g) || [];
  for (const item of items.slice(0, 5)) {
    const tituloMatch = item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) || item.match(/<title>(.*?)<\/title>/);
    const titulo = tituloMatch ? tituloMatch[1].trim() : '';
    const descMatch = item.match(/<description><!\[CDATA\[(.*?)\]\]><\/description>/) || item.match(/<description>(.*?)<\/description>/);
    const desc = descMatch ? descMatch[1].replace(/<[^>]*>/g, '').trim() : '';
    const linkMatch = item.match(/<link>(.*?)<\/link>/) || item.match(/<link href="(.*?)"\/>/);
    const link = linkMatch ? linkMatch[1].trim() : '';
    const fechaMatch = item.match(/<pubDate>(.*?)<\/pubDate>/);
    const fecha = fechaMatch ? fechaMatch[1].trim() : '';

    let imagen = '';
    const mediaContent = item.match(/<media:content[^>]+url="([^"]+)"/);
    const mediaThumbnail = item.match(/<media:thumbnail[^>]+url="([^"]+)"/);
    const enclosure = item.match(/<enclosure[^>]+url="([^"]+)"/);
    const imgInDesc = item.match(/<img[^>]+src="([^"]+)"/);
    if (mediaContent) imagen = mediaContent[1];
    else if (mediaThumbnail) imagen = mediaThumbnail[1];
    else if (enclosure) imagen = enclosure[1];
    else if (imgInDesc) imagen = imgInDesc[1];

    const fechaNoticia = new Date(fecha);
    const hace24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    if (titulo && (!fecha || fechaNoticia >= hace24h)) {
      noticias.push({
        id: Math.random().toString(36).substr(2, 9),
        titulo: titulo.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8217;/g, "'").replace(/&#8220;/g, '"').replace(/&#8221;/g, '"'),
        descripcion: desc.substring(0, 800),
        fuente: fuente.nombre,
        scope: fuente.scope,
        cat: detectarCategoria(titulo, desc),
        link,
        fecha,
        tiempo: calcularTiempo(fecha),
        imagen,
      });
    }
  }
  return noticias;
}

function calcularTiempo(fechaStr) {
  try {
    const fecha = new Date(fechaStr);
    const diff = (Date.now() - fecha.getTime()) / 1000 / 60;
    if (diff < 60) return `Hace ${Math.floor(diff)}m`;
    if (diff < 1440) return `Hace ${Math.floor(diff / 60)}h`;
    return `Hace ${Math.floor(diff / 1440)}d`;
  } catch { return 'Reciente'; }
}

function generarSlug(titulo) {
  return titulo
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .substring(0, 80);
}

let cacheNoticias = [];
let ultimaActualizacion = 0;

async function actualizarNoticias() {
  console.log('Actualizando noticias Pasarela Studio...');
  const todas = [];
  for (const fuente of FUENTES) {
    try {
      const xml = await fetchUrl(fuente.url);
      const noticias = parsearRSS(xml, fuente);
      todas.push(...noticias);
      console.log(`✓ ${fuente.nombre}: ${noticias.length} noticias`);
    } catch (e) {
      console.log(`✗ ${fuente.nombre}: ${e.message}`);
    }
  }
  cacheNoticias = todas;
  ultimaActualizacion = Date.now();
  console.log(`Total: ${todas.length} noticias`);
}

actualizarNoticias();
setInterval(actualizarNoticias, 30 * 60 * 1000);


const FB_PAGE_ID = process.env.FACEBOOK_PAGE_ID || '160291140702239';
// Credencial exclusiva de Railway — nunca usar tokens como fallback en el codigo.
const FB_PAGE_TOKEN = process.env.FACEBOOK_PAGE_TOKEN || '';

// ============================================================
// CONFIG MULTI-PÁGINA — agregar pages aquí cuando tengas los tokens
// Cada página tiene su propia voz, nicho y hashtags
// ============================================================
const PAGES_EXTRA = [
  // ✅ ACTIVA — Comunidad de Fe Maravillas Del Reino
  {
    id: '1402427610030236',
    token: process.env.COMUNIDAD_FE_PAGE_TOKEN,
    nombre: 'Comunidad de Fe Maravillas Del Reino',
    nicho: 'fe, comunidad y empoderamiento femenino cristiano',
    tipo: 'fe',
    voice: 'Eres la voz de Comunidad de Fe Maravillas Del Reino. Escribe declaraciones bíblicas de identidad para familias latinas. Voz cálida, llena de fe. Solo español. NUNCA menciones moda ni Pasarela.',
    hashtags: '#MaravillaDelReino #FeCristiana #Esperanza',
    temas: ['versículos bíblicos', 'fe', 'esperanza', 'familia cristiana', 'mujer de fe', 'hijos', 'amor de Dios', 'propósito divino', 'bendición', 'oración', 'gratitud a Dios', 'vida en Cristo'],
    branding: {
      colorBarra: '#0D2E6E',
      colorAccento: '#C9A66B',
      colorTexto: '#C9A66B',
      nombreMarca: 'MARAVILLAS DEL REINO',
      subtituloMarca: 'COMUNIDAD DE FE',
      footerLinea1: 'Comunidad de Fe Maravillas Del Reino  ·  Dallas, TX',
      footerLinea2: '@MaravillaDelReino',
      imagePool: [
        'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=1080&q=90',
        'https://images.unsplash.com/photo-1542601906990-b4d3fb778b09?w=1080&q=90',
        'https://images.unsplash.com/photo-1506929562872-bb421503ef21?w=1080&q=90',
        'https://images.unsplash.com/photo-1511895426328-dc8714191011?w=1080&q=90',
        'https://images.unsplash.com/photo-1469571486292-0ba58a3f068b?w=1080&q=90',
        'https://images.unsplash.com/photo-1475483768296-6163e08872a1?w=1080&q=90',
        'https://images.unsplash.com/photo-1490750967868-88df5691cc5e?w=1080&q=90',
        'https://images.unsplash.com/photo-1504701954957-2010ec3bcec1?w=1080&q=90',
      ]
    }
  },
  // ✅ ACTIVA — Fancy by Roxette
  {
    id: '2645809545432358',
    token: process.env.FANCY_BY_TOKEN,
    tipo: 'fancy',
    nombre: 'Fancy by Roxette',
    nicho: 'moda y accesorios',
    voice: 'Eres la editora de Fancy by Roxette, boutique de moda y accesorios en Dallas. Voz chic, aspiracional y accesible. Mezcla de español e inglés de moda. Tendencias, outfits y estilo de vida.',
    hashtags: '#FancyByRoxette #ModaAccesorios #Tendencias #StyleLatina #FashionDallas #OOTD #BoutiqueDallas',
    temas: ['accesorios', 'moda', 'tendencias', 'looks', 'outfit', 'estilo', 'joyería', 'bolsos', 'belleza', 'maquillaje', 'zapatos', 'ropa'],
    branding: {
      colorBarra: '#2C1A2E',
      colorAccento: '#E8C5B0',
      colorTexto: '#F9F0E8',
      nombreMarca: 'FANCY BY ROXETTE',
      subtituloMarca: 'BOUTIQUE · DALLAS TX',
      footerLinea1: 'Fancy by Roxette  ·  Dallas, TX',
      footerLinea2: '@FancyByRoxette'
    }
  },
  // ✅ ACTIVA — Amar es
  {
    id: '529892146881748',
    token: process.env.AMAR_ES_TOKEN,
    tipo: 'amor',
    nombre: 'Amar es',
    nicho: 'amor, relaciones y lifestyle femenino',
    voice: 'Eres la voz de Amar es. Escribe reflexiones cortas y profundas sobre el amor, las relaciones, el amor propio y el bienestar emocional femenino. Frases que toquen el corazón de la mujer latina. Voz poética, cálida, empática. Solo español. NUNCA menciones moda ni Pasarela.',
    hashtags: '#AmarEs #AmorPropio #ReflexionesDeAmor',
    temas: ['amor propio', 'reflexiones de amor', 'relaciones sanas', 'corazón', 'mujer', 'bienestar emocional', 'pareja', 'autoestima', 'perdón', 'crecimiento personal', 'paz interior', 'felicidad'],
    branding: {
      colorBarra: '#7B3A4A',
      colorAccento: '#E8C5B0',
      colorTexto: '#FFF5F0',
      nombreMarca: 'AMAR ES',
      subtituloMarca: 'AMOR  ·  RELACIONES  ·  BIENESTAR',
      footerLinea1: 'Amar es  ·  Para la mujer latina',
      footerLinea2: '@AmarEs',
      imagePool: [
        'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=1080&q=90',
        'https://images.unsplash.com/photo-1501901609772-df0848060b33?w=1080&q=90',
        'https://images.unsplash.com/photo-1516589178581-6cd7833ae3b2?w=1080&q=90',
        'https://images.unsplash.com/photo-1474552226712-ac0f0961a954?w=1080&q=90',
        'https://images.unsplash.com/photo-1529467770800-a80e6c2efb42?w=1080&q=90',
        'https://images.unsplash.com/photo-1522673607200-164d1b6ce486?w=1080&q=90',
        'https://images.unsplash.com/photo-1494774157365-9e04c6720e47?w=1080&q=90',
        'https://images.unsplash.com/photo-1491438590914-bc09fcaaf77a?w=1080&q=90',
      ]
    }
  },
  {
    id: '321611941644368',
    nombre: 'Trabajando En Casa',
    tipo: 'trabajando',
    token: process.env.FACEBOOK_TRABA_TOKEN,
    voice: 'Eres la voz editorial de Trabajando En Casa — comunidad de mujeres que construyen su vida con autonomía. Hablas como una mujer a otra mujer: cercana, inteligente, práctica, realista. Nunca lenguaje de gurú, nunca promesas exageradas. Tu mensaje central es: puedes crecer, empieza con lo que tienes. Español. Sin clichés. Sin motivación tóxica.',
    hashtags: '#TrabajarDesdeCasa #EmprendimientoLatino #MujeresEmprendedoras #NegocioDesdeHouse #EmprendedoraLatina #Productividad #MujeresQueInspiran #TrabajoRemoto #EmprendeLuego #MujerEmprendedora #IndependenciaEconomica #NegocioPropio #MujeresLatinas #DesdeHouse #Emprendimiento',
    temas: ['cómo empezar un negocio desde cero', 'miedo a dar el primer paso', 'organizar el tiempo trabajando desde casa', 'construir ingresos extra con tus habilidades', 'trabajar con enfoque sin distracciones', 'reinventarse a cualquier edad', 'pequeños pasos que construyen resultados', 'consistencia vs motivación', 'valorar tu trabajo y cobrar lo que mereces', 'el primer cliente es el más difícil', 'emprender siendo mamá', 'productividad sin agotamiento'],
    branding: {
      colorBarra: '#1A3A2E',
      colorAccento: '#C9A66B',
      colorTexto: '#F0F5E8',
      nombreMarca: 'TRABAJANDO EN CASA',
      subtituloMarca: 'EMPRENDIMIENTO LATINO',
      footerLinea1: 'Trabajando En Casa  ·  Emprendedoras Latinas',
      footerLinea2: '@TrabajarDesdeCasa',
      imagePool: [
        'https://images.unsplash.com/photo-1587614382346-4ec70e388b28?w=1080&q=90',
        'https://images.unsplash.com/photo-1524758631624-e2822e304c36?w=1080&q=90',
        'https://images.unsplash.com/photo-1483058712412-4245e9b90334?w=1080&q=90',
        'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=1080&q=90',
        'https://images.unsplash.com/photo-1556761175-b413da4baf72?w=1080&q=90',
        'https://images.unsplash.com/photo-1551434678-e076c223a692?w=1080&q=90',
        'https://images.unsplash.com/photo-1522202176988-66273c2fd55f?w=1080&q=90',
        'https://images.unsplash.com/photo-1560472354-b33ff0c44a43?w=1080&q=90',
      ]
    }
  }
];

// Fancy Facebook Insights collection is read-only and opt-in.
// It uses only Fancy's existing page id/token and the existing PASARELA_PG pool.
if (process.env.FANCY_FACEBOOK_ANALYTICS_ENABLED === 'yes') {
  const fancyMetricsPage = PAGES_EXTRA.find(page => page.tipo === 'fancy');
  if (fancyMetricsPage?.id && fancyMetricsPage?.token) {
    const { createFancyFacebookMetricsCollector } = require('./src/services/FancyFacebookMetricsCollectorV1');
    const fancyMetricsCollector = createFancyFacebookMetricsCollector(pool, {
      apiVersion: process.env.FANCY_GRAPH_API_VERSION || 'v27.0'
    });
    const collectFancyMetrics = async () => {
      try {
        const result = await fancyMetricsCollector.collectRecent({
          pageId: fancyMetricsPage.id,
          pageToken: fancyMetricsPage.token,
          limit: 10
        });
        console.log('[Fancy Analytics] Facebook read-only collection:', result.status, result.collected);
      } catch (error) {
        console.error('[Fancy Analytics] Facebook collection unavailable:', error?.message || 'ERROR');
      }
    };
    const firstCollection = setTimeout(collectFancyMetrics, 30000);
    const recurringCollection = setInterval(collectFancyMetrics, 6 * 60 * 60 * 1000);
    firstCollection.unref?.();
    recurringCollection.unref?.();
  }
}

// Función genérica: publica cover editorial en cualquier página

// ============================================================
// CANVAS + COVER GENERATORS
// ============================================================
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const _fontPath = require('path').join(__dirname, 'Roboto-Bold.ttf');
// Registrar fuentes al arrancar — @napi-rs/canvas en Linux no usa fuentes del sistema
// Fancy usa archivos variables actuales de Google Fonts y aliases propios para evitar fallback silencioso.
let _cormorantLoaded = false;
let _playfairLoaded  = false;
let _montserratLoaded = false;

function _downloadFont(url, dest) {
  return new Promise(resolve => {
    const get = (target, hops) => {
      require('https').get(target, { headers: { 'User-Agent': 'FancyFontLoader/1.0' } }, r => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && hops < 5) {
          r.resume();
          return get(new URL(r.headers.location, target).toString(), hops + 1);
        }
        if (r.statusCode !== 200) {
          r.resume();
          console.log('[Fonts] HTTP', r.statusCode, target);
          return resolve(false);
        }
        const chunks = [];
        r.on('data', d => chunks.push(d));
        r.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (buf.length < 10000) return resolve(false);
          require('fs').writeFileSync(dest, buf);
          resolve(true);
        });
      }).on('error', () => resolve(false));
    };
    get(url, 0);
  });
}

async function _ensureFancyFont(fileName, url, family) {
  const p = require('path').join(__dirname, fileName);
  if (!require('fs').existsSync(p)) {
    console.log('[Fonts] Descargando', fileName + '...');
    const ok = await _downloadFont(url, p);
    if (!ok) {
      console.log('[Fonts] No se pudo descargar', fileName);
      return false;
    }
  }
  try {
    const registered = GlobalFonts.registerFromPath(p, family);
    const ok = registered !== false;
    console.log('[Fonts]', family, ok ? 'REGISTERED' : 'FALLBACK');
    return ok;
  } catch (e) {
    console.log('[Fonts]', family, 'ERROR:', e.message);
    return false;
  }
}

(async () => {
  try {
    // Roboto se conserva para compatibilidad con el resto del proyecto.
    if (!require('fs').existsSync(_fontPath)) {
      console.log('[Fonts] Descargando Roboto-Bold...');
      await _downloadFont('https://fonts.gstatic.com/s/roboto/v30/KFOlCnqEu92Fr1MmWUlfBBc9.ttf', _fontPath);
    }
    if (require('fs').existsSync(_fontPath)) {
      GlobalFonts.registerFromPath(_fontPath, 'Roboto');
      console.log('[Fonts] Roboto REGISTERED');
    }

    _playfairLoaded = await _ensureFancyFont(
      'PlayfairDisplay-Variable.ttf',
      'https://raw.githubusercontent.com/google/fonts/main/ofl/playfairdisplay/PlayfairDisplay%5Bwght%5D.ttf',
      'FancyPlayfair'
    );
    _cormorantLoaded = await _ensureFancyFont(
      'CormorantGaramond-Variable.ttf',
      'https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/CormorantGaramond%5Bwght%5D.ttf',
      'FancyCormorant'
    );
    _montserratLoaded = await _ensureFancyFont(
      'Montserrat-Variable.ttf',
      'https://raw.githubusercontent.com/google/fonts/main/ofl/montserrat/Montserrat%5Bwght%5D.ttf',
      'FancyMontserrat'
    );
  } catch(e) {
    console.error('[Fonts] Error:', e.message);
  }
})();

async function descargarImagen(url) {
  if (!url) return null;
  return new Promise((resolve) => {
    const mod = url.startsWith('https') ? https : http;
    mod.get(url, { headers: { 'User-Agent': 'PasarelaBot/1.0' } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', () => resolve(null));
  });
}

const PEXELS_API_KEY = process.env.PEXELS_API_KEY || '';

// ============================================================
// FANCY COMMERCE ENGINE — Constantes y estado en RAM
// NO compartir con otras páginas — exclusivo Fancy by Roxette
// ============================================================
const FANCY_CATEGORIAS = [
  { tema: 'vestidos y looks de ocasión',     searchBase: 'women occasion dress elegant',      queryPexels: 'elegant woman dress fashion',         emoji: '👗', tiposModoA: ['DISCOVER_FANCY','FASHION_PICK','GIFT_IDEA','ESSENTIAL'],       intenciones: ['elevar_un_look','autocuidado','regalo','descubrir_algo_util'] },
  { tema: 'tacones y zapatos de tendencia',  searchBase: 'women heels fashion shoes',          queryPexels: 'fashion heels shoes woman',            emoji: '👠', tiposModoA: ['DISCOVER_FANCY','FASHION_PICK','HOW_TO_STYLE'],                intenciones: ['elevar_un_look','comodidad','regalo','descubrir_algo_util'] },
  { tema: 'bolsos y carteras estructurados', searchBase: 'women structured handbag tote',      queryPexels: 'woman handbag fashion accessories',   emoji: '👜', tiposModoA: ['DISCOVER_FANCY','FASHION_PICK','ESSENTIAL','GIFT_IDEA'],       intenciones: ['organizar','elevar_un_look','regalo','comodidad'] },
  { tema: 'joyería fina y accesorios',       searchBase: 'women fine jewelry set elegant',     queryPexels: 'woman jewelry accessories elegant',   emoji: '✨', tiposModoA: ['DISCOVER_FANCY','GIFT_IDEA','FASHION_PICK'],                   intenciones: ['elevar_un_look','regalo','autocuidado','descubrir_algo_util'] },
  { tema: 'maquillaje y sets de belleza',    searchBase: 'makeup set women beauty kit',        queryPexels: 'makeup beauty cosmetics woman',       emoji: '💄', tiposModoA: ['BEAUTY_FIND','DISCOVER_FANCY','GIFT_IDEA','HOW_TO_STYLE'],    intenciones: ['autocuidado','simplificar_rutina','elevar_un_look','regalo'] },
  { tema: 'ropa casual chic diaria',         searchBase: 'women casual chic everyday outfit',  queryPexels: 'casual chic woman street fashion',    emoji: '🛍️', tiposModoA: ['FASHION_PICK','HOW_TO_STYLE','ESSENTIAL'],                     intenciones: ['comodidad','elevar_un_look','descubrir_algo_util'] },
  { tema: 'skincare y rutina de piel',       searchBase: 'skincare routine set women glow',    queryPexels: 'skincare beauty routine woman',       emoji: '🧴', tiposModoA: ['BEAUTY_FIND','DISCOVER_FANCY','HOW_TO_STYLE'],                intenciones: ['autocuidado','simplificar_rutina','resolver_un_problema'] },
  { tema: 'organización del hogar',          searchBase: 'home organization storage elegant',  queryPexels: 'home organization aesthetic storage', emoji: '🏠', tiposModoA: ['HOME_FIND','DISCOVER_FANCY','ESSENTIAL'],                      intenciones: ['organizar','resolver_un_problema','ahorrar_tiempo','simplificar_rutina'] },
  { tema: 'tecnología útil y accesorios digitales', searchBase: 'useful tech accessories women productivity', queryPexels: 'woman modern technology home office', emoji: '💻', tiposModoA: ['DISCOVER_FANCY','ESSENTIAL'], intenciones: ['ahorrar_tiempo','organizar','resolver_un_problema','descubrir_algo_util'] },
  { tema: 'bolsos de trabajo y oficina',     searchBase: 'women work tote bag office laptop',  queryPexels: 'professional woman work bag office',  emoji: '💼', tiposModoA: ['ESSENTIAL','DISCOVER_FANCY','FASHION_PICK'],                   intenciones: ['organizar','comodidad','elevar_un_look','resolver_un_problema'] },
  { tema: 'regalo para ella',                searchBase: 'gift for women fashion accessories', queryPexels: 'gift box woman elegant fashion',      emoji: '🎁', tiposModoA: ['GIFT_IDEA','DISCOVER_FANCY','BEAUTY_FIND'],                    intenciones: ['regalo','descubrir_algo_util','autocuidado'] },
];

// Tipos editoriales Modo A — Modo B (FIND_OF_THE_DAY, LOOK_FOR_LESS, TRENDING) se activa cuando Amazon Creators API sea elegible
const FANCY_TIPOS_MODO_A = ['DISCOVER_FANCY','FASHION_PICK','BEAUTY_FIND','HOME_FIND','HOW_TO_STYLE','GIFT_IDEA','ESSENTIAL'];

// Modificadores de intención → sufijo de búsqueda Amazon
const INTENCION_MODIFIER = {
  organizar:             'organizer storage',
  simplificar_rutina:    'kit set easy',
  resolver_un_problema:  'solution for women',
  elevar_un_look:        'elegant chic',
  autocuidado:           'self care women',
  regalo:                'gift set',
  comodidad:             'comfortable everyday',
  descubrir_algo_util:   'useful women',
  ahorrar_tiempo:        'quick easy',
};

// Colecciones oficiales de Fancy by Roxette en Amazon Storefront.
// Los valores pueden reemplazarse desde Railway sin cambiar el codigo.
const FANCY_STOREFRONT_LINKS = Object.freeze({
  STYLE:  process.env.FANCY_STORE_STYLE_URL  || 'https://a.co/d/02D76mvq',
  BEAUTY: process.env.FANCY_STORE_BEAUTY_URL || 'https://a.co/d/08eDmJ5X',
  HOME:   process.env.FANCY_STORE_HOME_URL   || 'https://a.co/d/06NYM0SM',
  TECH:   process.env.FANCY_STORE_TECH_URL   || 'https://a.co/d/004NNOGr',});

// Estado anti-repetición en RAM — se reinicia en cada redeploy de Railway
const FANCY_STATE = {
  lastTipos:         [],  // últimos 3 tipoEditorial usados
  lastCategorias:    [],  // últimas 3 categorías usadas
  lastPexelsQueries: [],  // últimas 5 queries Pexels
};

// ── Helpers Fancy ────────────────────────────────────────────────────────────

function fancyMemPush(arr, val, max) {
  arr.push(val);
  if (arr.length > (max || 3)) arr.shift();
}

function elegirTipoEditorialFancy() {
  const disponibles = FANCY_TIPOS_MODO_A.filter(t => !FANCY_STATE.lastTipos.includes(t));
  const pool = disponibles.length > 0 ? disponibles : FANCY_TIPOS_MODO_A;
  const tipo = pool[Math.floor(Math.random() * pool.length)];
  fancyMemPush(FANCY_STATE.lastTipos, tipo, 3);
  return tipo;
}

function elegirCategoriaFancy(tipoEditorial) {
  // Mantener siempre la compatibilidad editorial. La anti-repeticion puede
  // relajarse cuando se agota el pool, pero nunca debe cruzar familias.
  const compatibles = FANCY_CATEGORIAS.filter(c =>
    c.tiposModoA.includes(tipoEditorial)
  );
  const compatiblesNoRecientes = compatibles.filter(c =>
    !FANCY_STATE.lastCategorias.includes(c.tema)
  );
  const pool = compatiblesNoRecientes.length > 0 ? compatiblesNoRecientes : compatibles;

  if (pool.length === 0) {
    throw new Error(`[Fancy] No hay categorias compatibles para tipoEditorial: ${tipoEditorial}`);
  }

  const cat = pool[Math.floor(Math.random() * pool.length)];
  fancyMemPush(FANCY_STATE.lastCategorias, cat.tema, 3);
  return cat;
}

function elegirIntencionCompraFancy(tipoEditorial, categoria) {
  const MAP = {
    DISCOVER_FANCY: 'descubrir_algo_util',
    FASHION_PICK:   'elevar_un_look',
    BEAUTY_FIND:    'autocuidado',
    HOME_FIND:      'organizar',
    HOW_TO_STYLE:   'elevar_un_look',
    GIFT_IDEA:      'regalo',
    ESSENTIAL:      'comodidad',
  };
  const preferred = MAP[tipoEditorial];
  if (preferred && categoria.intenciones.includes(preferred)) return preferred;
  return categoria.intenciones[Math.floor(Math.random() * categoria.intenciones.length)];
}

function construirSearchTermFancy(categoria, intencionCompra) {
  const mod = INTENCION_MODIFIER[intencionCompra] || '';
  const result = (categoria.searchBase + (mod ? ' ' + mod : '')).trim();
  console.log('[Fancy] searchTerm:', result);
  return result;
}

// Funcion pura: resuelve una categoria editorial a su coleccion Storefront.
// No publica, no modifica FANCY_STATE y no llama servicios externos.
function resolverColeccionFancy(categoria) {
  const tema = String(categoria && categoria.tema ? categoria.tema : categoria || '').toLowerCase();

  if (/maquillaje|belleza|beauty|skincare|piel|cosmetic|perfume/.test(tema)) {
    return { key: 'BEAUTY', url: FANCY_STOREFRONT_LINKS.BEAUTY };
  }
  if (/hogar|home|decor|organiza|cocina|living|s[aá]bana|toalla/.test(tema)) {
    return { key: 'HOME', url: FANCY_STOREFRONT_LINKS.HOME };
  }
  if (/tecnolog|tech|laptop|gadget|productividad|aud[ií]fono|smart|digital/.test(tema)) {
    return { key: 'TECH', url: FANCY_STOREFRONT_LINKS.TECH };
  }

  return { key: 'STYLE', url: FANCY_STOREFRONT_LINKS.STYLE };
}

// Funcion pura: ensambla el caption comercial con la coleccion correcta.
// Se mantiene aislada hasta completar la prueba antes de conectarla a produccion.
function construirCaptionFancyStorefront(copy, categoria) {
  const coleccion = resolverColeccionFancy(categoria);
  const capTexto = String(copy && copy.caption || '')
    .trim().replace(/#\S+/g, '').replace(/\n{3,}/g, '\n\n').trim();
  const ctaTexto = String(copy && copy.cta || '').trim();
  const hashArr = [...new Set(
    String(copy && copy.hashtags || '#FancyByRoxette #AmazonFinds')
      .split(/\s+/).filter(function(h) { return h.startsWith('#'); })
  )].slice(0, 4).join(' ');

  return {
    collection: coleccion.key,
    url: coleccion.url,
    caption: capTexto + '\n\n' + ctaTexto + '\n🔗 ' + coleccion.url
      + '\n\nAs an Amazon Associate, I earn from qualifying purchases.'
      + '\n\n— Fancy by Roxette ✨\n\n' + hashArr
  };
}

function obtenerEnlaceFancy(categoria, intencionCompra) {
  const AMAZON_TAG = process.env.AMAZON_TAG || 'clarasala0a-20';
  const searchTerm = construirSearchTermFancy(categoria, intencionCompra);
  const link = 'https://www.amazon.com/s?k=' + encodeURIComponent(searchTerm) + '&tag=' + AMAZON_TAG;
  console.log('[Fancy] amazonLink:', link);
  return link;
}

async function getImagenFancy(categoria, tipoEditorial, intencionCompra) {
  const TIPO_PEXELS_MOD = {
    DISCOVER_FANCY: 'editorial fashion',
    FASHION_PICK:   'fashion look outfit',
    BEAUTY_FIND:    'beauty makeup',
    HOME_FIND:      'home decor aesthetic',
    HOW_TO_STYLE:   'style fashion woman',
    GIFT_IDEA:      'gift elegant woman',
    ESSENTIAL:      'everyday fashion woman',
  };
  const tipoMod  = TIPO_PEXELS_MOD[tipoEditorial] || 'fashion editorial';
  let query      = categoria.queryPexels + ' ' + tipoMod;
  if (FANCY_STATE.lastPexelsQueries.includes(query)) {
    const variants = ['luxury','elegant','chic','trendy','glamour'];
    query = categoria.queryPexels + ' ' + variants[Math.floor(Math.random() * variants.length)];
  }
  fancyMemPush(FANCY_STATE.lastPexelsQueries, query, 5);
  console.log('[Fancy] queryPexels:', query);
  const url = await getImagenCategoria('DEFAULT', query);
  if (!url) return null;
  return await descargarImagen(url);
}

async function generarCopyFancy(tipoEditorial, categoria, intencionCompra) {
  const TIPO_VOZ = {
    DISCOVER_FANCY: 'Eres editora de descubrimiento. Presenta este hallazgo como algo especial que pocas conocen. Primera persona plural ("descubrimos", "encontramos"). Voz entusiasta pero sofisticada.',
    FASHION_PICK:   'Eres editora de moda. Presenta el look que define esta temporada. Segunda persona ("tu look perfecto", "te imaginas"). Voz autoritativa y aspiracional.',
    BEAUTY_FIND:    'Eres editora de belleza. Habla de este ritual como inversión en una misma. Primera persona ("nos encanta", "lo que toda mujer merece"). Voz cómplice y empática.',
    HOME_FIND:      'Eres editora de estilo de vida. Presenta este producto como la solución que transforma el espacio. Segunda persona ("imagina tu espacio", "el cambio que necesitas"). Voz práctica y aspiracional.',
    HOW_TO_STYLE:   'Eres editora de how-to. Guía el look o uso del producto paso a paso. Segunda persona directa ("primero", "luego", "resultado"). Voz didáctica e inspiradora.',
    GIFT_IDEA:      'Eres editora de regalos. Presenta esta idea como el detalle que demuestra que la conoces. Segunda persona ("para la mujer especial en tu vida", "un regalo que habla por ti"). Voz cálida e íntima.',
    ESSENTIAL:      'Eres editora de básicos. Presenta este artículo como el indispensable que falta en su closet/vida. Segunda persona ("necesitas", "no puede faltar"). Voz directa y convincente.',
  };
  const voz = TIPO_VOZ[tipoEditorial] || TIPO_VOZ['DISCOVER_FANCY'];
  const prompt = voz + '\nCategoría: ' + categoria.tema + ' ' + categoria.emoji
    + '\nIntención de compra: ' + intencionCompra.replace(/_/g, ' ')
    + '\n\nCONTEXTO: Estás curating CATEGORÍAS de productos en Amazon (Modo A), no un producto específico. El enlace se publica directamente en el post, no en comentarios.'
    + '\n\nPROHIBIDO en CAPTION y CTA:\n- Afirmar o insinuar que otras personas eligieron/compraron/recomendaron el producto\n- Mencionar número de compradores, bestseller, tendencia de ventas, opiniones, reviews, rating, popularidad, stock, precio o descuentos\n- Frases como "link en los comentarios", "enlace en comentarios", "te dejo el link abajo", "lo encuentras en mi perfil"\n\nCTA: invita a descubrir/explorar/hacer clic. Ejemplos de tono: "🛍️ Descubre las opciones aquí 👇", "✨ Mira lo que encontramos 👇", "🎁 Encuentra ideas para regalar aquí 👇", "🛒 Ver opciones disponibles 👇". El emoji va al inicio, máx 10 palabras.'
    + '\n\nGenera exactamente este formato (sin comillas, sin asteriscos):\nTITULAR: [frase de portada de revista, máx 6 palabras, español, MAYÚSCULAS, impactante]\nSUBTITULO: [frase editorial corta máx 8 palabras, español, minúsculas]\nCAPTION: [2-3 líneas editoriales en español — describe por qué esta CATEGORÍA es relevante ahora — sin prueba social inventada, sin datos no verificados]\nCTA: [invitación a explorar — emoji al inicio — máx 10 palabras — NUNCA mencionar comentarios]\nHASHTAGS: #FancyByRoxette — añade exactamente 3 hashtags relevantes a: ' + categoria.tema;
  const payload = JSON.stringify({
    model: 'claude-sonnet-4-6', max_tokens: 300,
    system: 'Eres la editora de Fancy by Roxette, boutique de moda y accesorios en Dallas. Voz chic, aspiracional. Solo español. NUNCA menciones nombres de marcas externas. NUNCA repitas hashtags. NUNCA inventes datos, estadísticas, ventas, o prueba social que no te hayan dado.',
    messages: [{ role: 'user', content: prompt }]
  });
  return new Promise((resolve, reject) => {
    const opts = { hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(payload) } };
    const r = https.request(opts, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d).content?.[0]?.text || ''); } catch(e) { reject(e); } }); });
    r.on('error', reject); r.write(payload); r.end();
  });
}


// ── FANCY COPY PARSER — función pura y aislada ────────────────────────────────────
// parsearCopyFancy: recibe raw string de generarCopyFancy, devuelve objeto estructurado.
// SIN efectos secundarios. SIN llamadas externas. SIN modificar estado global.
function parsearCopyFancy(rawCopy) {
  if (!rawCopy) return { headline: null, microtext: null, caption: null, cta: null, hashtags: null };
  function extract(label) {
    const re = new RegExp(label + ':\\s*(.+)', 'i');
    const m = rawCopy.match(re);
    return m ? m[1].trim() : null;
  }
  return {
    headline:  extract('TITULAR'),
    microtext: extract('SUBTITULO'),
    caption:   extract('CAPTION'),
    cta:       extract('CTA'),
    hashtags:  extract('HASHTAGS')
  };
}


// ── FANCY VISUAL INPUT RESOLVER — función pura y aislada ─────────────────────────
// resolverInputVisualFancy: normaliza la decisión del Visual Director
// en el formato de input que aceptan los generadores (A/B/C/D y FancyAI).
// SIN efectos secundarios. SIN llamadas externas. SIN modificar estado global.
function resolverInputVisualFancy({ decision, category, searchTerm, editorialType, intention }) {
  return {
    category,
    visualFamily:      decision.visualFamily,
    editorialType:     editorialType || decision.editorialType,
    intention,
    searchTerm,
    visualDecision: {
      sceneType:         decision.sceneType,
      action:            decision.action,
      environment:       decision.environment,
      cameraDirection:   decision.cameraDirection,
      wardrobeDirection: decision.wardrobeDirection,
      primaryObject:     decision.primaryObject,
      lightingMood:      decision.lightingMood,
      composition:       decision.composition,
      negativeSpace:     decision.negativeSpace
    }
  };
}


async function getImagenCategoria(categoria, query) {
  const QUERIES = {
    'MODA': ['fashion editorial woman', 'elegant fashion latina', 'runway model', 'luxury fashion'],
    'BELLEZA': ['beauty makeup latina', 'skincare beauty', 'cosmetics'],
    'TALENTO': ['model photoshoot', 'fashion photography'],
    'DEFAULT': ['fashion elegance', 'luxury lifestyle'],
  };
  const q = query || (QUERIES[categoria] || QUERIES['DEFAULT'])[Math.floor(Math.random() * 4)];
  try {
    const pexUrl = 'https://api.pexels.com/v1/search?query=' + encodeURIComponent(q) + '&per_page=15&orientation=square';
    const data = await new Promise((resolve, reject) => {
      const opts = new URL(pexUrl);
      const r = https.request({ hostname: opts.hostname, path: opts.pathname + opts.search, headers: { Authorization: PEXELS_API_KEY } }, res => {
        let d = ''; res.on('data', c => d += c);
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { reject(e); } });
      });
      r.on('error', reject); r.end();
    });
    const fotos = data.photos || [];
    if (!fotos.length) return null;
    return fotos[Math.floor(Math.random() * fotos.length)].src.large;
  } catch(e) { console.error('[Pexels] Error:', e.message); return null; }
}

const MASTER_PROMPT_AMOR = 'Cute chibi anime couple, kawaii style illustration. Scene: {{SCENE}}. Soft pastel pink and lavender colors, romantic atmosphere, heart decorations, warm lighting. No text in image.';

async function generarCoverPasarela(titulo, imgUrl) {
  const canvas = createCanvas(1080, 1080);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0D0A0B';
  ctx.fillRect(0, 0, 1080, 1080);
  if (imgUrl) {
    try {
      const buf = await descargarImagen(imgUrl);
      if (buf) { const img = await loadImage(buf); ctx.globalAlpha = 0.45; ctx.drawImage(img, 0, 0, 1080, 1080); ctx.globalAlpha = 1; }
    } catch(e) { console.error('[Cover] img error:', e.message); }
  }
  const grad = ctx.createLinearGradient(0, 0, 0, 1080);
  grad.addColorStop(0, 'rgba(13,10,11,0.3)');
  grad.addColorStop(0.6, 'rgba(13,10,11,0.7)');
  grad.addColorStop(1, 'rgba(13,10,11,0.95)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, 1080, 1080);
  ctx.fillStyle = '#7B2D3E'; ctx.fillRect(0, 0, 1080, 6);
  ctx.fillStyle = '#C9A66B'; ctx.font = 'bold 22px Roboto'; ctx.textAlign = 'center';
  ctx.fillText('PASARELA\u2122 STUDIO INTERNACIONAL', 540, 55);
  ctx.fillStyle = 'rgba(201,166,107,0.4)'; ctx.fillRect(80, 68, 920, 1);
  ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 72px Roboto';
  const words = titulo.toUpperCase().split(' ');
  let line = ''; let y = 580;
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > 880) { ctx.fillText(line, 540, y); line = w; y += 85; } else line = test;
  }
  if (line) ctx.fillText(line, 540, y);
  ctx.fillStyle = '#C9A66B'; ctx.fillRect(80, y + 30, 920, 3);
  ctx.fillStyle = '#C4826A'; ctx.font = '20px Roboto';
  ctx.fillText('pasarelastudiointer.com  \u00b7  Dallas, TX', 540, 1045);
  return canvas.toBuffer('image/png');
}

function drawImageCover(ctx, img, canvasW, canvasH) {
  const imgAspect    = img.width / img.height;
  const canvasAspect = canvasW / canvasH;
  let drawW, drawH, drawX, drawY;
  if (imgAspect > canvasAspect) {
    drawH = canvasH; drawW = img.width * (canvasH / img.height);
    drawX = (canvasW - drawW) / 2; drawY = 0;
  } else {
    drawW = canvasW; drawH = img.height * (canvasW / img.width);
    drawX = 0; drawY = (canvasH - drawH) / 2;
  }
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
}

// ── VISUAL ENGINE — Maravillas del Reino ───────────────────────────────────
// ── VISUAL ENGINE — Maravillas del Reino (13 categorías semánticas) ─────────
const VISUAL_ENGINE_FE = [
  // ── NATURALEZA 45% (9 categorías) ──────────────────────────────────────────
  { cat: 'SUNRISE',      queries: ['golden sunrise sky morning light', 'beautiful sunrise landscape', 'sunrise over mountains peaceful', 'warm golden sunrise horizon'] },
  { cat: 'MOUNTAINS',    queries: ['majestic mountains sunlight', 'mountain peak sunrise golden', 'scenic mountain landscape morning', 'mountains clouds sunlight peaceful'] },
  { cat: 'FLOWERS',      queries: ['beautiful flowers sunlight garden', 'wildflowers morning light colorful', 'sunflower field golden light', 'spring flowers bloom sunlight'] },
  { cat: 'FIELDS',       queries: ['golden wheat field sunlight', 'green field horizon morning', 'meadow wildflowers sunlight peaceful', 'open field sunrise warm light'] },
  { cat: 'OCEAN',        queries: ['calm ocean sunrise peaceful', 'beach sunrise warm golden light', 'ocean waves sunlight blue sky', 'tropical beach morning light'] },
  { cat: 'FOREST',       queries: ['sunlight through forest trees', 'forest path morning light', 'green forest sunlight peaceful', 'trees sunlight nature calm'] },
  { cat: 'PATHS',        queries: ['road sunrise morning light', 'peaceful path nature morning', 'trail through nature sunrise', 'walkway garden sunlight'] },
  { cat: 'GOLDEN_HOUR',  queries: ['golden hour sunset landscape', 'warm golden light nature', 'sunset golden glow peaceful', 'golden light sky clouds'] },
  { cat: 'SKY',          queries: ['beautiful blue sky clouds sunlight', 'dramatic clouds golden sunlight', 'sky sunrise colors horizon', 'peaceful sky morning light'] },
  // ── PERSONAS 30% (6 categorías) ─────────────────────────────────────────────
  { cat: 'JOY',          queries: ['joyful woman outdoors sunlight', 'happy woman laughing nature', 'woman smiling sunlight peaceful', 'cheerful woman arms open sky'] },
  { cat: 'FREEDOM',      queries: ['woman arms open field sunrise', 'free woman nature light', 'woman standing hilltop sunrise', 'woman open arms morning sky'] },
  { cat: 'STRENGTH',     queries: ['confident woman sunrise outdoors', 'strong woman nature morning light', 'determined woman hilltop sunrise', 'woman standing strong sunlight'] },
  { cat: 'PEACE_PERSON', queries: ['peaceful woman nature sunlight', 'woman eyes closed sunlight', 'serene woman garden morning', 'calm woman nature light'] },
  { cat: 'WORSHIP',      queries: ['woman worship arms raised sunrise', 'person worship outdoor sunlight', 'woman hands raised sky morning', 'worship sunset arms open'] },
  { cat: 'WALK',         queries: ['woman walking nature morning light', 'person walking path sunrise', 'woman walking beach sunrise', 'woman walk through flowers morning'] },
  // ── FAMILIA 15% (3 categorías) ──────────────────────────────────────────────
  { cat: 'FAMILY_JOY',   queries: ['happy family outdoors sunlight', 'family laughing park sunny day', 'family together bright sunny', 'joyful family outdoor light'] },
  { cat: 'MOTHER_CHILD', queries: ['mother hugging child sunlight', 'mother daughter outdoors bright', 'mom child garden sunlight', 'mother holding child morning'] },
  { cat: 'FAMILY_LOVE',  queries: ['family holding hands sunlight', 'couple family outdoors bright morning', 'family embrace sunset golden', 'family love outdoor light'] },
  // ── BIBLIA 10% (2 categorías) ───────────────────────────────────────────────
  { cat: 'BIBLE_LIGHT',  queries: ['open Bible sunlight bright', 'Bible window morning light', 'Bible study warm light', 'holy Bible golden light coffee'] },
  { cat: 'PRAYER_BRIGHT', queries: ['hands praying bright sunlight', 'woman praying window morning light', 'person praying outdoor sunlight', 'prayer hands warm golden light'] },
];

// Fallback aleatorio biased hacia naturaleza (9/20 chance nature)
function getQueryFe() {
  const cat = VISUAL_ENGINE_FE[Math.floor(Math.random() * VISUAL_ENGINE_FE.length)];
  return cat.queries[Math.floor(Math.random() * cat.queries.length)];
}

// Mapeo emocional (emoción > literalidad): texto del mensaje → categoría visual
function getQueryFeByContent(afirmacion, hero) {
  const txt = ((afirmacion || '') + ' ' + (hero || '')).toLowerCase();
  const map = [
    // Emociones positivas → naturaleza luminosa primero
    { keys: ['alegría','gozo','feliz','felicidad','gozoso','gozosa'],                  cat: 'JOY'          },
    { keys: ['libre','libertad','libre en cristo','liberado','liberada'],               cat: 'FREEDOM'      },
    { keys: ['vencedor','victoria','venzo','triunfo','triunfar'],                      cat: 'STRENGTH'     },
    { keys: ['nueva criatura','nueva','renovado','renovada','transformado'],           cat: 'SUNRISE'      },
    { keys: ['nueva mañana','amanecer','nueva oportunidad'],                           cat: 'SUNRISE'      },
    { keys: ['esperanza','espero','confío','confio','confianza'],                      cat: 'GOLDEN_HOUR'  },
    { keys: ['paz','tranquilo','tranquila','descanso','quietud','calma'],              cat: 'PEACE_PERSON' },
    { keys: ['fortaleza','fuerte','fuerza','valiente','valentía'],                     cat: 'STRENGTH'     },
    { keys: ['propósito','proposito','llamado','misión','mision','destino'],           cat: 'PATHS'        },
    { keys: ['gratitud','agradecido','agradecida','gracias','doy gracias'],            cat: 'FIELDS'       },
    { keys: ['consuelo','consuela','consolado','refugio','amparo'],                    cat: 'OCEAN'        },
    { keys: ['restaura','restaurado','restaurada','sana','sanado','sanada'],           cat: 'FLOWERS'      },
    { keys: ['bendecido','bendecida','bendición','bendicion'],                         cat: 'GOLDEN_HOUR'  },
    { keys: ['familia','hijo','hija','madre','padre','hogar'],                         cat: 'FAMILY_JOY'   },
    { keys: ['madre','mamá','mama','hijos','niños'],                                   cat: 'MOTHER_CHILD' },
    { keys: ['adoración','adorar','alabanza','alabar','glorificar'],                   cat: 'WORSHIP'      },
    { keys: ['oración','orar','ora','orando','ruego','ruega'],                         cat: 'PRAYER_BRIGHT'},
    { keys: ['palabra','biblia','escritura','versículo','versiculo'],                  cat: 'BIBLE_LIGHT'  },
    { keys: ['heredero','hijo de dios','hija de dios','pertenezco'],                  cat: 'SKY'          },
    { keys: ['dios conmigo','no estoy solo','no estoy sola','dios está'],             cat: 'MOUNTAINS'    },
    { keys: ['fe','creo','creer','creyente'],                                          cat: 'SUNRISE'      },
    { keys: ['camino','jornada','paso a paso','avanzar','seguir'],                    cat: 'PATHS'        },
    { keys: ['creación','maravilla','asombro','obra de dios'],                         cat: 'SKY'          },
    { keys: ['bosque','naturaleza','jardín','jardin'],                                  cat: 'FOREST'       },
  ];
  for (const rule of map) {
    if (rule.keys.some(k => txt.includes(k))) {
      const found = VISUAL_ENGINE_FE.find(c => c.cat === rule.cat);
      if (found) return found.queries[Math.floor(Math.random() * found.queries.length)];
    }
  }
  // Fallback biased: 60% naturaleza
  const roll = Math.random();
  let pool;
  if (roll < 0.60) {
    pool = VISUAL_ENGINE_FE.filter(c => ['SUNRISE','MOUNTAINS','FLOWERS','FIELDS','OCEAN','FOREST','PATHS','GOLDEN_HOUR','SKY'].includes(c.cat));
  } else if (roll < 0.90) {
    pool = VISUAL_ENGINE_FE.filter(c => ['JOY','FREEDOM','STRENGTH','PEACE_PERSON','WORSHIP','WALK'].includes(c.cat));
  } else {
    pool = VISUAL_ENGINE_FE.filter(c => ['FAMILY_JOY','MOTHER_CHILD','FAMILY_LOVE'].includes(c.cat));
  }
  const cat = pool[Math.floor(Math.random() * pool.length)];
  return cat.queries[Math.floor(Math.random() * cat.queries.length)];
}

// ── IMAGEN EXCLUSIVA FE — anti-repetición + filtro de luminosidad ─────────────
let _feRecentIds = []; // últimos ~20 IDs usados
async function getImagenFe(query) {
  try {
    const pexUrl = 'https://api.pexels.com/v1/search?query=' + encodeURIComponent(query) + '&per_page=20&orientation=square';
    const data = await new Promise((resolve, reject) => {
      const opts = new URL(pexUrl);
      const r = https.request({ hostname: opts.hostname, path: opts.pathname + opts.search, headers: { Authorization: PEXELS_API_KEY } }, res => {
        let d = ''; res.on('data', c => d += c);
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { reject(e); } });
      });
      r.on('error', reject); r.end();
    });
    const todas = (data.photos || []).filter(p => !_feRecentIds.includes(p.id));
    const pool  = todas.length > 0 ? todas : (data.photos || []);
    if (!pool.length) return null;

    // Filtro de luminosidad: preferir fotos con brightness > 80
    function hexBrightness(hex) {
      if (!hex || hex.length < 6) return 128;
      const h = hex.replace('#','');
      const r = parseInt(h.slice(0,2),16);
      const g = parseInt(h.slice(2,4),16);
      const b = parseInt(h.slice(4,6),16);
      return (r*299 + g*587 + b*114) / 1000;
    }
    const BRIGHT_MIN = 80;
    const luminosas = pool.filter(p => hexBrightness(p.avg_color) > BRIGHT_MIN);
    const candidatos = luminosas.length >= 3 ? luminosas : pool; // fallback si pocas luminosas

    // Tomar top 5 candidatos para variedad
    const top5 = candidatos.slice(0, 5);
    const pick  = top5[Math.floor(Math.random() * top5.length)];

    // Registrar ID usado
    _feRecentIds.push(pick.id);
    if (_feRecentIds.length > 20) _feRecentIds.shift();
    return pick.src.large2x || pick.src.large || pick.src.original;
  } catch(e) { console.error('[Pexels-Fe] Error:', e.message); return null; }
}
// ── TRABAJANDO EN CASA — pilares editoriales ────────────────────────────────
const PILARES_TRABAJANDO = ['EMPRENDIMIENTO', 'INDEPENDENCIA', 'PRODUCTIVIDAD', 'MENTALIDAD', 'ACCION'];
let _trabPilaresRecientes = [];
let _trabRecentIds = [];

function elegirPilarTrabajando() {
  const disponibles = PILARES_TRABAJANDO.filter(p => !_trabPilaresRecientes.includes(p));
  const pool = disponibles.length > 0 ? disponibles : PILARES_TRABAJANDO;
  const pilar = pool[Math.floor(Math.random() * pool.length)];
  _trabPilaresRecientes.push(pilar);
  if (_trabPilaresRecientes.length > 3) _trabPilaresRecientes.shift();
  return pilar;
}

// ── VISUAL ENGINE — distribución: 55% emprendiendo / 20% home office / 15% small biz / 10% lifestyle
const VISUAL_ENGINE_TRABAJANDO = [
  // ── EMPRENDIENDO / ENTREPRENEUR 55% (4 categorías) ──────────────────────
  { cat: 'ENTREPRENEUR',     queries: [
    'woman entrepreneur home bright', 'female entrepreneur laptop sunlight',
    'woman starting business smiling', 'female business owner desk daylight',
    'woman working laptop natural light', 'latina entrepreneur bright office',
    'female entrepreneur confident working', 'woman business idea notebook'
  ]},
  { cat: 'EMPOWERMENT',      queries: [
    'confident woman smiling work', 'successful woman entrepreneur outdoor',
    'woman arms open field', 'happy woman working laptop',
    'woman celebrating achievement', 'confident female professional natural light',
    'woman winner success smile', 'empowered woman working home'
  ]},
  { cat: 'DIGITAL_BUSINESS', queries: [
    'woman smartphone business home', 'female content creator bright room',
    'woman social media laptop window', 'woman online business natural light',
    'female creator working daylight', 'woman video call bright office',
    'woman working phone laptop home', 'female digital entrepreneur'
  ]},
  { cat: 'SMALL_BUSINESS',   queries: [
    'woman small business owner', 'female entrepreneur products table',
    'woman handmade business bright', 'woman packaging orders daylight',
    'female ecommerce seller home', 'woman craft business natural light',
    'woman online seller working', 'female shop owner bright'
  ]},
  // ── HOME OFFICE / PRODUCTIVIDAD 20% (2 categorías) ──────────────────────
  { cat: 'HOME_OFFICE',      queries: [
    'woman working laptop home bright', 'cozy female home office daylight',
    'woman desk laptop coffee morning', 'bright home office woman working',
    'woman home office natural light', 'female remote work bright room',
    'woman organized desk daylight', 'clean home office woman laptop'
  ]},
  { cat: 'PRODUCTIVITY',     queries: [
    'woman writing planner daylight', 'woman planning notebook bright',
    'organized desk woman morning', 'woman taking notes laptop window',
    'woman focused working natural light', 'woman calendar planning bright',
    'woman checklist notebook daylight', 'woman priorities planning home'
  ]},
  // ── LIFESTYLE / LOGROS 10% (2 categorías) ───────────────────────────────
  { cat: 'LIFESTYLE',        queries: [
    'woman coffee laptop morning home', 'woman flexible work bright',
    'woman enjoying home office', 'woman morning routine laptop',
    'woman working cozy bright home', 'woman work life balance',
    'woman laptop morning window', 'woman peaceful working home'
  ]},
  { cat: 'SUCCESS',          queries: [
    'woman celebrating success laptop', 'happy female entrepreneur achievement',
    'woman excited laptop success', 'confident woman work achievement',
    'woman happy working from home', 'female entrepreneur proud moment',
    'woman victory arms raised', 'happy business woman success bright'
  ]},
];

function getQueryTrabajando() {
  // Fallback biased: 55% entrepreneur, 20% home/productivity, 10% lifestyle
  const roll = Math.random();
  let pool;
  if (roll < 0.55) pool = VISUAL_ENGINE_TRABAJANDO.filter(c => ['ENTREPRENEUR','EMPOWERMENT','DIGITAL_BUSINESS','SMALL_BUSINESS'].includes(c.cat));
  else if (roll < 0.75) pool = VISUAL_ENGINE_TRABAJANDO.filter(c => ['HOME_OFFICE','PRODUCTIVITY'].includes(c.cat));
  else pool = VISUAL_ENGINE_TRABAJANDO.filter(c => ['LIFESTYLE','SUCCESS'].includes(c.cat));
  const cat = pool[Math.floor(Math.random() * pool.length)];
  return cat.queries[Math.floor(Math.random() * cat.queries.length)];
}

// Mapeo por PILAR + palabras clave del gancho → categoría visual
function getQueryTrabajandoByContent(pilar, gancho) {
  const txt = ((pilar || '') + ' ' + (gancho || '')).toLowerCase();
  const map = [
    { keys: ['digital','redes','online','internet','celular','teléfono','apps','contenido'],  cat: 'DIGITAL_BUSINESS' },
    { keys: ['producto','empacar','vender','cliente','paquete','tienda','artesanal','manualidad'], cat: 'SMALL_BUSINESS' },
    { keys: ['logro','éxito','celebra','consegui','alcanz','triunf','ganar','primera venta'],  cat: 'SUCCESS'         },
    { keys: ['café','mañana','balance','bienestar','calma','rutina mañana','lifestyle'],       cat: 'LIFESTYLE'       },
    { keys: ['tiempo','organiza','plan','agenda','productiv','prioridad','hábito','enfoque'],  cat: 'PRODUCTIVITY'    },
    { keys: ['hogar','casa','oficina','escritorio','desde casa','espacio','remoto'],           cat: 'HOME_OFFICE'     },    { keys: ['confianza','miedo','dudas','impostor','creencia','creer en','síndrome'],        cat: 'EMPOWERMENT'     },
    { keys: ['empezar','inicio','primer paso','primera vez','comienzo','arrancar','debut'],   cat: 'ENTREPRENEUR'    },
    { keys: ['talento','habilidad','aprender','curso','estudia','conocimiento'],               cat: 'ENTREPRENEUR'    },
    { keys: ['ingreso','dinero','cobrar','precio','valor','independencia','económica'],        cat: 'SMALL_BUSINESS'  },
    { keys: ['mamá','familia','hijo','hija','madre','concilia','mientras duermen'],           cat: 'HOME_OFFICE'     },
    { keys: ['productividad', 'accion', 'acción', 'disciplina', 'hábito', 'constancia'],     cat: 'PRODUCTIVITY'    },
  ];
  for (const rule of map) {
    if (rule.keys.some(k => txt.includes(k))) {
      const found = VISUAL_ENGINE_TRABAJANDO.find(c => c.cat === rule.cat);
      if (found) return found.queries[Math.floor(Math.random() * found.queries.length)];
    }
  }
  return getQueryTrabajando(); // fallback biased
}

// ── IMAGEN EXCLUSIVA TRABAJANDO — Pexels directo, anti-repetición, luminosidad preferida
async function getImagenTrabajando(query) {
  try {
    // Sin orientation=square para mayor pool de calidad — cover crop adapta al 1080x1080
    const pexUrl = 'https://api.pexels.com/v1/search?query=' + encodeURIComponent(query) + '&per_page=20';
    const data = await new Promise((resolve, reject) => {
      const opts = new URL(pexUrl);
      const r = https.request({ hostname: opts.hostname, path: opts.pathname + opts.search, headers: { Authorization: PEXELS_API_KEY } }, res => {
        let d = ''; res.on('data', c => d += c);
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { reject(e); } });
      });
      r.on('error', reject); r.end();
    });
    const todas = (data.photos || []).filter(p => !_trabRecentIds.includes(p.id));
    const pool  = todas.length > 0 ? todas : (data.photos || []);
    if (!pool.length) return null;

    // Preferir fotos luminosas — criterio de calidad, no rígido
    function hexBright(hex) {
      if (!hex || hex.length < 6) return 128;
      const h = hex.replace('#','');
      const r = parseInt(h.slice(0,2),16), g = parseInt(h.slice(2,4),16), b = parseInt(h.slice(4,6),16);
      return (r*299 + g*587 + b*114) / 1000;
    }
    const BRIGHT_MIN = 75;
    const luminosas = pool.filter(p => hexBright(p.avg_color) > BRIGHT_MIN);
    // Si hay al menos 3 luminosas, preferirlas; si no, usar todo el pool
    const candidatos = luminosas.length >= 3 ? luminosas : pool;
    const top5 = candidatos.slice(0, 5);
    const pick = top5[Math.floor(Math.random() * top5.length)];

    _trabRecentIds.push(pick.id);
    if (_trabRecentIds.length > 20) _trabRecentIds.shift();
    return pick.src.large2x || pick.src.large || pick.src.original;
  } catch(e) { console.error('[Pexels-Trab] Error:', e.message); return null; }
}


async function generarCoverFe(branding, afirmacion, hero, versiculo, referencia, imagenBuffer) {
  const canvas = createCanvas(1080, 1080);
  const ctx    = canvas.getContext('2d');
  const AZUL   = '#123B7A';
  const DORADO = branding.colorAccento || '#C9A66B';

  // BASE azul
  ctx.fillStyle = AZUL;
  ctx.fillRect(0, 0, 1080, 1080);

  // FOTO — full canvas 1080×1080, object-fit cover, SIN clip, SIN reducción
  // Maravillas ya no usa Pexels: la imagen llega generada con IA.
  if (!imagenBuffer) { console.error('[CoverFe] Sin imagen IA — cancelando'); return null; }
  {
    try {
      // Igual que Amar Es: cargar la imagen IA desde archivo temporal.
      const _fs = require('fs'), _os = require('os'), _path = require('path');
      const _tmp = _path.join(_os.tmpdir(), 'maravillas_' + Date.now() + '.png');
      try {
        _fs.writeFileSync(_tmp, imagenBuffer);
        const img = await loadImage(_tmp);
        ctx.globalAlpha = 1;
        drawImageCover(ctx, img, 1080, 1080);
        ctx.globalAlpha = 1;
      } finally { try { _fs.unlinkSync(_tmp); } catch (_e) {} }
    } catch(e) { console.error('[CoverFe] imagen IA no se pudo cargar — cancelando:', e.message); return null; }
  }

  // GRADIENTE INFERIOR — localizado solo en zona texto inferior, tono azul-fe
  const gBot = ctx.createLinearGradient(0, 500, 0, 985);
  gBot.addColorStop(0,    'rgba(8,35,82,0.0)');
  gBot.addColorStop(0.35, 'rgba(8,35,82,0.10)');
  gBot.addColorStop(0.70, 'rgba(8,35,82,0.42)');
  gBot.addColorStop(1,    'rgba(8,35,82,0.60)');
  ctx.fillStyle = gBot;
  ctx.fillRect(0, 500, 1080, 485);

  // ── HEADER — encima de la foto, y=0..80 ─────────────────────────────────
  ctx.fillStyle = AZUL;
  ctx.fillRect(0, 0, 1080, 88);
  ctx.fillStyle = DORADO;
  ctx.fillRect(0, 86, 1080, 2);                     // línea dorada inferior

  ctx.textAlign = 'center';
  ctx.shadowBlur = 0;
  const hdrFont = _cormorantLoaded ? 'bold 54px Cormorant' : 'bold 46px Roboto';
  ctx.fillStyle = DORADO;
  ctx.font = hdrFont;
  ctx.fillText('MARAVILLAS DEL REINO', 540, 58);

  // ── AFIRMACIÓN — y ≈ 165–215 ─────────────────────────────────────────────
  // Ajuste vertical: texto corto empieza más abajo para dejar más foto visible
  const totalWords = (afirmacion + ' ' + hero).split(' ').length;
  const startY = totalWords <= 6 ? 230 : totalWords <= 10 ? 200 : 175;
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur  = 14;
  ctx.fillStyle   = '#FFFFFF';
  ctx.font        = 'bold 33px Roboto';
  const aw = afirmacion.toUpperCase().split(' ');
  let al = ''; let ay = startY;
  for (const w of aw) {
    const t = al ? al+' '+w : w;
    if (ctx.measureText(t).width > 940) { ctx.fillText(al, 540, ay); al = w; ay += 40; }
    else al = t;
  }
  if (al) { ctx.fillText(al, 540, ay); ay += 40; }

  // ── HERO — elemento dominante, 65–90 px ──────────────────────────────────
  const heroFace = _cormorantLoaded ? 'Cormorant' : 'Roboto';
  let   heroSz   = _cormorantLoaded ? 88 : 74;
  ctx.fillStyle  = DORADO;
  ctx.font       = `bold ${heroSz}px ${heroFace}`;
  // Reducir si el hero de 1 palabra excede el canvas
  if (ctx.measureText(hero.toUpperCase()).width > 1020) {
    heroSz = Math.max(60, heroSz - 12);
    ctx.font = `bold ${heroSz}px ${heroFace}`;
  }
  const heroLineH = heroSz + 12;
  const hw = hero.toUpperCase().split(' ');
  let hl = ''; let hy = ay + 28;
  for (const w of hw) {
    const t = hl ? hl+' '+w : w;
    if (ctx.measureText(t).width > 990) { ctx.fillText(hl, 540, hy); hl = w; hy += heroLineH; }
    else hl = t;
  }
  if (hl) { ctx.fillText(hl, 540, hy); hy += heroLineH; }

  // ── SEPARADOR — y ≈ 450–490 ──────────────────────────────────────────────
  ctx.shadowBlur = 0;
  const sepY = Math.max(Math.min(hy + 22, 490), 410);
  const lineW = 1080 * 0.68;
  ctx.strokeStyle = DORADO;
  ctx.lineWidth   = 1.5;
  ctx.beginPath();
  ctx.moveTo((1080 - lineW) / 2, sepY);
  ctx.lineTo((1080 + lineW) / 2, sepY);
  ctx.stroke();

  // ── VERSÍCULO — y ≈ 590–720, 30 px, legible ──────────────────────────────
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur  = 10;
  ctx.fillStyle   = 'rgba(255,255,255,0.97)';
  ctx.font        = 'italic 38px Roboto';
  const vText  = '“' + versiculo + '”';
  const vwords = vText.split(' '); let vl = ''; let vy = Math.max(sepY + 105, 595);
  for (const w of vwords) {
    const t = vl ? vl+' '+w : w;
    if (ctx.measureText(t).width > 880) { ctx.fillText(vl, 540, vy); vl = w; vy += 44; }
    else vl = t;
  }
  if (vl) { ctx.fillText(vl, 540, vy); vy += 44; }

  // ── REFERENCIA — y ≈ 880–930 ─────────────────────────────────────────────
  ctx.fillStyle = DORADO;
  ctx.font      = 'bold 32px Roboto';
  const refY = Math.max(Math.min(vy + 44, 930), 850);
  ctx.fillText('— ' + referencia + ' —', 540, refY);

  ctx.shadowBlur = 0;

  // ── FOOTER — encima de la foto, y=985..1080 ──────────────────────────────
  ctx.fillStyle = AZUL;
  ctx.fillRect(0, 985, 1080, 95);
  ctx.fillStyle = DORADO;
  ctx.fillRect(0, 985, 1080, 2);                    // línea dorada superior

  ctx.fillStyle = DORADO;
  ctx.font      = 'bold 22px Roboto';
  ctx.fillText(branding.footerLinea1 || 'Comunidad de Fe Maravillas Del Reino · Dallas, TX', 540, 1020);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font      = '18px Roboto';
  ctx.fillText(branding.footerLinea2 || '@MaravillaDelReino', 540, 1050);

  // ── VALIDACIÓN ─────────────────────────────────────────────────────────────
  const comp = { photoWidth:1080, heroFontSize:heroSz, verseFontSize:38, noLateralMargins:true };
  console.log('[CoverFe] Composición:', JSON.stringify(comp));
  if (comp.heroFontSize < 60 || comp.verseFontSize < 26) {
    console.error('[CoverFe] FALLA validación — abortando'); return null;
  }

  return canvas.toBuffer('image/png');
}
// ── AMAZON CREATORS API — FANCY BY ROXETTE ────────────────────────────────
// Función EXCLUSIVA de Fancy — NO compartida con otras páginas
// SDK oficial: @amzn/creatorsapi-nodejs-sdk v1.3.0 (OAuth 2.0 / LWA)
// Variables Railway: AMAZON_CREATORS_CREDENTIAL_ID, AMAZON_CREATORS_CREDENTIAL_SECRET,
//                    AMAZON_CREATORS_CREDENTIAL_VERSION, AMAZON_TAG
// NO publicar — solo obtener producto real y loggear

function crearClienteAmazonFancy() {
  const credentialId      = process.env.AMAZON_CREATORS_CREDENTIAL_ID;
  const credentialSecret  = process.env.AMAZON_CREATORS_CREDENTIAL_SECRET;
  const credentialVersion = process.env.AMAZON_CREATORS_CREDENTIAL_VERSION;

  if (!credentialId || !credentialSecret || !credentialVersion) {
    throw new Error('Faltan variables Railway: AMAZON_CREATORS_CREDENTIAL_ID / SECRET / VERSION');
  }

  const { ApiClient, DefaultApi } = require('@amzn/creatorsapi-nodejs-sdk');
  const apiClient = new ApiClient();
  apiClient.credentialId = credentialId;
  apiClient.credentialSecret = credentialSecret;
  apiClient.version = credentialVersion;
  return new DefaultApi(apiClient);
}

function normalizarProductoAmazonFancy(item) {
  if (!item) return null;
  const title = item.itemInfo && item.itemInfo.title && item.itemInfo.title.displayValue;
  const image = item.images && item.images.primary &&
    (item.images.primary.large || item.images.primary.medium);
  if (!item.asin || !title || !item.detailPageURL || !image || !image.url) return null;

  const listing = item.offersV2 && item.offersV2.listings && item.offersV2.listings[0];
  const money = listing && listing.price && listing.price.money;
  const availability = listing && listing.availability;
  const reviews = item.customerReviews;

  return {
    asin: String(item.asin).toUpperCase(),
    title,
    image: image.url,
    price: money && money.displayAmount || null,
    priceAmount: money && Number.isFinite(Number(money.amount)) ? Number(money.amount) : null,
    currency: money && money.currency || null,
    availability: availability && (availability.message || availability.type) || null,
    rating: reviews && reviews.starRating && Number.isFinite(Number(reviews.starRating.value))
      ? Number(reviews.starRating.value) : null,
    reviewCount: reviews && Number.isInteger(Number(reviews.count)) ? Number(reviews.count) : null,
    detailPageURL: item.detailPageURL
  };
}

async function buscarProductosAmazonFancy(searchTerm, itemCount = 5) {
  const partnerTag = process.env.AMAZON_TAG || 'clarasala0a-20';
  const { SearchItemsRequestContent } = require('@amzn/creatorsapi-nodejs-sdk');
  const api = crearClienteAmazonFancy();
  const req = new SearchItemsRequestContent(partnerTag);
  req.keywords = searchTerm;
  req.searchIndex = 'All';
  req.itemCount = Math.max(1, Math.min(Number(itemCount) || 5, 10));
  req.resources = [
    'images.primary.large',
    'images.primary.medium',
    'itemInfo.title',
    'offersV2.listings.price',
    'offersV2.listings.availability',
    'customerReviews.count',
    'customerReviews.starRating'
  ];

  const response = await api.searchItems('www.amazon.com', req);
  const items = response && response.searchResult && response.searchResult.items;
  return (Array.isArray(items) ? items : [])
    .map(normalizarProductoAmazonFancy)
    .filter(Boolean);
}

async function getAmazonProductFancy(searchTerm) {
  try {
    const productos = await buscarProductosAmazonFancy(searchTerm, 5);
    if (!productos.length) {
      console.error('[AmazonFancy] NoProductsFound para:', searchTerm);
      return null;
    }
    return productos[0];
  } catch (e) {
    // Loggear error de API sin exponer credenciales
    const errType   = (e.status ? 'HTTP ' + e.status : '') || '';
    const errReason = (e.body && (e.body.message || e.body.type)) || e.message || 'unknown';
    if (e.status === 403) {
      console.error("[AmazonFancy] AssociateNotEligible — cuenta pendiente de habilitación Creators API");
    } else {
      console.error("[AmazonFancy] ❌ Error API:", errType, errReason);
    }
    return null;
  }
}

const FANCY_CATALOG_CATEGORIES = new Set(['STYLE', 'BEAUTY', 'HOME', 'TECH']);
const FANCY_CATALOG_STATUSES = new Set(['active', 'out_of_stock', 'discarded', 'pending']);

function validarProductoCatalogoFancy(producto, metadata = {}) {
  const asin = String(producto && producto.asin || '').trim().toUpperCase();
  const title = String(producto && producto.title || '').trim();
  const detailUrl = String(producto && producto.detailPageURL || '').trim();
  const category = String(metadata.category || '').trim().toUpperCase();
  const status = String(metadata.status || 'active').trim().toLowerCase();

  if (!/^[A-Z0-9]{10}$/.test(asin)) throw new Error('ASIN inválido para catálogo Fancy');
  if (!title) throw new Error('Título faltante para catálogo Fancy');
  if (!/^https:\/\/(www\.)?amazon\.com\//i.test(detailUrl)) {
    throw new Error('URL de producto Amazon inválida');
  }
  if (!FANCY_CATALOG_CATEGORIES.has(category)) throw new Error('Categoría Fancy inválida');
  if (!FANCY_CATALOG_STATUSES.has(status)) throw new Error('Estado Fancy inválido');

  return { asin, title, detailUrl, category, status };
}

// Preparado para la fase de importación. No se llama desde el scheduler ni
// desde ninguna ruta pública mientras Creators API no esté habilitada.
async function guardarProductoCatalogoFancy(producto, metadata = {}) {
  const validado = validarProductoCatalogoFancy(producto, metadata);
  const priceAmount = metadata.priceAmount == null ? null : Number(metadata.priceAmount);
  const rating = metadata.rating == null ? null : Number(metadata.rating);
  const reviewCount = metadata.reviewCount == null ? null : Number(metadata.reviewCount);
  const commissionRate = metadata.commissionRate == null ? null : Number(metadata.commissionRate);
  const commissionEstimate = metadata.commissionEstimate == null ? null : Number(metadata.commissionEstimate);

  const result = await pool.query(`
    INSERT INTO fancy_product_catalog (
      asin, title, category, detail_url, image_url,
      price_display, price_amount, currency, rating, review_count,
      availability, commission_rate, commission_estimate, source_keyword,
      status, price_fetched_at, last_verified_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9, $10,
      $11, $12, $13, $14,
      $15, $16, NOW(), NOW()
    )
    ON CONFLICT (asin) DO UPDATE SET
      title = EXCLUDED.title,
      category = EXCLUDED.category,
      detail_url = EXCLUDED.detail_url,
      image_url = EXCLUDED.image_url,
      price_display = EXCLUDED.price_display,
      price_amount = EXCLUDED.price_amount,
      currency = EXCLUDED.currency,
      rating = EXCLUDED.rating,
      review_count = EXCLUDED.review_count,
      availability = EXCLUDED.availability,
      commission_rate = EXCLUDED.commission_rate,
      commission_estimate = EXCLUDED.commission_estimate,
      source_keyword = EXCLUDED.source_keyword,
      status = EXCLUDED.status,
      price_fetched_at = EXCLUDED.price_fetched_at,
      last_verified_at = NOW(),
      updated_at = NOW()
    RETURNING id, asin, category, status, created_at, updated_at
  `, [
    validado.asin,
    validado.title,
    validado.category,
    validado.detailUrl,
    producto.image || null,
    producto.price || null,
    Number.isFinite(priceAmount) ? priceAmount : null,
    metadata.currency || null,
    Number.isFinite(rating) ? rating : null,
    Number.isInteger(reviewCount) ? reviewCount : null,
    metadata.availability || null,
    Number.isFinite(commissionRate) ? commissionRate : null,
    Number.isFinite(commissionEstimate) ? commissionEstimate : null,
    metadata.sourceKeyword || null,
    validado.status,
    producto.price ? new Date() : null
  ]);

  return result.rows[0];
}

async function obtenerResumenCatalogoFancy() {
  const [totales, categorias, estados] = await Promise.all([
    pool.query(`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'active')::int AS active,
             MAX(last_verified_at) AS last_verified_at
      FROM fancy_product_catalog
    `),
    pool.query(`
      SELECT category, COUNT(*)::int AS products
      FROM fancy_product_catalog
      GROUP BY category
      ORDER BY category
    `),
    pool.query(`
      SELECT status, COUNT(*)::int AS products
      FROM fancy_product_catalog
      GROUP BY status
      ORDER BY status
    `)
  ]);

  return {
    total: totales.rows[0].total,
    active: totales.rows[0].active,
    lastVerifiedAt: totales.rows[0].last_verified_at,
    byCategory: categorias.rows,
    byStatus: estados.rows
  };
}

const FANCY_CATALOG_SEARCH_PLAN = Object.freeze([
  { category: 'STYLE',  keyword: 'women fashion accessories elegant everyday' },
  { category: 'BEAUTY', keyword: 'women skincare makeup beauty essentials' },
  { category: 'HOME',   keyword: 'home organization decor practical essentials' },
  { category: 'TECH',   keyword: 'tech accessories productivity lifestyle gadgets' }
]);

function clasificarErrorAmazonFancy(error) {
  if (error && error.status === 403) return 'AssociateNotEligible';
  if (error && error.status === 401) return 'InvalidCredentials';
  return 'AmazonApiUnavailable';
}

async function prepararVistaPreviaCatalogoFancy() {
  const seenAsins = new Set();
  const categories = [];

  for (const plan of FANCY_CATALOG_SEARCH_PLAN) {
    try {
      const candidatos = await buscarProductosAmazonFancy(plan.keyword, 10);
      const products = [];
      for (const producto of candidatos) {
        if (seenAsins.has(producto.asin)) continue;
        seenAsins.add(producto.asin);
        products.push(producto);
        if (products.length === 5) break;
      }
      categories.push({
        category: plan.category,
        keyword: plan.keyword,
        requested: 5,
        found: products.length,
        products
      });
    } catch (error) {
      return {
        ok: false,
        eligible: false,
        error: clasificarErrorAmazonFancy(error),
        categories,
        total: categories.reduce((sum, item) => sum + item.found, 0)
      };
    }
  }

  return {
    ok: true,
    eligible: true,
    categories,
    total: categories.reduce((sum, item) => sum + item.found, 0)
  };
}

// Importador interno preparado para la fase autorizada. No tiene ruta HTTP y
// no se ejecuta desde el scheduler: requiere una vista previa aprobada.
async function importarVistaPreviaCatalogoFancy(preview) {
  if (!preview || preview.ok !== true || preview.total < 1) {
    throw new Error('Vista previa válida requerida para importar catálogo Fancy');
  }
  const imported = [];
  for (const group of preview.categories) {
    for (const product of group.products) {
      imported.push(await guardarProductoCatalogoFancy(product, {
        category: group.category,
        priceAmount: product.priceAmount,
        currency: product.currency,
        rating: product.rating,
        reviewCount: product.reviewCount,
        availability: product.availability,
        sourceKeyword: group.keyword,
        status: 'pending'
      }));
    }
  }
  return imported;
}

async function generarCoverFancy(branding, titular, subtitulo, imagenBuffer) {
  const canvas = createCanvas(1080, 1080);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = branding.colorBarra || '#2C1A2E'; ctx.fillRect(0, 0, 1080, 1080);
  if (imagenBuffer) {
    try {
      const img = await loadImage(imagenBuffer); ctx.globalAlpha = 0.4; ctx.drawImage(img, 0, 0, 1080, 1080); ctx.globalAlpha = 1;
    } catch(e) {}
  }
  const grad = ctx.createLinearGradient(0, 0, 0, 1080);
  grad.addColorStop(0, 'rgba(44,26,46,0.35)'); grad.addColorStop(0.5, 'rgba(44,26,46,0.6)'); grad.addColorStop(1, 'rgba(44,26,46,0.95)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, 1080, 1080);
  ctx.fillStyle = branding.colorAccento || '#E8C5B0'; ctx.fillRect(0, 0, 1080, 5);
  ctx.font = 'bold 19px Roboto'; ctx.textAlign = 'center';
  ctx.fillText(branding.subtituloMarca || 'BOUTIQUE \u00b7 DALLAS TX', 540, 52);
  ctx.font = 'bold 40px Roboto'; ctx.fillText(branding.nombreMarca || 'FANCY BY ROXETTE', 540, 100);
  ctx.fillStyle = 'rgba(232,197,176,0.35)'; ctx.fillRect(80, 115, 920, 1);
  ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 86px Roboto';
  const tw = titular.toUpperCase().split(' '); let tl = ''; let ty = 550;  for (const w of tw) { const t = tl ? tl+' '+w : w; if (ctx.measureText(t).width > 900) { ctx.fillText(tl, 540, ty); tl = w; ty += 98; } else tl = t; }
  if (tl) ctx.fillText(tl, 540, ty);
  if (subtitulo) { ctx.fillStyle = branding.colorAccento || '#E8C5B0'; ctx.font = 'italic 30px Roboto'; ctx.fillText(subtitulo, 540, ty + 52); }
  ctx.fillStyle = branding.colorAccento || '#E8C5B0'; ctx.fillRect(0, 1073, 1080, 5);
  ctx.fillStyle = 'rgba(249,240,232,0.65)'; ctx.font = '17px Roboto';
  ctx.fillText(branding.footerLinea1 || 'Fancy by Roxette \u00b7 Dallas, TX', 540, 1051);
  return canvas.toBuffer('image/png');
}

// ── VISUAL ENGINE V2 — Fancy by Roxette ─────────────────────────────────────────────
// generarCoverFancyV2: renderer experimental INDEPENDIENTE de generarCoverFancy()
// Layout LIFESTYLE_HERO: zona editorial izquierda | zona visual derecha (fotografía protagonista)
// NO modifica ni llama ninguna función de producción existente.
async function generarCoverFancyV2({ branding, visualLabel, titular, microtexto, imagenBuffer, layout, fuchsiaWord }) {
  const canvas = createCanvas(1080, 1080);
  const ctx    = canvas.getContext('2d');

  const CREAM   = '#FFF8F1';
  const FUCHSIA = '#D50067';
  const YELLOW  = '#FFD52A';
  const BLACK   = '#111111';
  const GRAY    = '#555555';

  // Geometría LIFESTYLE_HERO — Iteración 2
  const LEFT_SOLID  = 490;
  const LEFT_FADE   = 590;
  const MARGIN_L    = 60;
  const EDITORIAL_W = LEFT_SOLID - MARGIN_L - 30;   // ≈400px

  // ── CAPA 1: FOTOGRAFÍA FULL CANVAS ──────────────────────────────────────
  let photoLoaded = false;
  if (imagenBuffer) {
    try {
      const img = await loadImage(imagenBuffer);
      drawImageCover(ctx, img, 1080, 1080);
      photoLoaded = true;
    } catch (e) {
      console.log('[ FancyV2 ] Error cargando imagenBuffer:', e.message);
    }
  }
  if (!photoLoaded) {
    console.log('[ FancyV2 ] Pexels image unavailable — rendering fallback');
    ctx.fillStyle = CREAM;
    ctx.fillRect(0, 0, 1080, 1080);
  }

  // ── CAPA 2: PANEL CREMA + GRADIENTE HORIZONTAL ──────────────────────────
  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, LEFT_SOLID, 1080);
  const leftGrad = ctx.createLinearGradient(LEFT_SOLID, 0, LEFT_FADE, 0);
  leftGrad.addColorStop(0, 'rgba(255,248,241,1)');
  leftGrad.addColorStop(1, 'rgba(255,248,241,0)');
  ctx.fillStyle = leftGrad;
  ctx.fillRect(LEFT_SOLID, 0, LEFT_FADE - LEFT_SOLID, 1080);

  // ── CAPA 3: BRANDING ─────────────────────────────────────────────────────
  ctx.textAlign = 'left';
  ctx.font      = 'bold 42px Roboto';
  ctx.fillStyle = BLACK;
  ctx.fillText('FANCY', MARGIN_L, 108);
  ctx.fillStyle = FUCHSIA;
  ctx.fillRect(MARGIN_L, 116, 210, 3);
  ctx.font      = '15px Roboto';
  ctx.fillStyle = GRAY;
  ctx.fillText('by ROXETTE', MARGIN_L, 142);

  // ── CAPA 4: VISUAL LABEL ─────────────────────────────────────────────────
  const label  = (visualLabel || 'STYLE IT').toUpperCase();
  ctx.font     = 'bold 19px Roboto';
  const labelW = ctx.measureText(label).width + 30;
  const labelH = 50;
  const labelY = 210;
  ctx.fillStyle = YELLOW;
  ctx.fillRect(MARGIN_L, labelY, labelW, labelH);
  ctx.fillStyle = BLACK;
  ctx.fillText(label, MARGIN_L + 15, labelY + 34);

  // ── CAPA 5: TITULAR — fuente adaptativa + wrapping equilibrado ───────────
  const titWords = (titular || '').toUpperCase().split(' ');

  function wrapTitular(size) {
    ctx.font = `bold ${size}px Roboto`;
    const lines = []; let curr = '';
    for (let i = 0; i < titWords.length; i++) {
      if (lines.length >= 2) {
        curr = curr ? `${curr} ${titWords[i]}` : titWords[i]; continue;
      }
      const test = curr ? `${curr} ${titWords[i]}` : titWords[i];
      if (ctx.measureText(test).width > EDITORIAL_W && curr) {
        const isOrphan = !curr.includes(' ') && curr.length <= 3;
        if (isOrphan) {
          const withNext = `${curr} ${titWords[i]}`;
          if (ctx.measureText(withNext).width <= EDITORIAL_W * 1.05) {
            curr = withNext; continue;
          }
        }
        lines.push(curr); curr = titWords[i];
      } else { curr = test; }
    }
    if (curr) lines.push(curr);
    return lines;
  }

  // Adaptativo: 78px → 54px safety fallback (rango normal 60–78px)
  let titFontSize = 78;
  let titLines = wrapTitular(titFontSize);
  while (titFontSize > 54 && titLines.some(l => ctx.measureText(l).width > EDITORIAL_W)) {
    titFontSize -= 2;
    titLines = wrapTitular(titFontSize);
  }
  ctx.font = `bold ${titFontSize}px Roboto`;

  // Acento fuchsia en palabra específica (default: segunda palabra del titular)
  const accentWord = (fuchsiaWord || titWords[1] || '').toUpperCase();

  const TIT_START_Y = 310;
  const TIT_LINE_H  = Math.round(titFontSize * 1.18);
  titLines.slice(0, 3).forEach((line, i) => {
    const lineWords = line.split(' ');
    if (lineWords.includes(accentWord)) {
      let x = MARGIN_L;
      lineWords.forEach(w => {
        ctx.fillStyle = (w === accentWord) ? FUCHSIA : BLACK;
        ctx.fillText(w, x, TIT_START_Y + i * TIT_LINE_H);
        x += ctx.measureText(w + ' ').width;
      });
    } else {
      ctx.fillStyle = BLACK;
      ctx.fillText(line, MARGIN_L, TIT_START_Y + i * TIT_LINE_H);
    }
  });

  const titEndY = TIT_START_Y + Math.min(titLines.length, 3) * TIT_LINE_H;

  // ── CAPA 6: MICROTEXT ────────────────────────────────────────────────────
  var microEndY = headEndY;
  if (microtext) {
    const MICRO_Y = headEndY + 22;
    const MICRO_W = EDITORIAL_W;
    const MICRO_MAX_LINES = 3;
    const MICRO_LH = 34;
    const microFamily = _cormorantLoaded ? 'FancyCormorant' : (_playfairLoaded ? 'FancyPlayfair' : 'Roboto');
    ctx.font = '28px ' + microFamily;
    ctx.fillStyle = DARK;
    ctx.textAlign = 'left';

    function wrapMicroToWidth(text, maxWidth, maxLines) {
      var words = String(text || '').trim().split(/\s+/).filter(Boolean);
      var lines = [];
      var current = '';
      for (var i = 0; i < words.length; i++) {
        var candidate = current ? current + ' ' + words[i] : words[i];
        if (ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
          continue;
        }
        if (current) lines.push(current);
        current = words[i];
        if (lines.length === maxLines) break;
      }
      if (current && lines.length < maxLines) lines.push(current);

      // Si quedó texto fuera, cerrar la última línea con elipsis sin exceder el ancho.
      var consumed = lines.join(' ').split(/\s+/).filter(Boolean).length;
      if (consumed < words.length && lines.length) {
        var last = lines.length - 1;
        var ellipsis = lines[last] + '…';
        while (ctx.measureText(ellipsis).width > maxWidth && lines[last].length > 1) {
          lines[last] = lines[last].slice(0, -1).trimEnd();
          ellipsis = lines[last] + '…';
        }
        lines[last] = ellipsis;
      }
      return lines;
    }

    var mLines = wrapMicroToWidth(microtext, MICRO_W, MICRO_MAX_LINES);
    mLines.forEach(function(line, i) {
      ctx.fillText(line, MARGIN, MICRO_Y + i * MICRO_LH);
    });
    microEndY = MICRO_Y + mLines.length * MICRO_LH;
  }

  // ── CAPA 7: ACENTO FUCHSIA ───────────────────────────────────────────────
  const decoY = titEndY + (renderedMicroLines > 0
    ? MICRO_GAP + renderedMicroLines * MICRO_LINE_H + 16
    : 32);
  if (decoY < 980) {
    ctx.fillStyle = FUCHSIA;
    ctx.fillRect(MARGIN_L, decoY, 68, 3);
  }

  return canvas.toBuffer('image/png');
}


// ── FANCY VISUAL ENGINE — Escena AI ─────────────────────────────────────────────────────
// generarEscenaFancyAI: genera la escena fotográfica base vía GPT-Image.
// COMPLETAMENTE AISLADA — no llama ni modifica ninguna función de producción existente.
// No usa Pexels. No usa getImagenFancy(). No crashea en fallo — devuelve null.

// ── BRAND RENDERER V3 ────────────────────────────────────────────────────────
// Renderer editorial puro. Recibe foto base + metadatos. Devuelve PNG 1080x1080.
// NO genera imagenes. NO llama OpenAI. NO Facebook. NO Commerce Engine.
// COMPLETAMENTE AISLADA — no modifica ninguna funcion de produccion existente.
// Logo: carga asset /assets/fancy/brand/fancy-logo.png si existe.
//       Si no existe, usa fallback tipografico — reemplazar cuando este el asset.
async function generarCoverFancyV3({
  imageBuffer,
  visualLabel,
  headline,
  microtext,
  composition
}) {
  composition = composition || 'SUBJECT_RIGHT_NEGATIVE_LEFT';

  const _path    = require('path');
  const _fs      = require('fs');
  const canvas   = createCanvas(1080, 1080);
  const ctx      = canvas.getContext('2d');

  const CREAM   = '#FFF8F1';
  const FUCHSIA = '#D50067';
  const YELLOW  = '#FFD52A';
  const BLACK   = '#111111';
  const DARK    = '#444444';
  const MARGIN  = 60;

  // ── CAPA 1: FOTOGRAFIA FULL CANVAS ──────────────────────────────────────
  // PHOTO FIRST — la foto domina el 100% del canvas, sin recortes.
  if (imageBuffer) {
    try {
      const img = await loadImage(imageBuffer);
      drawImageCover(ctx, img, 1080, 1080);
    } catch (e) {
      console.log('[ BrandV3 ] Error cargando imageBuffer:', e.message);
      ctx.fillStyle = CREAM;
      ctx.fillRect(0, 0, 1080, 1080);
    }
  } else {
    ctx.fillStyle = CREAM;
    ctx.fillRect(0, 0, 1080, 1080);
  }

  // ── CAPA 2: DEGRADADO CREMA LOCALIZADO — NO panel solido ────────────────
  // Ocupa ~39% del canvas con fade progresivo. Foto visible desde el primer tercio.
  // DIFERENCIA CLAVE vs V2: V2 usaba fillRect solido hasta x=490. V3 es degradado suave.
  const GRAD_END  = 460;
  const softGrad  = ctx.createLinearGradient(0, 0, GRAD_END, 0);
  softGrad.addColorStop(0,          'rgba(255,248,241,0.75)');
  softGrad.addColorStop(260 / 460,  'rgba(255,248,241,0.40)');
  softGrad.addColorStop(400 / 460,  'rgba(255,248,241,0.10)');
  softGrad.addColorStop(1,          'rgba(255,248,241,0)');
  ctx.fillStyle = softGrad;
  ctx.fillRect(0, 0, GRAD_END, 1080);

  // ── CAPA 3: LOGO OFICIAL o FALLBACK TIPOGRAFICO ──────────────────────────
  const _logoPath = _path.join(__dirname, 'assets', 'fancy', 'brand', 'fancy-logo.png');
  let logoRendered = false;
  let logoBottomY  = MARGIN + 20;

  if (_fs.existsSync(_logoPath)) {
    try {
      const logoBuf  = _fs.readFileSync(_logoPath);
      const logoImg  = await loadImage(logoBuf);
      const logoMaxW = 440;
      const logoScale = Math.min(logoMaxW / logoImg.width, 1);
      const logoW    = Math.round(logoImg.width  * logoScale);
      const logoH    = Math.round(logoImg.height * logoScale);
      ctx.drawImage(logoImg, MARGIN, MARGIN, logoW, logoH);
      logoBottomY  = MARGIN + logoH + 14;
      logoRendered = true;
      console.log('[ BrandV3 ] Logo asset cargado OK (' + logoW + 'x' + logoH + ')');
    } catch (e) {
      console.log('[ BrandV3 ] Error cargando logo asset:', e.message);
    }
  }

  if (!logoRendered) {
    // FALLBACK TIPOGRAFICO — reemplazar cuando exista assets/fancy/brand/fancy-logo.png
    ctx.textAlign = 'left';
    ctx.shadowColor = 'rgba(255,255,255,0.5)';
    ctx.shadowBlur  = 4;
    ctx.font        = 'bold 38px Roboto';
    ctx.fillStyle   = BLACK;
    ctx.fillText('FANCY♥', MARGIN, MARGIN + 44);
    ctx.font        = '14px Roboto';
    ctx.fillStyle   = '#666666';
    ctx.fillText('by ROXETTE', MARGIN, MARGIN + 64);
    ctx.shadowBlur  = 0;
    logoBottomY     = MARGIN + 82;
  }

  // ── CAPA 4: VISUAL LABEL — bloque amarillo pequeno ───────────────────────
  const label   = (visualLabel || 'STYLE IT').toUpperCase();
  ctx.font      = '17px ' + (_montserratLoaded ? 'FancyMontserrat' : 'Roboto');
  ctx.textAlign = 'left';
  const labelW  = ctx.measureText(label).width + 22;
  const labelH  = 34;
  const labelY  = logoBottomY + 26;
  ctx.fillStyle = YELLOW;
  ctx.fillRect(MARGIN, labelY, labelW, labelH);
  ctx.fillStyle = BLACK;
  ctx.fillText(label, MARGIN + 11, labelY + 23);

  // ── CAPA 5: HEADLINE ─────────────────────────────────────────────────────
  const EDITORIAL_W = 340;
  const headWords   = (headline || '').toUpperCase().split(' ');

  function wrapHead(size) {
    ctx.font = size + 'px ' + (_playfairLoaded ? 'FancyPlayfair' : (_cormorantLoaded ? 'FancyCormorant' : (_montserratLoaded ? 'FancyMontserrat' : 'Roboto')));
    var lines = []; var curr = '';
    for (var i = 0; i < headWords.length; i++) {
      var test = curr ? curr + ' ' + headWords[i] : headWords[i];
      if (ctx.measureText(test).width > EDITORIAL_W && curr) {
        lines.push(curr); curr = headWords[i];
      } else { curr = test; }
    }
    if (curr) lines.push(curr);
    return lines;
  }

  // Premium Typography v1 — headline editorial de moda, con mayor presencia.
  var headSize  = 78;
  var headLines = wrapHead(headSize);
  while (headSize > 48 && (headLines.length > 4 || headLines.some(function(l) { return ctx.measureText(l).width > EDITORIAL_W; }))) {
    headSize -= 2;
    headLines = wrapHead(headSize);
  }
  ctx.font = headSize + 'px ' + (_playfairLoaded ? 'FancyPlayfair' : (_cormorantLoaded ? 'FancyCormorant' : (_montserratLoaded ? 'FancyMontserrat' : 'Roboto')));

  // Primera palabra larga (> 3 chars) va en fuchsia
  var accentWord = '';
  for (var ai = 0; ai < headWords.length; ai++) {
    if (headWords[ai].length > 3) { accentWord = headWords[ai]; break; }
  }
  if (!accentWord && headWords.length > 0) accentWord = headWords[0];

  const HEAD_Y  = labelY + labelH + 64;
  const HEAD_LH = Math.round(headSize * 1.15);

  headLines.slice(0, 4).forEach(function(line, i) {
    var lineWords = line.split(' ');
    var hasAccent = lineWords.indexOf(accentWord) !== -1;
    if (hasAccent) {
      var x = MARGIN;
      lineWords.forEach(function(w) {
        ctx.fillStyle   = (w === accentWord) ? FUCHSIA : BLACK;
        ctx.shadowColor = 'rgba(255,255,255,0.55)';
        ctx.shadowBlur  = 5;
        ctx.fillText(w, x, HEAD_Y + i * HEAD_LH);
        ctx.shadowBlur  = 0;
        x += ctx.measureText(w + ' ').width;
      });
    } else {
      ctx.fillStyle   = BLACK;
      ctx.shadowColor = 'rgba(255,255,255,0.55)';
      ctx.shadowBlur  = 5;
      ctx.fillText(line, MARGIN, HEAD_Y + i * HEAD_LH);
      ctx.shadowBlur  = 0;
    }
  });

  const headEndY = HEAD_Y + Math.min(headLines.length, 4) * HEAD_LH;

  // ── CAPA 6: MICROTEXT — Fancy Premium v1.5 ───────────────────────────────
  var microEndY = headEndY;
  if (microtext) {
    const MICRO_Y = headEndY + 28;
    const MICRO_W = 330;
    const MICRO_MAX_LINES = 3;
    const MICRO_LH = 34;
    const MICRO_SIZE = 28;
    const microFamily = _cormorantLoaded ? 'FancyCormorant' : (_playfairLoaded ? 'FancyPlayfair' : 'Roboto');
    const microFont = MICRO_SIZE + 'px ' + microFamily;
    ctx.fillStyle = '#333333';
    ctx.textAlign = 'left';
    ctx.shadowColor = 'rgba(255,248,241,0.72)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;

    function measureMicro(text) {
      ctx.font = microFont;
      return ctx.measureText(text).width;
    }

    function wrapMicroToWidth(text, maxWidth, maxLines) {
      var words = String(text || '').trim().split(/\s+/).filter(Boolean);
      var lines = [];
      var current = '';
      var index = 0;
      while (index < words.length && lines.length < maxLines) {
        var word = words[index];
        var candidate = current ? current + ' ' + word : word;
        if (measureMicro(candidate) <= maxWidth) {
          current = candidate;
          index++;
          continue;
        }
        if (current) {
          lines.push(current);
          current = '';
          continue;
        }
        var clipped = word;
        while (clipped.length > 1 && measureMicro(clipped + '…') > maxWidth) clipped = clipped.slice(0, -1);
        lines.push(clipped + (clipped !== word ? '…' : ''));
        index++;
      }
      if (current && lines.length < maxLines) lines.push(current);
      if (index < words.length && lines.length) {
        var last = lines.length - 1;
        var base = lines[last].replace(/…$/, '');
        while (base.length > 1 && measureMicro(base + '…') > maxWidth) base = base.slice(0, -1).trimEnd();
        lines[last] = base + '…';
      }
      return lines;
    }

    var mLines = wrapMicroToWidth(microtext, MICRO_W, MICRO_MAX_LINES);
    mLines.forEach(function(line, i) {
      ctx.font = microFont;
      ctx.fillText(line, MARGIN, MICRO_Y + i * MICRO_LH);
    });
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    microEndY = MICRO_Y + mLines.length * MICRO_LH;
  }

  // ── CAPA 7: ACENTO FUCHSIA ───────────────────────────────────────────────
  const accentY = microEndY + 18;
  if (accentY < 1000) {
    ctx.fillStyle = FUCHSIA;
    ctx.fillRect(MARGIN, accentY, 52, 3);
  }

  return canvas.toBuffer('image/png');
}


function getFancySceneContext({ category, visualFamily, editorialType, intention, searchTerm, primaryObject }) {
  const text = [
    category || '',
    visualFamily || '',
    editorialType || '',
    intention || '',
    searchTerm || '',
    primaryObject || ''
  ].join(' ').toLowerCase();

  // CONTEXT COHERENCE: the visual scene must make literal sense for the editorial promise.
  // A Home/organization story must happen inside a home, not on a street.
  const isHome = /\b(home|hogar|organization|organizacion|organización|storage|almacenamiento|orden|organizer|organizador|closet|cl[oó]set|kitchen|cocina|bathroom|ba[nñ]o|bedroom|dormitorio|decor|decoraci[oó]n|shelf|estante|cleaning|limpieza)\b/.test(text);
  const isBeauty = /\b(beauty|belleza|makeup|maquillaje|skincare|skin|piel|cosmetic|cosm[eé]tic|mascara|lash|micellar|desmaquill)\b/.test(text);
  const isWellness = /\b(wellness|bienestar|self[- ]?care|autocuidado|relax|relaj|massage|masaje|fitness|sleep|sue[nñ]o|mindfulness|diffuser|difusor)\b/.test(text);
  const isTravel = /\b(travel|viaje|airport|aeropuerto|luggage|equipaje|hotel|trip|viajando)\b/.test(text);
  const isHomeOffice = /\b(home office|oficina en casa|desk|escritorio|work from home|trabajando en casa)\b/.test(text);

  if (isHome && !isTravel) {
    return `
CONTEXT COHERENCE — HOME/LIFESTYLE IS MANDATORY:
The story is about the home, organization, storage, cleaning, decor, or a household solution.
The scene MUST take place inside a believable, attractive real home.
Choose the room that matches the action: bedroom/closet for clothing and storage; bathroom for bath/beauty organization; kitchen for kitchen organization; living room/entryway for general home organization.
If the story says "organize", the woman must visibly be organizing, placing, sorting, arranging, or using the featured item in that home environment.
The environment must visually prove the headline instead of merely decorating the image.
ABSOLUTELY FORBIDDEN FOR THIS STORY: street, sidewalk, outdoor shopping area, urban exterior, café, airport, hotel lobby, commercial storefront, or generic city background.
Do not place the subject outside the home when the editorial message is about organizing or improving a home space.
`;
  }

  if (isBeauty) {
    return `
CONTEXT COHERENCE — BEAUTY:
The scene must take place in a believable beauty-related environment: bathroom vanity, dressing table, bedroom vanity, or personal-care area at home.
If the editorial message describes a beauty action, the woman must visibly perform that action with the featured product.
Avoid unrelated streets, cafés, shopping zones, or outdoor settings unless the story explicitly requires them.
`;
  }

  if (isWellness) {
    return `
CONTEXT COHERENCE — WELLNESS:
The scene must take place in a believable wellness/lifestyle environment that matches the action: bedroom, living room, home wellness corner, bathroom, home gym, or another appropriate personal space.
The subject must visibly use or interact with the featured product in a way that matches the editorial message.
Avoid unrelated urban or commercial settings unless travel is explicitly part of the story.
`;
  }

  if (isHomeOffice) {
    return `
CONTEXT COHERENCE — HOME OFFICE:
The scene must take place at a believable home-office desk or work area.
The featured technology/product must be visibly used in that workspace and the action must match the editorial message.
`;
  }

  if (isTravel) {
    return `
CONTEXT COHERENCE — TRAVEL:
Use a believable travel environment such as an airport, hotel room, hotel lobby, train station, luggage area, or active travel scene.
The featured product must be visibly relevant to the travel action.
Do not use a home environment unless the story is specifically about preparing for travel.
`;
  }

  return `
CONTEXT COHERENCE:
Choose an environment that literally matches the editorial headline, action, category, and featured product.
The setting must make the story immediately understandable without reading the caption.
Never choose a visually attractive location merely because it looks fashionable.
`;
}

async function generarEscenaFancyAI({ category, visualFamily, editorialType, intention, searchTerm, recentVisuals, humanStrategy, primaryObject }) {
  try {
    const scenePrompt = `You are the FANCY VISUAL DIRECTOR for "Fancy by Roxette", a premium lifestyle and fashion brand on Facebook.

VISUAL FAMILY: ${visualFamily}
EDITORIAL TYPE: ${editorialType}
CATEGORY: ${category}
INTENTION: ${intention}
SEARCH TERM: ${searchTerm}

${getFancySceneContext({ category, visualFamily, editorialType, intention, searchTerm, primaryObject })}
SCENE DIRECTION — STYLE_LIFESTYLE ITERATION 3 — CONTEXT COHERENCE:

Create a REALISTIC PREMIUM LIFESTYLE PHOTOGRAPH.
Style reference: authentic social commerce photography with editorial polish. Bright, luminous, warm natural daylight.
It must look captured with a real camera in a real location: believable skin texture,
natural fabric folds, accurate materials, subtle imperfections and physically plausible light.
NO CGI look. NO plastic skin. NO surreal details. NO over-retouching. NO obvious AI aesthetic.

SUBJECT:
A stylish adult woman, naturally beautiful, with her face CLEARLY VISIBLE.
She is a generic lifestyle model and must NOT resemble Roxette or any known person.
Three-quarter shot preferred. Relaxed, happy expression. Natural pose.
She is interacting authentically with her environment — not posing for a catalog.
Contemporary outfit, accessible yet aspirational.

PRODUCT:
The visual protagonist is: ${primaryObject || 'a fashion accessory or lifestyle item'}.
Generic — no logos, no brand marks. Naturally integrated into her life and look.
IMPORTANT: this product MUST be clearly visible and recognizable. It is the hero of this image.

ENVIRONMENT:
Choose the setting from CONTEXT COHERENCE above. The environment is not decorative filler; it is part of the story.
The location, action, props, wardrobe, camera angle, and background must all agree with the category and editorial promise.
Never use a street or outdoor commercial setting for a home-organization/home-improvement story.
Never use a beauty-vanity action in a random urban scene.
Never show a person performing an action in a location where that action would be implausible.

STRICTLY AVOID: white or beige studio backdrop, monochromatic minimalist background, ecommerce catalog appearance, split-screen layout, contextually illogical locations.

COLOR & ENERGY:
The image must feel luminous, fresh, optimistic, scroll-stopping.
Warm but NOT beige. Natural but NOT flat.
Organically incorporate small Fancy brand-compatible accent elements — fuchsia / hot pink, yellow, cream, white, or black — through:
SECONDARY PROPS RULE:
Secondary props and environmental elements must naturally support
the primaryObject and the selected category.
Do NOT introduce unrelated products from other categories.
The primaryObject must remain the clear visual hero.
Environmental props may add lifestyle context, color and atmosphere,
but must never compete with or confuse the product being featured.
Examples:
- Beauty/skincare: vanity tray, mirror, towel, flowers, candle,
  generic complementary beauty containers.
- Shoes/fashion: clothing, mirror, chair, wardrobe/environmental details.
- Home: baskets, shelves, decor, household organization elements.
- Tech: desk accessories and compatible technology.
Never introduce a handbag into a beauty/skincare scene unless
the selected primaryObject/category itself is handbags.  - flowers, café props, architectural detail, outfit accent
Do NOT tint the entire photograph fuchsia or yellow.

COMPOSITION:
Full photographic canvas. Editorial asymmetric composition.
Woman + product integrated naturally in center or right area.
Leave NATURAL negative space for brand headline — derived from the environment itself:
  wall, blurred architecture, open sky, luminous facade, depth of field.
Do NOT create an artificial empty panel.
The image must have three-dimensional depth: foreground + subject + background.
Use natural photographic depth of field — background softly bokeh.

AESTHETIC KEYWORDS:
premium lifestyle editorial, fashion editorial, social commerce, bright natural daylight,
warm fresh luminous, optimistic, stylish, approachable, commercially attractive, scroll-stopping,
feminine energy, real life, joyful, aspirational

ABSOLUTE RESTRICTIONS:
NO text. NO logos. NO watermarks. NO brand names. NO monograms.
NO split screen. NO canva-style template layout. NO ecommerce catalog look.
NO beige studio. NO monochromaticbackground. NO disembodied hands only.
Face MUST be visible and expressive.
SCENE LOGIC CHECK: Before generating, silently verify: (1) Is the location appropriate for the story? (2) Is the subject actually performing the promised action? (3) Is the featured product naturally usable there? If any answer is NO, revise the scene before generating.`;

    // ── NO_MODEL: prompt separado, regla de prioridad al inicio ──────────────
    const finalPrompt = (humanStrategy === 'NO_MODEL' || humanStrategy === 'PRODUCT_HERO')
      ? `ABSOLUTE RULE — PRODUCT-LED SCENE. This is mandatory and overrides everything else.
No recognizable person, face, hands or human body parts. Use a real-life product setting.

You are the FANCY VISUAL DIRECTOR for "Fancy by Roxette", a premium lifestyle and fashion brand on Facebook.

VISUAL FAMILY: ${visualFamily}
EDITORIAL TYPE: ${editorialType}
CATEGORY: ${category}
INTENTION: ${intention}
SEARCH TERM: ${searchTerm}

SCENE DIRECTION — EDITORIAL PRODUCT STYLING (NO HUMAN):

Create a REALISTIC PREMIUM PRODUCT PHOTOGRAPH. Authentic social commerce with editorial polish.
Style: real-life still life or environmental product styling. Bright, luminous, warm natural daylight.
It must look captured with a real camera: accurate materials, natural shadows, subtle imperfections,
believable depth and physically plausible light. NO CGI look. NO surreal details. NO obvious AI aesthetic.

SUBJECT:
The product itself: ${primaryObject || 'a fashion or lifestyle item'} — attractive, generic, no logos or brand marks.
Presented in a curated editorial context: on a surface, a chair, a café table, a step, or hanging.
The product is the absolute protagonist. No recognizable person nearby.

ENVIRONMENT — choose one real editorial setting:
- A bright café table with warm light, coffee cup, editorial props
- An elegant marble or stone surface with architectural depth
- A luminous outdoor terrace with natural greenery as background
- A textured neutral surface (linen, wood) with lifestyle props
- A fashion editorial flatlay with accessories arranged around the bag

COLOR & ENERGY:
Luminous, fresh, optimistic, scroll-stopping.
Incorporate Fancy brand-compatible accent elements — fuchsia / hot pink, yellow, cream, white, or black — through:
SECONDARY PROPS RULE:
Secondary props must visually support the primaryObject and its category.
Do NOT introduce unrelated products from other categories.
Environmental objects may provide context but must never become
a competing product.
The primaryObject remains the unmistakable visual hero.
  - flowers, props, surface color, accent detail
Do NOT tint the entire photograph.

COMPOSITION:
Full photographic canvas. Editorial asymmetric composition.
Product integrated naturally in center or slightly off-center.
Leave NATURAL negative space for brand headline — derived from the environment:
  surface, blurred background, open sky, architectural depth.
Three-dimensional depth: foreground props + product + background.
Natural photographic depth of field — background softly bokeh.

AESTHETIC KEYWORDS:
premium product editorial, fashion editorial, social commerce, bright natural daylight,
warm fresh luminous, optimistic, stylish, commercially attractive, scroll-stopping,
editorial product styling, still life fashion, curated lifestyle

ABSOLUTE RESTRICTIONS:
NO text. NO logos. NO watermarks. NO brand names. NO monograms.
NO split screen. NO canva-style template. NO ecommerce white background.
NO PERSON. NO FACE. NO HANDS. NO HUMAN BODY PARTS OF ANY KIND.`
      : scenePrompt;
    const body = JSON.stringify({
      model: (process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst'),
      prompt: finalPrompt,
      n: 1,
      size: '1024x1024',
      quality: 'medium'
    });

    const r = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY
      },
      body
    });

    const j = await r.json();

    if (!j.data || !j.data[0] || !j.data[0].b64_json) {
      console.log('[ FancyAI ] GPT-Image no devolvio b64_json. Respuesta:', JSON.stringify(j).slice(0, 300));
      return null;
    }

    const buf = Buffer.from(j.data[0].b64_json, 'base64');

    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      console.log('[ FancyAI ] Buffer recibido no es PNG valido.');
      return null;
    }

    console.log('[ FancyAI ] Escena generada correctamente. Tamano:', buf.length, 'bytes');
    return buf;

  } catch (err) {
    console.log('[ FancyAI ] Error en generarEscenaFancyAI:', err.message);
    return null;
  }
}



// ── FANCY HUMAN STRATEGY — constantes de arquitectura (no conectado aún) ────
const FANCY_HUMAN_STRATEGY = Object.freeze({
  ROXETTE:        'ROXETTE', // legado: reservado para pruebas aisladas, nunca producción
  REAL_LIFESTYLE: 'REAL_LIFESTYLE',
  PRODUCT_HERO:   'PRODUCT_HERO',
  GENERIC_MODEL:  'GENERIC_MODEL', // compatibilidad con rutas antiguas de prueba
  NO_MODEL:       'NO_MODEL'       // compatibilidad con rutas antiguas de prueba
});


// ── FANCY VISUAL FAMILY ───────────────────────────────────────────────────────
const FANCY_VISUAL_FAMILY = Object.freeze({
  STYLE_LIFESTYLE: 'STYLE_LIFESTYLE',
  BEAUTY_FIND:     'BEAUTY_FIND',
  HOME_FIND:       'HOME_FIND',
  TECH_LIFESTYLE:  'TECH_LIFESTYLE'
});

// ── FANCY VISUAL DIRECTOR v1 ──────────────────────────────────────────────────
// Función pura: recibe contexto editorial, devuelve decisión visual estructurada.
// NO llama OpenAI. NO modifica estado global. NO accede a filesystem.
// NO genera imágenes. Serializable y sin efectos secundarios.
//
// recentVisuals: array de decisiones previas { humanStrategy, sceneType, visualFamily }
// Solo INPUT — no escribe nada, FANCY_STATE intacto.
function dirigirVisualFancy({ editorialType, category, intention, searchTerm, recentVisuals = [] }) {

  // ── 1. Determinar familia visual ──────────────────────────────────────────
  const cat = (category || '').toLowerCase();
  const et  = (editorialType || '').toUpperCase();
  const st  = (searchTerm || '').toLowerCase();

  let visualFamily = 'STYLE_LIFESTYLE';

  if (et === 'BEAUTY_FIND' || cat.includes('beauty') || cat.includes('makeup') ||
      cat.includes('skincare') || cat.includes('cosmetic')) {
    visualFamily = 'BEAUTY_FIND';
  } else if (et === 'HOME_FIND' || cat.includes('home') || cat.includes('decor') ||
             cat.includes('organization') || cat.includes('kitchen') || cat.includes('living')) {
    visualFamily = 'HOME_FIND';
  } else if (et === 'TECH_LIFESTYLE' || cat.includes('tech') || cat.includes('laptop') ||
             cat.includes('gadget') || cat.includes('productivity') || cat.includes('headphone')) {
    visualFamily = 'TECH_LIFESTYLE';
  }

  // ── 2. Pools de escenas por familia ──────────────────────────────────────
  const SCENE_POOLS = {
    STYLE_LIFESTYLE: [
      'URBAN_CAFE', 'CITY_WALK', 'MIRROR_STYLE',
      'CLOSET_MOMENT', 'ACCESSORY_DETAIL', 'EDITORIAL_FLATLAY'
    ],
    BEAUTY_FIND: [
      'VANITY_RITUAL', 'MORNING_SKINCARE', 'MAKEUP_DETAIL',
      'BEAUTY_DESK', 'PRODUCT_TEXTURE', 'EDITORIAL_FLATLAY'
    ],
    HOME_FIND: [
      'LIVING_ROOM_DETAIL', 'CONSOLE_STYLING', 'KITCHEN_DISCOVERY',
      'COZY_CORNER', 'DECOR_DETAIL', 'ORGANIZATION'
    ],
    TECH_LIFESTYLE: [
      'HOME_OFFICE', 'MOBILE_PRODUCTIVITY', 'CREATIVE_DESK',
      'TRAVEL_TECH', 'TECH_FLATLAY', 'SMART_HOME_DETAIL'
    ]
  };

  // ── 3. Anti-repetición: escenas recientes usadas ──────────────────────────
  const recentScenes    = recentVisuals.map(function(v) { return v.sceneType || ''; });
  const recentFamilies  = recentVisuals.map(function(v) { return v.visualFamily || ''; });

  const pool = SCENE_POOLS[visualFamily] || SCENE_POOLS['STYLE_LIFESTYLE'];
  const available = pool.filter(function(s) { return recentScenes.indexOf(s) === -1; });
  const scenePool = available.length > 0 ? available : pool;

  // Elegir escena: determinista por hash de searchTerm (sin random, reproducible)
  const stHash = (st + et).split('').reduce(function(acc, c) { return acc + c.charCodeAt(0); }, 0);
  const sceneType = scenePool[stHash % scenePool.length];

  // ── 4. Determinar estrategia visual ──────────────────────────────────────
  // Roxette queda excluida de producción. Fancy alterna fotografía lifestyle
  // realista con escenas donde el producto es el protagonista.
  const STRATEGY_WEIGHTS = {
    STYLE_LIFESTYLE: ['REAL_LIFESTYLE', 'PRODUCT_HERO', 'REAL_LIFESTYLE', 'PRODUCT_HERO'],
    BEAUTY_FIND:     ['PRODUCT_HERO', 'REAL_LIFESTYLE', 'PRODUCT_HERO', 'REAL_LIFESTYLE'],
    HOME_FIND:       ['PRODUCT_HERO', 'PRODUCT_HERO', 'REAL_LIFESTYLE', 'PRODUCT_HERO'],
    TECH_LIFESTYLE:  ['PRODUCT_HERO', 'REAL_LIFESTYLE', 'PRODUCT_HERO', 'PRODUCT_HERO']
  };

  const weights = STRATEGY_WEIGHTS[visualFamily] || STRATEGY_WEIGHTS['STYLE_LIFESTYLE'];
  let humanStrategy = weights[stHash % weights.length];

  // Guardia absoluta: ninguna entrada histórica puede reactivar a Roxette.
  if (humanStrategy === 'ROXETTE') humanStrategy = 'PRODUCT_HERO';

  // ── 5. Detalles de escena por tipo ────────────────────────────────────────
  const SCENE_DETAILS = {
    // STYLE
    URBAN_CAFE:        { environment: 'bright open-air urban cafe terrace, warm daylight', action: 'seated naturally with coffee, interacting with environment', primaryObject: 'structured handbag or fashion accessory' },
    CITY_WALK:         { environment: 'elegant city street, warm afternoon light', action: 'walking naturally, confident stride', primaryObject: 'handbag or fashion detail' },
    MIRROR_STYLE:      { environment: 'stylish dressing room or boutique mirror area', action: 'checking style naturally in mirror', primaryObject: 'outfit or accessory being evaluated' },
    CLOSET_MOMENT:     { environment: 'bright organized feminine closet', action: 'selecting an item from closet naturally', primaryObject: 'fashion item or accessory' },
    ACCESSORY_DETAIL:  { environment: 'clean editorial surface, natural soft light', action: 'no person — editorial flat lay', primaryObject: 'accessory or fashion item, styled editorially' },
    // BEAUTY
    VANITY_RITUAL:     { environment: 'bright contemporary vanity, warm window light', action: 'applying blush or finishing makeup naturally', primaryObject: 'generic beauty compact or brush' },
    MORNING_SKINCARE:  { environment: 'bright modern bathroom or vanity, morning light', action: 'applying skincare product gently', primaryObject: 'generic skincare bottle or serum' },
    MAKEUP_DETAIL:     { environment: 'close editorial beauty scene, soft diffused light', action: 'precise makeup application', primaryObject: 'generic makeup product' },
    BEAUTY_DESK:       { environment: 'styled beauty desk, feminine aesthetic', action: 'organizing or selecting beauty products', primaryObject: 'curated beauty product arrangement' },
    PRODUCT_TEXTURE:   { environment: 'clean bright editorial surface', action: 'no person — beauty product flat lay', primaryObject: 'beauty product with texture detail' },
    // HOME
    LIVING_ROOM_DETAIL: { environment: 'bright contemporary living room, natural daylight', action: 'finishing a small decorating moment naturally', primaryObject: 'generic decorative object or vase with flowers' },
    CONSOLE_STYLING:   { environment: 'elegant console table area, natural light', action: 'arranging a decorative vase or object on console', primaryObject: 'generic decorative vase or sculpture' },
    KITCHEN_DISCOVERY: { environment: 'bright modern kitchen, warm daylight', action: 'discovering or using a useful kitchen item', primaryObject: 'generic kitchen or home organization item' },
    COZY_CORNER:       { environment: 'warm reading nook or cozy living corner', action: 'settling into a cozy moment naturally', primaryObject: 'soft textile, candle, or decorative detail' },
    DECOR_DETAIL:      { environment: 'beautiful home interior, editorial angle', action: 'no person — styled home object flat lay', primaryObject: 'decorative home object editorially styled' },
    ORGANIZATION:      { environment: 'organized bright home shelf or drawer', action: 'placing or organizing items naturally', primaryObject: 'generic organization item or storage solution' },
    // TECH
    HOME_OFFICE:       { environment: 'bright contemporary home-office, natural window light', action: 'naturally using laptop, typing or reviewing screen', primaryObject: 'generic modern laptop' },
    MOBILE_PRODUCTIVITY: { environment: 'stylish workspace or cafe, bright light', action: 'working on phone and laptop simultaneously', primaryObject: 'generic smartphone and laptop' },
    CREATIVE_DESK:     { environment: 'creative feminine workspace, warm natural light', action: 'working at desk, focused and engaged', primaryObject: 'generic laptop with notebook and accessories' },
    TRAVEL_TECH:       { environment: 'bright airport lounge or hotel workspace', action: 'working efficiently while traveling', primaryObject: 'generic laptop and earbuds' },
    TECH_FLATLAY:      { environment: 'clean editorial surface, soft natural light', action: 'no person — tech items editorial flat lay', primaryObject: 'generic tech objects styled editorially' },
    SMART_HOME_DETAIL: { environment: 'modern bright living space', action: 'naturally interacting with a smart home device', primaryObject: 'generic smart speaker or home device' }
  };

  const details = SCENE_DETAILS[sceneType] || {
    environment: 'bright contemporary editorial space, natural daylight',
    action: 'natural lifestyle moment',
    primaryObject: 'generic lifestyle object'
  };

  // ── 6. Wardrobe por humanStrategy y familia ───────────────────────────────
  const WARDROBE = {
    STYLE_LIFESTYLE: 'cream blazer or chic neutral jacket, elegant jeans or trousers, subtle gold accessories',
    BEAUTY_FIND:     'feminine neutral top or blouse, simple styling, hair down or effortless, natural glam makeup',
    HOME_FIND:       'cream or white blouse, straight-leg jeans or tailored trousers, subtle gold accessories',
    TECH_LIFESTYLE:  'light neutral blouse or fitted top, straight-leg jeans or casual trousers, subtle gold accessories'
  };

  const wardrobeDirection = (humanStrategy === 'NO_MODEL' || humanStrategy === 'PRODUCT_HERO')
    ? 'no person in frame — editorial object styling'
    : (WARDROBE[visualFamily] || WARDROBE['STYLE_LIFESTYLE']);

  // ── 7. Visual labels por familia ──────────────────────────────────────────
  const VISUAL_LABELS = {
    STYLE_LIFESTYLE: 'STYLE IT',
    BEAUTY_FIND:     'BEAUTY FIND',
    HOME_FIND:       'HOME FIND',
    TECH_LIFESTYLE:  'TECH LIFESTYLE'
  };

  // ── 8. Razón editorial ────────────────────────────────────────────────────
  const REASONS = {
    REAL_LIFESTYLE: 'Authentic real-life setting builds trust without using Roxette likeness',
    PRODUCT_HERO:   'Product-led realistic scene keeps the recommendation clear and commercially useful',
    GENERIC_MODEL:  'Legacy generic lifestyle model route',
    NO_MODEL:       'Legacy editorial object route'
  };

  // ── 9. Ensamble de la decisión visual ────────────────────────────────────
  return {
    visualFamily:      visualFamily,
    humanStrategy:     humanStrategy,
    sceneType:         sceneType,
    action:            (humanStrategy === 'NO_MODEL' || humanStrategy === 'PRODUCT_HERO') ? 'product-led realistic styling' : details.action,
    environment:       details.environment,
    composition:       'SUBJECT_RIGHT_NEGATIVE_LEFT',
    cameraAngle:       sceneType.includes('FLATLAY') ? 'top-down editorial' : 'medium editorial lifestyle',
    wardrobeDirection: wardrobeDirection,
    primaryObject:     details.primaryObject,
    lightingMood:      'bright natural window light, warm and luminous',
    negativeSpace:     'LEFT',
    visualLabel:       VISUAL_LABELS[visualFamily] || 'STYLE IT',
    modeA:             true,
    reason:            REASONS[humanStrategy] || REASONS['NO_MODEL']
  };
}


// ── ROXETTE REFERENCE — FASE 1 ───────────────────────────────────────────────
// getRoxetteReferences(): localiza y valida las referencias reales de Roxette.
// AISLADA — no llama OpenAI, no modifica estado global, no genera imágenes.
function getRoxetteReferences() {
  const _path = require('path');
  const _fs   = require('fs');
  const basePath = _path.join(__dirname, 'assets', 'fancy', 'roxette');
  const expected = ['reference-01.jpg', 'reference-02.jpg', 'reference-03.jpg'];
  const result = { ok: false, count: 0, files: [], missing: [] };
  for (const file of expected) {
    const fullPath = _path.join(basePath, file);
    if (_fs.existsSync(fullPath)) {
      result.files.push(file);
      result.count++;
    } else {
      result.missing.push(file);
      console.log('[ RoxetteRef ] FALTA archivo:', file);
    }
  }
  result.ok = result.missing.length === 0;
  if (!result.ok) {
    console.log('[ RoxetteRef ] Referencias incompletas. Faltantes:', result.missing);
  }
  return result;
}

// ── ROXETTE_REFERENCE FASE 2 — Escena con identidad visual real ──────────────
// generarEscenaRoxetteAI: genera escena lifestyle usando las fotos reales de Roxette
// como referencias visuales de identidad vía OpenAI Image Editing.
// COMPLETAMENTE AISLADA — no modifica getRoxetteReferences(), ni FANCY_STATE, ni producción.
async function generarEscenaRoxetteAI({ category, visualFamily, editorialType, intention, searchTerm, visualDecision }) {
  const _path = require('path');
  const _fs   = require('fs');

  try {
    // ── 1. Verificar referencias ──────────────────────────────────────────────
    const refs = getRoxetteReferences();
    if (!refs.ok) {
      console.log('[ RoxetteAI ] Referencias incompletas — abortando. Faltantes:', refs.missing);
      return null;
    }
    console.log('[ RoxetteAI ] Referencias OK:', refs.count, 'archivos');

    // ── 2. Cargar imágenes de referencia ──────────────────────────────────────
    const { Blob } = require('buffer');
    const basePath  = _path.join(__dirname, 'assets', 'fancy', 'roxette');
    const form      = new FormData(); // native FormData — Node 18+

    const scenePrompt = `Create a highly photorealistic lifestyle editorial photograph
using the provided reference photographs as the primary identity source for the woman.

IDENTITY — PRESERVE THE PERSON, CHANGE THE SCENE:
The reference images show the person whose identity must be preserved.
Treat them as identity references, not as inspiration for a similar-looking model.
The result should look like the person from the reference photographs photographed in a new environment.
Preserve her distinctive facial appearance, facial proportions, hair, and recognizable visual characteristics.
Do not redesign, reinterpret, beautify, or average her face into a generic commercial model.
Do not substitute another woman with similar coloring or styling.
Do not apply excessive beauty retouching or plastic skin.
Maintain natural skin texture. Maintain her natural expression.
Identity preservation has absolute priority over styling, composition, and art direction.

SCENE — URBAN LIFESTYLE EDITORIAL:
Bright, elegant open-air urban café terrace.
Warm natural daylight. Contemporary architecture. Natural depth.
Subtle vegetation. Tables and city environment in background.
Professional lifestyle photography. Natural photographic bokeh.
Aspirational but approachable. NOT studio photography. NOT ecommerce catalog.

COMPOSITION — ASYMMETRIC RIGHT:
Medium shot — subject from approximately waist up.
Camera far enough back to include the environment naturally.
Subject positioned in the RIGHT 60–65% of the frame.
LEFT 35–40% of the frame: natural photographic negative space from the environment
(blurred architecture, open sky, bokeh depth — NOT an artificial empty panel, NOT a flat color).
This left space must remain clean and uncluttered for future brand overlay.
Square format 1:1.
Do NOT center the subject. Do NOT create split screen.

OUTFIT:
Cream blazer, light neutral top, jeans.
Subtle gold accessories (earrings, bracelet).
Natural, polished, not overdressed.

HANDBAG:
One structured fuchsia handbag. Generic fashion object.
No brand. No logo. No text. No badges.
Naturally integrated — not enlarged, not centered, not the hero object.

FACE & CAMERA:
Full face clearly visible. Complete head visible. Eyes visible.
Natural expression. Avoid dramatic retouching. Avoid facial reshaping.
Do not convert this into a close-up portrait.

ABSOLUTE PROHIBITIONS:
NO text. NO logos. NO watermarks. NO brand names. NO labels.
NO studio background. NO flat monocolor wall. NO split screen. NO artificial panels.
NO ecommerce catalog look.`;

    form.append('model', 'gpt-image-2');
    form.append('prompt', scenePrompt);
    form.append('n', '1');
    form.append('size', '1024x1024');
    form.append('quality', 'high');

    for (const filename of refs.files) {
      const fullPath = _path.join(basePath, filename);
      const imgBuf   = _fs.readFileSync(fullPath);
      const blob     = new Blob([imgBuf], { type: 'image/jpeg' });
      form.append('image[]', blob, filename);
      console.log('[ RoxetteAI ] Referencia cargada:', filename, imgBuf.length, 'bytes');
    }

    console.log('[ RoxetteAI ] Enviando a OpenAI /v1/images/edits...');
    const r = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY
        // Content-Type con boundary lo fija native fetch automaticamente
      },
      body: form
    });

    const j = await r.json();

    if (!j.data || !j.data[0] || !j.data[0].b64_json) {
      console.log('[ RoxetteAI ] OpenAI no devolvio b64_json. Respuesta:', JSON.stringify(j).slice(0, 300));
      return null;
    }

    const buf = Buffer.from(j.data[0].b64_json, 'base64');

    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      console.log('[ RoxetteAI ] Buffer recibido no es PNG valido.');
      return null;
    }

    console.log('[ RoxetteAI ] Escena con identidad Roxette generada. Tamano:', buf.length, 'bytes');
    return buf;

  } catch (err) {
    console.log('[ RoxetteAI ] Error en generarEscenaRoxetteAI:', err.message);
    return null;
  }
}


// ── ROXETTE_REFERENCE FASE 2 — MASTER B: BEAUTY FIND ─────────────────────────
// generarEscenaRoxetteBeautyAI: genera escena beauty usando las fotos reales de Roxette.
// COMPLETAMENTE AISLADA — no modifica generarEscenaRoxetteAI(), ni FANCY_STATE, ni producción.
async function generarEscenaRoxetteBeautyAI({ category, visualFamily, editorialType, intention, searchTerm, visualDecision } = {}) {
  const _path = require('path');
  const _fs   = require('fs');

  try {
    // ── 1. Verificar referencias ──────────────────────────────────────────────
    const refs = getRoxetteReferences();
    if (!refs.ok) {
      console.log('[ RoxetteBeautyAI ] Referencias incompletas — abortando. Faltantes:', refs.missing);
      return null;
    }
    console.log('[ RoxetteBeautyAI ] Referencias OK:', refs.count, 'archivos');

    // ── 2. Cargar imágenes de referencia ──────────────────────────────────────
    const { Blob } = require('buffer');
    const basePath  = _path.join(__dirname, 'assets', 'fancy', 'roxette');
    const form      = new FormData(); // native FormData — Node 18+

    const beautyPrompt = `Create a highly photorealistic beauty lifestyle editorial photograph
using the provided photographs as the primary identity references for the woman.

IDENTITY — PRESERVE THE PERSON, CHANGE THE SCENE:
The reference images show the person whose identity must be preserved.
Treat them as identity references, not as inspiration for a similar-looking model.
This must look like the same person photographed during a new beauty lifestyle moment.
Preserve her distinctive facial appearance, facial proportions, hair, skin appearance,
and recognizable visual characteristics.
Do not redesign, reinterpret, or idealize her face.
Do not substitute another woman with similar coloring or styling.
Identity preservation has absolute priority over art direction and styling.

SCENE — BEAUTY VANITY EDITORIAL:
Place her at a bright, sophisticated contemporary vanity or beauty dressing area.
Warm natural window light from the side. Modern feminine interior.
Cream, white, and soft warm neutral environment.
Small fuchsia or yellow accents may naturally appear through flowers, a compact, or decor detail.
Premium beauty editorial photography. Luminous, modern, feminine, aspirational, approachable.
NOT dark luxury. NOT ecommerce catalog. NOT beauty-store advertisement.

ACTION:
Choose ONE natural action — applying blush with a makeup brush,
OR holding a generic compact while glancing naturally,
OR finishing her makeup with a relaxed, confident expression.
Do not create an exaggerated influencer pose.
Expression: natural, confident, warm, authentic.
BEAUTY PRODUCTS:
All beauty products visible must be completely generic — no brand logos, no product names,
no recognizable cosmetics brand, no text on packaging.
Visual and category representations only.

COMPOSITION — ASYMMETRIC RIGHT:
Square format 1:1.
Subject positioned in the RIGHT 60–65% of the frame.
LEFT 35–40%: natural photographic negative space from the environment —
vanity surface, mirror edge, soft products, flowers, interior depth, window light, bokeh.
This left space must remain calm and uncluttered for future Fancy brand typography.
Do NOT center the subject. Do NOT create split screen. Do NOT create artificial blank panels.

ABSOLUTE PROHIBITIONS:
NO text. NO logos. NO watermarks. NO brand names. NO labels.
NO graphic overlays. NO split screen. NO ecommerce catalog look.
NO dark or dramatic lighting — this is bright beauty editorial.
Full face clearly visible. Complete head visible. Eyes visible.
Do not convert this into a close-up portrait.`;

    form.append('model', 'gpt-image-2');
    form.append('prompt', beautyPrompt);
    form.append('n', '1');
    form.append('size', '1024x1024');
    form.append('quality', 'high');

    for (const filename of refs.files) {
      const fullPath = _path.join(basePath, filename);
      const imgBuf   = _fs.readFileSync(fullPath);
      const blob     = new Blob([imgBuf], { type: 'image/jpeg' });
      form.append('image[]', blob, filename);
      console.log('[ RoxetteBeautyAI ] Referencia cargada:', filename, imgBuf.length, 'bytes');
    }

    // ── 3. Llamar OpenAI Image Editing ────────────────────────────────────────
    console.log('[ RoxetteBeautyAI ] Enviando a OpenAI /v1/images/edits...');
    const r = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY
        // Content-Type con boundary lo fija native fetch automaticamente
      },
      body: form
    });

    const j = await r.json();

    if (!j.data || !j.data[0] || !j.data[0].b64_json) {
      console.log('[ RoxetteBeautyAI ] OpenAI no devolvio b64_json. Respuesta:', JSON.stringify(j).slice(0, 300));
      return null;
    }

    const buf = Buffer.from(j.data[0].b64_json, 'base64');

    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      console.log('[ RoxetteBeautyAI ] Buffer recibido no es PNG valido.');
      return null;
    }

    console.log('[ RoxetteBeautyAI ] Beauty scene generada. Tamano:', buf.length, 'bytes');
    return buf;

  } catch (err) {
    console.log('[ RoxetteBeautyAI ] Error en generarEscenaRoxetteBeautyAI:', err.message);
    return null;
  }
}

async function generarCoverTrabajando(branding, gancho) {
  const canvas   = createCanvas(1080, 1080);
  const ctx      = canvas.getContext('2d');
  const VERDE    = '#123F32';
  const DORADO   = branding.colorAccento || '#C9A66B';
  const HEADER_H = 95;
  const FOOTER_Y = 985;
  const FOOTER_H = 95;
  const PHOTO_H  = FOOTER_Y - HEADER_H; // 890px

  // ── 1. HEADER sólido ────────────────────────────────────────────────────────────────────────────────────
  ctx.fillStyle = VERDE; ctx.fillRect(0, 0, 1080, HEADER_H);
  ctx.fillStyle = DORADO; ctx.fillRect(0, HEADER_H - 3, 1080, 3);
  ctx.textAlign = 'center';
  const hFont = _cormorantLoaded ? 'bold 56px Cormorant' : 'bold 48px Roboto';
  ctx.font = hFont; ctx.fillStyle = '#FFFFFF';
  ctx.fillText((branding.nombreMarca || 'TRABAJANDO EN CASA').toUpperCase(), 540, 60);
  ctx.font = 'bold 15px Roboto'; ctx.fillStyle = DORADO;
  ctx.fillText((branding.subtituloMarca || 'EMPRENDIMIENTO LATINO').toUpperCase(), 540, 82);

  // ── 2. FOTO protagonista — cover crop en zona y=95..985 ──────────────────────────────────────────────
  ctx.fillStyle = '#1A2A20'; ctx.fillRect(0, HEADER_H, 1080, PHOTO_H);
  const query = getQueryTrabajandoByContent(null, gancho);
  const imgUrl = await getImagenTrabajando(query);
  if (imgUrl) {
    try {
      const buf = await descargarImagen(imgUrl);
      if (buf) {
        const img = await loadImage(buf);
        ctx.save();
        ctx.beginPath(); ctx.rect(0, HEADER_H, 1080, PHOTO_H); ctx.clip();
        const ia = img.width / img.height;
        const za = 1080 / PHOTO_H;
        let dw, dh, dx, dy;
        if (ia > za) { dh = PHOTO_H; dw = img.width * (PHOTO_H / img.height); dx = (1080 - dw) / 2; dy = HEADER_H; }
        else          { dw = 1080;   dh = img.height * (1080 / img.width);     dx = 0;                dy = HEADER_H + (PHOTO_H - dh) / 2; }
        ctx.globalAlpha = 1; ctx.drawImage(img, dx, dy, dw, dh); ctx.globalAlpha = 1;
        ctx.restore();
      }
    } catch(e) { console.error('[CoverTrabajando] imagen:', e.message); }
  }

  // ── 3. Gradiente localizado — 55% inferior, solo para legibilidad del gancho
  const gradY = HEADER_H + PHOTO_H * 0.45;
  const grad  = ctx.createLinearGradient(0, gradY, 0, FOOTER_Y);
  grad.addColorStop(0,    'rgba(0,0,0,0.0)');
  grad.addColorStop(0.25, 'rgba(0,0,0,0.18)');
  grad.addColorStop(0.60, 'rgba(0,0,0,0.60)');
  grad.addColorStop(1,    'rgba(0,0,0,0.80)');
  ctx.fillStyle = grad; ctx.fillRect(0, gradY, 1080, FOOTER_Y - gradY);

  // ── 4. GANCHO — protagonista visual, tercio inferior ─────────────────
  // El gancho puede ser 6–12 palabras, wrap dinámico
  const hf = _cormorantLoaded ? 'Cormorant' : 'Roboto';
  let heroSize = 72;
  ctx.font = `bold ${heroSize}px ${hf}`;
  const palabras = gancho.toUpperCase().split(' ');
  let lineas = []; let linea = '';
  for (const w of palabras) {
    const p = linea ? linea + ' ' + w : w;
    if (ctx.measureText(p).width > 960) { if (linea) lineas.push(linea); linea = w; } else linea = p;
  }
  if (linea) lineas.push(linea);
  // Reducir fuente si hay 4+ líneas
  if (lineas.length >= 4) {
    heroSize = 58; ctx.font = `bold ${heroSize}px ${hf}`;
    lineas = []; linea = '';
    for (const w of palabras) {
      const p = linea ? linea + ' ' + w : w;
      if (ctx.measureText(p).width > 960) { if (linea) lineas.push(linea); linea = w; } else linea = p;
    }
    if (linea) lineas.push(linea);
  }
  const lineH = Math.round(heroSize * 1.20);
  // Anclar al tercio inferior, subir según número de líneas
  let heroY = 820 - (lineas.length - 1) * lineH;
  if (heroY < HEADER_H + 60) heroY = HEADER_H + 60; // nunca salir del canvas
  ctx.shadowColor = 'rgba(0,0,0,0.92)'; ctx.shadowBlur = 18;
  ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center';
  for (const l of lineas) { ctx.fillText(l, 540, heroY); heroY += lineH; }
  ctx.shadowBlur = 0;

  // ── 5. FOOTER sólido ─────────────────────────────────────────────────────
  ctx.fillStyle = VERDE; ctx.fillRect(0, FOOTER_Y, 1080, FOOTER_H);
  ctx.fillStyle = DORADO; ctx.fillRect(0, FOOTER_Y, 1080, 3);
  ctx.textAlign = 'center';
  ctx.fillStyle = DORADO; ctx.font = 'bold 20px Roboto';
  ctx.fillText(branding.footerLinea1 || 'Trabajando En Casa · Emprendedoras Latinas', 540, FOOTER_Y + 35);
  ctx.fillStyle = 'rgba(240,248,236,0.80)'; ctx.font = '16px Roboto';
  ctx.fillText(branding.footerLinea2 || '@TrabajarDesdeCasa', 540, FOOTER_Y + 58);

  return canvas.toBuffer('image/png');
}

async function generarCoverAmarEs(branding, gancho, reflexion, dallePrompt) {
  const canvas = createCanvas(1080, 1080);
  const ctx    = canvas.getContext('2d');
  const CREMA  = '#F5EDE0';
  const DORADO = branding.colorAccento || '#E8C5B0';
  const hFont  = _cormorantLoaded ? 'Cormorant' : 'Roboto';

  // ── Fondo fallback ────────────────────────────────────────────────────────
  ctx.fillStyle = '#3D1A24'; ctx.fillRect(0, 0, 1080, 1080);

  if (!process.env.OPENAI_API_KEY || !dallePrompt) {
    console.error('[AmarEs] OPENAI_API_KEY ausente o sin prompt — cancelando'); return null;
  }
  let usedAI = false;
  try {
    // Prompt premium: chibi, paleta cálida, sin texto, sin marcas de agua
    const aiPrompt = 'Premium cinematic chibi anime illustration, polished digital painting quality. Scene: ' + dallePrompt + '. Style: soft detailed hair with natural flow, delicate refined chibi face, big expressive eyes, round cute proportions, warm golden hour cinematic lighting, soft volumetric light rays, subtle ambient bokeh background with shallow depth of field, soft atmospheric glow, rich environmental detail with elegant romantic atmosphere, warm amber and cream and peach and brown color palette, emotionally expressive high-end editorial illustration, clean professional finish, gentle satin-like rendering. Background must be detailed and atmospheric — soft natural environment, interior with warm window light, petals, or warm bokeh lights. NO flat cartoon background. NO generic pink background. NO excessive hearts. NO sticker style. NO clipart. NO watercolor. NO photorealism. NO 3D render. NO text. NO letters. NO watermark.';
    const body = JSON.stringify({ model: (process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst'), prompt: aiPrompt, n: 1, size: '1024x1024', quality: 'medium' });
    const r = await fetch('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY }, body });
    const j = await r.json();
    if (j.data && j.data[0] && j.data[0].b64_json) {
      const _fs = require('fs'); const _os = require('os'); const _path = require('path');
      const _buf  = Buffer.from(j.data[0].b64_json, 'base64');
      const _hex8 = _buf.slice(0, 8).toString('hex');
      console.log('[AmarEs] buffer.length:', _buf.length, '| primeros 8 bytes:', _hex8);
      if (_hex8 !== '89504e470d0a1a0a') {
        console.error('[AmarEs] Firma inválida — no es PNG. Recibido:', _hex8, '— cancelando');
      } else {
        const _tmp = _path.join(_os.tmpdir(), 'amares_' + Date.now() + '.png');
        try {
          _fs.writeFileSync(_tmp, _buf);
          const img = await loadImage(_tmp);
          // Ilustración protagonista — full canvas, sin transparencia
          ctx.globalAlpha = 1; drawImageCover(ctx, img, 1080, 1080); ctx.globalAlpha = 1;
          usedAI = true; console.log('[AmarEs] gpt-image-1 OK');
        } finally { try { _fs.unlinkSync(_tmp); } catch(_e) {} }
      }
    } else { console.error('[AmarEs] gpt-image-1 sin datos:', JSON.stringify(j).substring(0, 200)); }
  } catch(e) { console.error('[AmarEs] gpt-image-1 error:', e.message); }
  if (!usedAI) { console.error('[AmarEs] OpenAI falló — cancelando publicación'); return null; }

  // ── Gradiente localizado — SOLO zona inferior, muy suave ─────────────────
  const grad = ctx.createLinearGradient(0, 560, 0, 1080);
  grad.addColorStop(0,    'rgba(40,20,20,0.0)');
  grad.addColorStop(0.55, 'rgba(40,20,20,0.12)');
  grad.addColorStop(0.82, 'rgba(40,20,20,0.48)');
  grad.addColorStop(1,    'rgba(40,20,20,0.68)');
  ctx.fillStyle = grad; ctx.fillRect(0, 560, 1080, 520);

  // ── HEADER flotante — "AMAR ES" sobre la imagen ───────────────────────────
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,0.70)'; ctx.shadowBlur = 12;
  ctx.font = `bold 60px ${hFont}`; ctx.fillStyle = '#FFFFFF';
  ctx.fillText((branding.nombreMarca || 'AMAR ES').toUpperCase(), 540, 62);
  ctx.shadowBlur = 0;

  // ── GANCHO principal — tercio inferior, serif premium ────────────────────
  let heroSize = 74; ctx.font = `bold ${heroSize}px ${hFont}`;
  const palabras = gancho.toUpperCase().split(' ');
  let lineas = []; let linea = '';
  for (const w of palabras) {
    const p = linea ? linea + ' ' + w : w;
    if (ctx.measureText(p).width > 820) { if (linea) lineas.push(linea); linea = w; } else linea = p;
  }
  if (linea) lineas.push(linea);
  if (lineas.length >= 3) { heroSize = 62; ctx.font = `bold ${heroSize}px ${hFont}`; }
  if (heroSize < 58) heroSize = 58;
  const lineH = Math.round(heroSize * 1.18);
  let heroY   = 840 - (lineas.length - 1) * lineH;
  ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 18;
  ctx.fillStyle = '#FFFFFF';
  for (const l of lineas) { ctx.fillText(l, 540, heroY); heroY += lineH; }

  // ── REFLEXIÓN — itálica, íntima, debajo del gancho ───────────────────────
  if (reflexion) {
    ctx.font = `italic ${_cormorantLoaded ? 25 : 22}px ${hFont}`;
    ctx.fillStyle = CREMA;
    ctx.fillText(reflexion.toLowerCase(), 540, heroY + 30);
    heroY += 30;
  }
  ctx.shadowBlur = 0;

  // ── FOOTER integrado — texto flotante, sin barra ──────────────────────────
  ctx.font = '13px Roboto'; ctx.fillStyle = 'rgba(245,237,224,0.65)';
  ctx.fillText('AMOR · RELACIONES · BIENESTAR', 540, 1052);

  return canvas.toBuffer('image/png');
}


// ── ROXETTE_REFERENCE FASE 2 — MASTER C: HOME FIND ────────────────────────────────────────────────────────────────
// generarEscenaRoxetteHomeAI: genera escena home/lifestyle usando las fotos reales de Roxette.
// COMPLETAMENTE AISLADA — no modifica Master A, Master B, FANCY_STATE, ni producción.
async function generarEscenaRoxetteHomeAI({ category, visualFamily, editorialType, intention, searchTerm, visualDecision } = {}) {
  const _path = require('path');
  const _fs   = require('fs');

  try {
    // ── 1. Verificar referencias ───────────────────────────────────────────────────────────────────────────────────────
    const refs = getRoxetteReferences();
    if (!refs.ok) {
      console.log('[ RoxetteHomeAI ] Referencias incompletas — abortando. Faltantes:', refs.missing);
      return null;
    }
    console.log('[ RoxetteHomeAI ] Referencias OK:', refs.count, 'archivos');

    // ── 2. Cargar imágenes de referencia ───────────────────────────────────────────────────────────────────────────────────────
    const { Blob } = require('buffer');
    const basePath  = _path.join(__dirname, 'assets', 'fancy', 'roxette');
    const form      = new FormData(); // native FormData — Node 18+

    const homePrompt = `Create a highly photorealistic lifestyle home editorial photograph
using the provided photographs as the primary identity references for the woman.

IDENTITY — PRESERVE THE PERSON, CHANGE THE SCENE:
The reference images show the person whose identity must be preserved.
Treat them as identity references, not as inspiration for a similar-looking model.
This must look like the same person photographed during a new home lifestyle moment.
Preserve her distinctive facial appearance, facial proportions, hair, skin appearance,
and recognizable visual characteristics.
Do not redesign, reinterpret, or idealize her face.
Do not substitute another woman with similar coloring or styling.
Identity preservation has absolute priority over art direction and styling.

SCENE — HOME LIFESTYLE EDITORIAL:
A bright, modern, stylish contemporary living room with abundant natural daylight.
Warm natural window light. Cream, white and warm neutral palette.
Light wood surfaces. Soft textiles. A few tasteful fuchsia or warm yellow accents may appear naturally.
Fresh flowers and subtle greenery welcome.
The home should feel beautiful, modern, lived-in, warm, feminine, attainable and inspiring.
NOT luxury real-estate photography. NOT furniture catalog. NOT IKEA catalog.
NOT hotel lobby. NOT dark luxury interior. NOT artificial showroom.

ACTION:
The woman is naturally finishing a small decorating moment.
Preferred action: arranging a beautiful vase with flowers on a console table.
Alternative if composition requires: placing a decorative object on a side table,
or adjusting one stylish cushion on a sofa.
She should be interacting naturally with the room — NOT simply standing and posing.
The visual story communicates: a small detail can transform a space.

ROXETTE WARDROBE:
Elegant casual clothing appropriate for a home lifestyle editorial.
Cream or white blouse or top, straight-leg jeans or tailored trousers, subtle gold accessories.
Do NOT use the exact cream blazer and structured fuchsia handbag from previous scenes.
This must visually feel like a DIFFERENT Fancy story.

HOME OBJECT:
The decorative object is completely generic.
No brand. No logo. No Amazon product identification. No ASIN. No price. No discount.
No rating. No promotional badge.
The object creates visual curiosity but remains part of the lifestyle story.
This is NOT a product advertisement.

COMPOSITION — WIDER ASYMMETRIC RIGHT:
Square format 1:1.
Slightly wider camera framing than a portrait editorial — we need to understand the ROOM as well as Roxette.
Roxette and her action occupy the RIGHT 55–65% of the frame.
LEFT 35–45%: natural editorial space showing real environmental depth —
living room interior, sofa edge, window light, console, wall, plant, architecture.
This left space should feel photographic and uncluttered for future Fancy brand typography.
Do NOT create an artificial blank panel. Do NOT create split screen. Do NOT center Roxette.
Do NOT fill the entire frame with her face or body. HOME FIND must sell the feeling of the SPACE.

ABSOLUTE PROHIBITIONS:
NO text. NO logos. NO watermarks. NO brand names. NO labels.
NO graphic overlays. NO split screen. NO ecommerce catalog look.
NO dark or dramatic lighting — this is bright home editorial.
Full face clearly visible. Complete head visible. Eyes visible.
Do not convert this into a close-up portrait.`;

    form.append('model', 'gpt-image-2');
    form.append('prompt', homePrompt);
    form.append('n', '1');
    form.append('size', '1024x1024');
    form.append('quality', 'high');

    for (const filename of refs.files) {
      const fullPath = _path.join(basePath, filename);
      const imgBuf   = _fs.readFileSync(fullPath);
      const blob     = new Blob([imgBuf], { type: 'image/jpeg' });
      form.append('image[]', blob, filename);
      console.log('[ RoxetteHomeAI ] Referencia cargada:', filename, imgBuf.length, 'bytes');
    }

    // ── 3. Llamar OpenAI Image Editing ─────────────────────────────────────────────────────────────────────────────────
    console.log('[ RoxetteHomeAI ] Enviando a OpenAI /v1/images/edits...');
    const r = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY
        // Content-Type con boundary lo fija native fetch automaticamente
      },
      body: form
    });

    const j = await r.json();

    if (!j.data || !j.data[0] || !j.data[0].b64_json) {
      console.log('[ RoxetteHomeAI ] OpenAI no devolvio b64_json. Respuesta:', JSON.stringify(j).slice(0, 300));
      return null;
    }

    const buf = Buffer.from(j.data[0].b64_json, 'base64');

    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      console.log('[ RoxetteHomeAI ] Buffer recibido no es PNG valido.');
      return null;
    }

    console.log('[ RoxetteHomeAI ] Home scene generada. Tamano:', buf.length, 'bytes');
    return buf;

  } catch (err) {
    console.log('[ RoxetteHomeAI ] Error en generarEscenaRoxetteHomeAI:', err.message);
    return null;
  }
}

async function generarCoverGenerico(branding, coverTitulo) {
  const canvas = createCanvas(1080, 1080);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = branding.colorBarra || '#1A3A2E'; ctx.fillRect(0, 0, 1080, 1080);
  const imgUrlGen = await getImagenCategoria('DEFAULT', getQueryTrabajando());
  if (imgUrlGen) {
    try {
      const buf = await descargarImagen(imgUrlGen);
      if (buf) { const img = await loadImage(buf); ctx.globalAlpha = 0.4; ctx.drawImage(img, 0, 0, 1080, 1080); ctx.globalAlpha = 1; }
    } catch(e) { console.error('[CoverGen] imagen error:', e.message); }
  }
  const grad = ctx.createLinearGradient(0, 0, 0, 1080);
  grad.addColorStop(0, 'rgba(26,58,46,0.65)'); grad.addColorStop(1, 'rgba(26,58,46,0.97)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, 1080, 1080);
  ctx.fillStyle = branding.colorAccento || '#C9A66B'; ctx.fillRect(0, 0, 1080, 6);
  ctx.font = 'bold 19px Roboto'; ctx.textAlign = 'center';
  ctx.fillText(branding.subtituloMarca || '', 540, 52);
  ctx.font = 'bold 36px Roboto'; ctx.fillText(branding.nombreMarca || '', 540, 96);
  ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 14;
  ctx.fillStyle = branding.colorTexto || '#FFFFFF'; ctx.font = 'bold 80px Roboto';
  const cw = coverTitulo.toUpperCase().split(' '); let cl = ''; let cy = 550;
  for (const w of cw) { const t = cl ? cl+' '+w : w; if (ctx.measureText(t).width > 900) { ctx.fillText(cl, 540, cy); cl = w; cy += 93; } else cl = t; }
  if (cl) ctx.fillText(cl, 540, cy);
  ctx.fillStyle = branding.colorAccento || '#C9A66B'; ctx.fillRect(0, 1073, 1080, 6);
  ctx.fillStyle = 'rgba(240,245,232,0.65)'; ctx.font = '17px Roboto';
  ctx.fillText(branding.footerLinea1 || '', 540, 1051);
  return canvas.toBuffer('image/png');
}

async function generarCoverBlogArticulo(imgBuf, titulo, fecha) {
  // Diseño Magazine Editorial Pasarela — 1080x1080
  const canvas = createCanvas(1080, 1080);
  const ctx = canvas.getContext('2d');
  const HEADER_H = 84, FOOTER_H = 52;
  const FUCSIA = '#FF1493';
  // Fondo negro
  ctx.fillStyle = '#0D0A0B'; ctx.fillRect(0, 0, 1080, 1080);
  // Foto protagonista — object-fit cover, canvas completo
  if (imgBuf) {
    try {
      const img = await loadImage(imgBuf);
      const aspect = img.width / img.height;
      let dw, dh, dx, dy;
      if (aspect > 1) { dh = 1080; dw = dh * aspect; dx = (1080 - dw) / 2; dy = 0; }
      else { dw = 1080; dh = dw / aspect; dx = 0; dy = (1080 - dh) / 2; }
      ctx.globalAlpha = 0.88; ctx.drawImage(img, dx, dy, dw, dh); ctx.globalAlpha = 1;
    } catch(e) { console.error('[Cover] img error:', e.message); }
  }
  // Gradiente oscuro zona inferior (legibilidad del título)
  const grad = ctx.createLinearGradient(0, 460, 0, 1080 - FOOTER_H);
  grad.addColorStop(0, 'rgba(13,10,11,0)');
  grad.addColorStop(0.4, 'rgba(13,10,11,0.72)');
  grad.addColorStop(1, 'rgba(13,10,11,0.97)');
  ctx.fillStyle = grad; ctx.fillRect(0, HEADER_H, 1080, 1080 - HEADER_H);
  // ── HEADER FUCSIA ────────────────────────────────────────────────────────────
  ctx.fillStyle = FUCSIA; ctx.fillRect(0, 0, 1080, HEADER_H);
  ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 34px Roboto'; ctx.textAlign = 'center';
  ctx.fillText('PASARELA STUDIO INTERNACIONAL', 540, 56);
  // ── FOOTER FUCSIA ────────────────────────────────────────────────────────────
  ctx.fillStyle = FUCSIA; ctx.fillRect(0, 1080 - FOOTER_H, 1080, FOOTER_H);
  ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 17px Roboto'; ctx.textAlign = 'center';
  ctx.fillText('PASARELA STUDIO INTERNACIONAL  -  pasarelastudiointer.com', 540, 1080 - FOOTER_H + 34);
  // ── CALCULAR POSICIÓN DEL TÍTULO ─────────────────────────────────────────────
  let hFont = _cormorantLoaded ? 'bold 62px Cormorant' : 'bold 54px Roboto';
  ctx.font = hFont; ctx.textAlign = 'left';
  const maxW = 960, words = titulo.split(' ');
  let lines = [], cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width > maxW) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  if (lines.length > 4) {
    hFont = _cormorantLoaded ? 'bold 48px Cormorant' : 'bold 42px Roboto';
    ctx.font = hFont; lines = []; cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width > maxW) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
  }
  const lineH = _cormorantLoaded ? 74 : 66;
  const titleBottom = 1080 - FOOTER_H - 22;
  const titleTop    = titleBottom - (lines.length - 1) * lineH;
  // ── BADGE EDITORIAL + FECHA (encima del título) ───────────────────────────────
  const by = titleTop - 92, bx = 52, bw = 120, bh = 30;
  ctx.fillStyle = FUCSIA;
  ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 5); ctx.fill();
  ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 14px Roboto'; ctx.textAlign = 'left';
  ctx.fillText('EDITORIAL', bx + 14, by + 20);
  ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.font = '13px Roboto'; ctx.textAlign = 'right';
  ctx.fillText(fecha || new Date().toLocaleDateString('es-MX', {day:'numeric',month:'long',year:'numeric'}), 1028, by + 20);
  // Acento dorado sobre el título
  ctx.fillStyle = '#C9A66B'; ctx.fillRect(52, titleTop - 14, 70, 3);
  // ── TÍTULO ───────────────────────────────────────────────────────────────────
  ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'left'; ctx.font = hFont;
  let ty = titleTop;
  for (const ln of lines) { ctx.fillText(ln, 52, ty); ty += lineH; }
  return canvas.toBuffer('image/png');
}

async function generarCoverPasarelaMaster({ imageBuf, titulo, fecha }) {
  // ═══════════════════════════════════════════════════════════════════════
  // PLANTILLA MAESTRA — Pasarela Studio Internacional
  // 1080×1080 · Dark Editorial · Fucsia #FF0A8A · Aprobada Sep 2026
  // ═══════════════════════════════════════════════════════════════════════
  const canvas = createCanvas(1080, 1080);
  const ctx    = canvas.getContext('2d');
  const FUCSIA  = '#FF0A8A';
  const GOLD    = '#C9A66B';
  const NEGRO   = '#0D0A0B';
  const BLANCO  = '#FFFFFF';
  const HEADER_H = 88;
  const FOOTER_H = 56;

  // Fuentes con fallback
  const fHeader  = _montserratLoaded ? 'Montserrat' : 'Roboto';
  const fTitular = _playfairLoaded   ? 'Playfair'   : (_cormorantLoaded ? 'Cormorant' : 'Roboto');
  // ── 1. Fondo negro base ──────────────────────────────────────────────────
  ctx.fillStyle = NEGRO; ctx.fillRect(0, 0, 1080, 1080);

  // ── 2. Foto protagonista — object-fit cover, canvas completo ────────────
  if (imageBuf) {
    try {
      const img = await loadImage(imageBuf);
      const iA  = img.width / img.height;
      let dw, dh, dx, dy;
      if (iA > 1) { dh = 1080; dw = dh * iA; dx = (1080 - dw) / 2; dy = 0; }
      else        { dw = 1080; dh = dw / iA;  dx = 0; dy = (1080 - dh) / 2; }
      ctx.globalAlpha = 0.90; ctx.drawImage(img, dx, dy, dw, dh); ctx.globalAlpha = 1;
    } catch(e) { console.error('[CoverMaster] img error:', e.message); }
  }

  // ── 3. Gradiente superior (header a 40%) ────────────────────────────────
  const gTop = ctx.createLinearGradient(0, 0, 0, 420);
  gTop.addColorStop(0,    'rgba(13,10,11,0.62)');
  gTop.addColorStop(0.45, 'rgba(13,10,11,0.18)');
  gTop.addColorStop(1,    'rgba(13,10,11,0)');
  ctx.fillStyle = gTop; ctx.fillRect(0, HEADER_H, 1080, 420);

  // ── 4. Gradiente inferior (legibilidad título) ────────────────────────────
  const gBot = ctx.createLinearGradient(0, 440, 0, 1080 - FOOTER_H);
  gBot.addColorStop(0,    'rgba(13,10,11,0)');
  gBot.addColorStop(0.38, 'rgba(13,10,11,0.70)');
  gBot.addColorStop(1,    'rgba(13,10,11,0.97)');
  ctx.fillStyle = gBot; ctx.fillRect(0, 440, 1080, 1080 - FOOTER_H - 440);

  // ── 5. HEADER FUCSIA ─────────────────────────────────────────────────────
  ctx.fillStyle = FUCSIA; ctx.fillRect(0, 0, 1080, HEADER_H);
  ctx.fillStyle = BLANCO;
  ctx.font      = `bold 30px ${fHeader}`;
  ctx.textAlign = 'center';
  ctx.fillText('PASARELA STUDIO INTERNACIONAL', 540, 57);

  // ── 6. FOOTER FUCSIA ─────────────────────────────────────────────────────
  ctx.fillStyle = FUCSIA; ctx.fillRect(0, 1080 - FOOTER_H, 1080, FOOTER_H);
  ctx.fillStyle = BLANCO;
  ctx.font      = `bold 15px ${fHeader}`;
  ctx.textAlign = 'center';
  ctx.fillText('PASARELA STUDIO INTERNACIONAL  ·  pasarelastudiointer.com', 540, 1080 - FOOTER_H + 36);

  // ── 7. Word-wrap del título ───────────────────────────────────────────────
  const maxW    = 970;
  const words   = titulo.split(' ');
  let   tSize   = 68;
  let   lines   = [];
  let   lineH   = 0;
  const wrapLines = (sz) => {
    ctx.font = `bold ${sz}px ${fTitular}`;
    const ls = []; let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width > maxW) { if (cur) ls.push(cur); cur = w; } else cur = t;
    }
    if (cur) ls.push(cur);
    return ls;
  };
  lines = wrapLines(tSize);
  if (lines.length > 4) { tSize = 52; lines = wrapLines(tSize); }
  lineH = Math.round(tSize * 1.22);
  ctx.font = `bold ${tSize}px ${fTitular}`;

  // ── 8. Posición ancla título (zona inferior, sobre el footer) ────────────
  const titleBottom = 1080 - FOOTER_H - 24;
  const titleTop    = titleBottom - (lines.length - 1) * lineH;

  // ── 9. Badge EDITORIAL + fecha ────────────────────────────────────────────
  const badgeY = titleTop - 94;
  const badgeX = 52, badgeW = 130, badgeH = 32;
  ctx.fillStyle = FUCSIA;
  ctx.beginPath(); ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 5); ctx.fill();
  ctx.fillStyle = BLANCO;
  ctx.font      = `bold 13px ${fHeader}`;
  ctx.textAlign = 'left';
  ctx.fillText('EDITORIAL', badgeX + 16, badgeY + 22);
  const fechaStr = fecha || new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.font      = `12px ${fHeader}`;
  ctx.textAlign = 'right';
  ctx.fillText(fechaStr, 1028, badgeY + 22);

  // ── 10. Línea dorada sobre el título ────────────────────────────────────
  ctx.fillStyle = GOLD; ctx.fillRect(52, titleTop - 16, 80, 3);

  // ── 11. TÍTULO principal ─────────────────────────────────────────────────
  ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 14;
  ctx.fillStyle = BLANCO;
  ctx.font      = `bold ${tSize}px ${fTitular}`;
  ctx.textAlign = 'left';
  let ty = titleTop;
  for (const ln of lines) { ctx.fillText(ln, 52, ty); ty += lineH; }
  ctx.shadowBlur = 0;

  return canvas.toBuffer('image/png');
}

function publicarStoryFacebook(imageUrl) {
  if (!FB_PAGE_TOKEN || !imageUrl) return Promise.resolve(null);
  const postData = new URLSearchParams({ url: imageUrl, access_token: FB_PAGE_TOKEN });
  return new Promise((resolve) => {
    const postBody = postData.toString();
    const opts = { hostname: 'graph.facebook.com', path: '/v19.0/' + FB_PAGE_ID + '/photo_stories', method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(postBody) } };
    const r = https.request(opts, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { const p = JSON.parse(d); if (p.id) { console.log('[Story] OK:', p.id); resolve(p.id); } else { console.error('[Story] Error:', JSON.stringify(p)); resolve(null); } } catch(e) { resolve(null); } });
    });
    r.on('error', () => resolve(null));
    r.write(postBody); r.end();
  });
}


// ── ROXETTE_REFERENCE FASE 2 — MASTER D: TECH LIFESTYLE ────────────────────────────────────────────────────────────
// generarEscenaRoxetteTechAI: genera escena tech/lifestyle usando las fotos reales de Roxette.
// COMPLETAMENTE AISLADA — no modifica Masters A, B, C, FANCY_STATE, ni producción.
async function generarEscenaRoxetteTechAI({ category, visualFamily, editorialType, intention, searchTerm, visualDecision } = {}) {
  const _path = require('path');
  const _fs   = require('fs');

  try {
    const refs = getRoxetteReferences();
    if (!refs.ok) {
      console.log('[ RoxetteTechAI ] Referencias incompletas — abortando. Faltantes:', refs.missing);
      return null;
    }
    console.log('[ RoxetteTechAI ] Referencias OK:', refs.count, 'archivos');

    const { Blob } = require('buffer');
    const basePath  = _path.join(__dirname, 'assets', 'fancy', 'roxette');
    const form      = new FormData(); // native FormData — Node 18+

    const techPrompt = `Create a highly photorealistic modern lifestyle editorial photograph
using the provided photographs as the primary identity references for the woman.

IDENTITY — PRESERVE THE PERSON, CHANGE THE SCENE:
The reference images show the person whose identity must be preserved.
Treat them as identity references, not as inspiration for a similar-looking model.
This must look like the same person photographed during a real technology and productivity moment.
Preserve her distinctive facial appearance, facial proportions, hair, skin appearance,
and recognizable visual characteristics.
Do not redesign, reinterpret, or idealize her face.
Do not substitute another woman with similar coloring or styling.
Identity preservation has absolute priority over art direction and styling.

SCENE — TECH LIFESTYLE WORKSPACE EDITORIAL:
A bright, stylish contemporary home-office or creative workspace.
Natural daylight from a window. Modern desk. Cream, white and warm neutral environment.
Subtle wood details. Small natural Fancy touches may appear: a fuchsia notebook,
a small fuchsia accessory, yellow flowers, or a warm yellow decorative accent (use sparingly).
The environment should feel modern, bright, feminine, productive, creative, aspirational and organized.
NOT a corporate office. NOT a gaming setup. NOT a dark tech room. NOT a product catalog.

PRIMARY ACTION:
Roxette is naturally seated at the desk actively using a modern laptop.
She may have one hand on the laptop or trackpad while looking toward the screen
or naturally interacting with her workspace.
She should appear to be DOING something: typing, reviewing content, using the trackpad.
Choose ONE primary action. Do NOT have her simply sitting and smiling at the camera.
Avoid exaggerated influencer poses.
The scene communicates: technology makes my day easier.

SECONDARY TECH OBJECTS:
Integrate naturally into the workspace: a modern laptop anchoring the action,
a smartphone nearby, wireless headphones or earbuds as a detail.
All technology objects are completely generic — no Apple logo, no Samsung logo,
no Google logo, no recognizable brand marks, no product names, no ASIN, no price,
no discount, no ratings. Do not make every device equally prominent.
The laptop should anchor the action. Other technology appears as lifestyle details.

ROXETTE WARDROBE:
Modern casual-chic styling. Light blouse or fitted neutral top,
straight-leg jeans or elegant casual trousers, subtle gold accessories.
Do NOT reuse the exact cream blazer from Master A, the beauty look from Master B,
or the exact home outfit from Master C. Each Master tells a different story.

COMPOSITION — MEDIUM-WIDE ASYMMETRIC RIGHT:
Square format 1:1. Medium-wide lifestyle framing — we need to understand Roxette, workspace and technology.
Roxette and primary action occupy the RIGHT 55–65% of the frame.
LEFT 35–45%: natural editorial space with real environmental depth —
window light, desk surface, plant, wall, shelving, soft workspace depth.
This left space should feel photographic and uncluttered for future Fancy brand typography.
Do NOT create an artificial blank panel. Do NOT create split screen. Do NOT center Roxette.
Do NOT create a close-up portrait.

VISUAL PRIORITY ORDER:
1. Roxette identity. 2. Believable lifestyle action. 3. Beautiful workspace.
4. Technology. 5. Future branding space.
Technology must support the story, not overpower Roxette.

ABSOLUTE PROHIBITIONS:
NO text. NO logos. NO watermarks. NO brand names. NO labels.
NO graphic overlays. NO split screen. NO product catalog look.
NO corporate office. NO gaming setup. NO dark tech room.
Full face clearly visible. Complete head visible. Eyes visible.
Do not convert this into a close-up portrait.`;

    form.append('model', 'gpt-image-2');
    form.append('prompt', techPrompt);
    form.append('n', '1');
    form.append('size', '1024x1024');
    form.append('quality', 'high');

    for (const filename of refs.files) {
      const fullPath = _path.join(basePath, filename);
      const imgBuf   = _fs.readFileSync(fullPath);
      const blob     = new Blob([imgBuf], { type: 'image/jpeg' });
      form.append('image[]', blob, filename);
      console.log('[ RoxetteTechAI ] Referencia cargada:', filename, imgBuf.length, 'bytes');
    }

    console.log('[ RoxetteTechAI ] Enviando a OpenAI /v1/images/edits...');
    const r = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY
      },
      body: form
    });

    const j = await r.json();

    if (!j.data || !j.data[0] || !j.data[0].b64_json) {
      console.log('[ RoxetteTechAI ] OpenAI no devolvio b64_json. Respuesta:', JSON.stringify(j).slice(0, 300));
      return null;
    }

    const buf = Buffer.from(j.data[0].b64_json, 'base64');

    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      console.log('[ RoxetteTechAI ] Buffer recibido no es PNG valido.');
      return null;
    }

    console.log('[ RoxetteTechAI ] Tech scene generada. Tamano:', buf.length, 'bytes');
    return buf;

  } catch (err) {
    console.log('[ RoxetteTechAI ] Error en generarEscenaRoxetteTechAI:', err.message);
    return null;
  }
}


function derivarProductoFancy(category) {
  const c = (category || '').toLowerCase();
  if (c.includes('tacón') || c.includes('tacon') || c.includes('zapato'))
    return 'elegant fashion heels or trendy shoes — NOT a handbag';
  if (c.includes('bolso') || c.includes('cartera'))
    return 'structured designer-look handbag, prominently featured';
  if (c.includes('joyería') || c.includes('joyeria') || c.includes('joya'))
    return 'fine jewelry set or elegant accessories';
  if (c.includes('maquillaje') || c.includes('beauty'))
    return 'beauty products or makeup set, elegantly styled';
  if (c.includes('skincare') || c.includes('piel'))
    return 'skincare bottle or serum, styled editorially';
  if (c.includes('organiza') || c.includes('hogar'))
    return 'elegant home organizer or stylish storage solution';
  if (c.includes('tecnolog') || c.includes('tech') || c.includes('digital'))
    return 'useful modern technology accessory for everyday productivity';
  if (c.includes('vestido') || c.includes('look'))
    return 'elegant dress or complete stylish outfit';
  if (c.includes('casual') || c.includes('ropa'))
    return 'stylish casual chic everyday outfit';
  if (c.includes('trabajo') || c.includes('oficina'))
    return 'professional work tote bag or laptop bag';
  if (c.includes('regalo'))
    return 'curated gift set or fashion accessories for women';
  return null;
}

// ── FANCY COVER ORCHESTRATOR — ejecutarCoverFancy —————————————————————————
// ── FANCY COVER ORCHESTRATOR — ejecutarCoverFancy ─────────────────────────────────
// Orquestador único del pipeline visual + copy.
// INPUT:  { category, editorialType, intention, searchTerm, recentVisuals }
// OUTPUT: { imageBuffer, copy: { headline, microtext, caption, cta, hashtags }, decision }
// Imagen + copy corren en paralelo (Promise.all).
// Producción: REAL_LIFESTYLE / PRODUCT_HERO → generarEscenaFancyAI.
// Las referencias de Roxette permanecen solo en rutas de prueba aisladas.
// NO conectar a producción ni a Facebook hasta autorización de Clara.
async function ejecutarCoverFancy({ category, editorialType, intention, searchTerm, recentVisuals = [] }) {
  const _fs = require('fs');
  let tmpPath = null;

  try {
    // ── 1. Visual Director ────────────────────────────────────────────────────────────
    const decision = dirigirVisualFancy({ editorialType, category, intention, searchTerm, recentVisuals });
    console.log('[ CoverFancy ] Decision → label:', decision.visualLabel,
      '| strategy:', decision.humanStrategy,
      '| family:', decision.visualFamily);

    // ── 2. Resolver input normalizado ───────────────────────────────────────────────
    const visualInput = resolverInputVisualFancy({ decision, category, searchTerm, editorialType, intention });

    // ── 3. Imagen + Copy en paralelo ─────────────────────────────────────────────────
    const generarImagen = () => {
      const { humanStrategy, visualFamily } = decision;
      // Guardia de producción: incluso una decisión heredada nunca usa referencias de Roxette.
      const productionStrategy = humanStrategy === FANCY_HUMAN_STRATEGY.ROXETTE
        ? FANCY_HUMAN_STRATEGY.PRODUCT_HERO
        : humanStrategy;
      const primaryObject = derivarProductoFancy(category) || decision.primaryObject;
      return generarEscenaFancyAI({ ...visualInput, humanStrategy: productionStrategy, primaryObject });
    };

    const [rawBuffer, rawCopy] = await Promise.all([
      generarImagen(),
      generarCopyFancy(editorialType, { tema: category, emoji: '' }, intention)
    ]);

    if (!rawBuffer) {
      console.log('[ CoverFancy ] Generador de imagen devolvió null. Abortando.');
      return null;
    }

    // ── 4. Parsear copy ─────────────────────────────────────────────────────────────
    const copy = parsearCopyFancy(rawCopy);
    console.log('[ CoverFancy ] Copy parseado → headline:', copy.headline);

    // ── 5. Buffer a /tmp ───────────────────────────────────────────────────────────────
    tmpPath = '/tmp/fancy-cover-' + Date.now() + '.png';
    _fs.writeFileSync(tmpPath, rawBuffer);
    console.log('[ CoverFancy ] Imagen base guardada en tmp:', tmpPath);

    // ── 6. Brand Renderer V3 ──────────────────────────────────────────────────────────
    const imageBuffer = await generarCoverFancyV3({
      imageBuffer: tmpPath,
      visualLabel: decision.visualLabel || editorialType,
      headline:    copy.headline  || 'FANCY BY ROXETTE',
      microtext:   copy.microtext || ''
    });

    if (!imageBuffer) {
      console.log('[ CoverFancy ] generarCoverFancyV3 devolvió null.');
      return null;
    }

    console.log('[ CoverFancy ] Pipeline completo. Buffer final:', imageBuffer.length, 'bytes');
    return { imageBuffer, copy, decision };

  } catch (err) {
    console.log('[ CoverFancy ] Error:', err.message);
    return null;
  } finally {
    if (tmpPath) { try { require('fs').unlinkSync(tmpPath); } catch(e) {} }
  }
}


function adaptarCaptionFancyInstagram(caption) {
  return String(caption || '')
    .replace(/🔗\s*https?:\/\/\S+/g, '🔗 Encuentra la selección en el enlace de nuestro perfil.')
    .trim();
}

async function obtenerInstagramVinculado(pageConfig, pageToken) {
  const url = `https://graph.facebook.com/v19.0/${pageConfig.id}`
    + `?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(pageToken)}`;
  const response = await fetch(url);
  const data = await response.json();
  if (data.error) throw new Error('Instagram connection: ' + data.error.message);
  return data.instagram_business_account || null;
}

async function obtenerUrlFotoFacebook(photoId, pageToken) {
  const url = `https://graph.facebook.com/v19.0/${photoId}`
    + `?fields=images&access_token=${encodeURIComponent(pageToken)}`;
  const response = await fetch(url);
  const data = await response.json();
  if (data.error) throw new Error('Facebook photo URL: ' + data.error.message);
  const images = Array.isArray(data.images) ? data.images : [];
  const image = images.find(item => item && item.source);
  if (!image) throw new Error('Facebook no devolvió una URL pública para la imagen');
  return image.source;
}

async function esperarContenedorInstagram(creationId, pageToken) {
  for (let intento = 1; intento <= 5; intento++) {
    const url = `https://graph.facebook.com/v19.0/${creationId}`
      + `?fields=status_code,status&access_token=${encodeURIComponent(pageToken)}`;
    const response = await fetch(url);
    const data = await response.json();
    if (data.error) throw new Error('Instagram container status: ' + data.error.message);
    if (data.status_code === 'FINISHED') return;
    if (data.status_code === 'ERROR' || data.status_code === 'EXPIRED') {
      throw new Error('Instagram container: ' + (data.status || data.status_code));
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Instagram container no estuvo listo a tiempo');
}

async function publicarFancyInstagram({ pageConfig, pageToken, photoId, caption }) {
  const instagram = await obtenerInstagramVinculado(pageConfig, pageToken);
  if (!instagram || !instagram.id) {
    console.log('[Fancy Instagram] Cuenta profesional no vinculada o no visible para el token');
    return { ok: false, reason: 'instagram_not_linked' };
  }

  const imageUrl = await obtenerUrlFotoFacebook(photoId, pageToken);
  const mediaParams = new URLSearchParams({
    image_url: imageUrl,
    caption: adaptarCaptionFancyInstagram(caption),
    access_token: pageToken
  });
  const mediaResponse = await fetch(`https://graph.facebook.com/v19.0/${instagram.id}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: mediaParams.toString()
  });
  const mediaData = await mediaResponse.json();
  if (mediaData.error) throw new Error('Instagram media: ' + mediaData.error.message);
  if (!mediaData.id) throw new Error('Instagram no devolvió creation_id');

  await esperarContenedorInstagram(mediaData.id, pageToken);

  const publishParams = new URLSearchParams({
    creation_id: mediaData.id,
    access_token: pageToken
  });
  const publishResponse = await fetch(`https://graph.facebook.com/v19.0/${instagram.id}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: publishParams.toString()
  });
  const publishData = await publishResponse.json();
  if (publishData.error) throw new Error('Instagram publish: ' + publishData.error.message);

  console.log('[Fancy Instagram] ✅ Publicado | media id:', publishData.id, '| usuario:', instagram.username || instagram.id);
  return { ok: true, id: publishData.id, username: instagram.username || null };
}

async function publicarCoverParaPagina(pageConfig, titulo, opciones = {}) {
  if (!pageConfig.token || !pageConfig.id) {
    console.log('[MultiPage] Token o ID faltante para:', pageConfig.nombre);
    return;
  }
  try {
    // Generar caption con la voz del nicho
    const esFe         = pageConfig.tipo === 'fe';
    const esAmor       = pageConfig.tipo === 'amor';
    const esFancy      = pageConfig.tipo === 'fancy';
    const esTrabajando = pageConfig.tipo === 'trabajando';
    // Fancy Commerce Engine — lógica movida a funciones globales (elegirTipoEditorialFancy, etc.)
    console.log('[MultiPage] tipo:', pageConfig.tipo, '| esFe:', esFe, '| esAmor:', esAmor, '| nombre:', pageConfig.nombre);
    const temaActual = pageConfig.temas && pageConfig.temas.length ? pageConfig.temas[Math.floor(Math.random() * pageConfig.temas.length)] : titulo;
    const formatoAmor = 'Responde en este formato exacto (sin comillas, sin asteriscos, sin texto adicional):\nSCENE: [describe in English a specific romantic scene for the Amor Es chibi couple — location, lighting, specific action, emotion — max 200 chars]\nGANCHO: [frase gancho max 7 palabras en español, mayúsculas, impactante, 2ª persona]\nREFLEXION: [una sola línea poética emotiva max 12 palabras, español, minúsculas]\nMICROHISTORIA: [2 a 3 líneas en segunda persona, emotivas, sin hashtags — narra el momento como si le hablaras directamente a ella]\nCTA: [pregunta conversacional corta para invitar a comentar, español]\nPILAR: [elige uno: amor de pareja | amor propio | relaciones sanas | pequeños gestos cotidianos | sanar y dejar ir | familia y complicidad]\nHASHTAGS: ' + (pageConfig.hashtags || '#AmarEs #AmorPropio') + ' — escoge máximo 3 hashtags relevantes al pilar elegido, sin repetición';
    const formatoFe = 'Responde en este formato exacto (sin comillas ni asteriscos):\nAFIRMACION: [frase corta tipo "SOY..." o "TENGO..." máx 6 palabras]\nHERO: [1 a 3 palabras clave poderosas en mayúsculas, ej: EN CRISTO, PAZ, ORO]\nVERSICULO: [cita bíblica real completa relacionada, máx 120 caracteres]\nREFERENCIA: [libro capítulo:versículo, ej: Juan 3:16]\nCAPTION: [1 o 2 frases inspiradoras para el post de Facebook]\nHASHTAGS: ' + (pageConfig.hashtags || '#Fe #Biblia');
    const formatoGenerico = 'Responde en este formato exacto (sin comillas ni asteriscos):\nCOVER: [frase de MÁXIMO 4 PALABRAS en español — solo sustantivos/adjetivos poderosos]\nCAPTION: [2 líneas reflexivas o inspiradoras]\nHASHTAGS: ' + (pageConfig.hashtags || '#Inspiracion #Reflexion #Vida');
    const pilarTrabajando = esTrabajando ? elegirPilarTrabajando() : null;
    // Pool de hashtags — seleccionar 3-5 relevantes al pilar
    const hashPoolTrab = (pageConfig.hashtags || '#TrabajarDesdeCasa #EmprendimientoLatino #MujeresEmprendedoras').split(' ');
    const hashSampleTrab = hashPoolTrab.sort(() => 0.5 - Math.random()).slice(0, 5).join(' ');
    const formatoTrabajando = `Eres una mujer hablando con otra mujer. Cercana, inteligente, práctica. Sin lenguaje de gurú, sin clichés, sin promesas exageradas.
VOZ: Puede provocar y desafiar, pero NUNCA regañar. Evita frases agresivas como "eso es mentira", "deja de poner excusas", "si no lo haces es porque no quieres". Prefiere: "nadie empieza con todo listo", "empezar imperfecta también es empezar", "no necesitas tener todo resuelto para comenzar".
PILAR OBLIGATORIO PARA ESTA PUBLICACIÓN: ${pilarTrabajando}
Genera exactamente este formato (sin comillas, sin asteriscos, SIN incluir las etiquetas en el texto final — solo úsalas para estructurar tu respuesta):
GANCHO: [pregunta, contradicción o afirmación que detenga el scroll — máx 10 palabras — firme y cercana, nunca agresiva — ejemplos: "¿Y si no te falta talento, sino empezar?", "Estar ocupada no significa estar avanzando.", "Nadie empieza con todo listo."]
REVELACION: [1-3 frases que desarrollen el gancho — clara, útil, realista, práctica — escribe el texto directamente sin repetir la palabra REVELACION — aprox 30-60 palabras]
CTA: [escribe directamente el llamado a acción sin la palabra CTA — varía el tipo: invita a comentar / guardar / compartir / hacer algo hoy — máx 20 palabras]
HASHTAGS: [exactamente 3-5 hashtags relevantes al pilar ${pilarTrabajando} — de este pool: ${hashSampleTrab}]`;

    // Fancy usa su propio flujo de copy (generarCopyFancy) — se salta la llamada principal
    let caption = '';
    if (!esFancy) {
      const captionPayload = JSON.stringify({
        model: 'claude-sonnet-4-6', max_tokens: esAmor ? 520 : esFe ? 220 : esTrabajando ? 350 : 200,
        system: pageConfig.voice + ' ' + (esFe ? formatoFe : esAmor ? formatoAmor : esTrabajando ? formatoTrabajando : formatoGenerico),
        messages: [{ role: 'user', content: 'Tema: ' + temaActual + (esFe && opciones.franjaFe ? '\n' + opciones.franjaFe.guia : '') }]
      });
      caption = await new Promise((resolve, reject) => {
        const opts = { hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(captionPayload) } };
        const r = https.request(opts, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d).content?.[0]?.text || ''); } catch(e) { reject(e); } }); });
        r.on('error', reject); r.write(captionPayload); r.end();
      });
      if (!caption) { console.error('[MultiPage] Caption vacío para:', pageConfig.nombre); return; }
    }
    // Extraer campos según tipo
    let coverBuffer;
    let captionTexto = '';
    let fancyAnalyticsContext = null;
    if (esFe) {
      const afirmMatch    = caption.match(/AFIRMACION:\s*(.+)/i);
      const heroMatch     = caption.match(/HERO:\s*(.+)/i);
      const versMatch     = caption.match(/VERSICULO:\s*(.+)/i);
      const refMatch      = caption.match(/REFERENCIA:\s*(.+)/i);
      const capMatch      = caption.match(/CAPTION:\s*([\s\S]+?)(?=HASHTAGS:|$)/i);
      const afirmacion    = afirmMatch  ? afirmMatch[1].trim()  : 'SOY AMADO';
      const hero          = heroMatch   ? heroMatch[1].trim()   : 'POR DIOS';
      const versiculo     = versMatch   ? versMatch[1].trim()   : '';
      const referencia    = refMatch    ? refMatch[1].trim()    : '';
      captionTexto        = capMatch    ? capMatch[1].trim()    : '';
      console.log('[MultiPage-FE] Afirmacion:', afirmacion, '| Hero:', hero, '| Ref:', referencia);
      const imagenFe = await MaravillasV1.generarImagenFeAI({ hero, franjaKey: opciones.franjaFe && opciones.franjaFe.key });
      coverBuffer = imagenFe ? await generarCoverFe(pageConfig.branding, afirmacion, hero, versiculo, referencia, imagenFe) : null;
      captionTexto = captionTexto + '\n\n' + MaravillasV1.ctaFe();
      opciones._feDatos = { afirmacion, referencia };
      if (opciones.soloVistaPrevia) { opciones._vistaPrevia = { coverBuffer, captionTexto, afirmacion, hero, versiculo, referencia }; return; }
    } else if (esAmor) {
      const sceneMatch   = caption.match(/SCENE:\s*(.+)/i);
      const ganchoMatch  = caption.match(/GANCHO:\s*(.+)/i);
      const reflexMatch  = caption.match(/REFLEXION:\s*(.+)/i);
      const mhMatch      = caption.match(/MICROHISTORIA:\s*([\s\S]+?)(?=CTA:|HASHTAGS:|$)/i);
      const ctaMatch     = caption.match(/CTA:\s*(.+)/i);      const hashMatch    = caption.match(/HASHTAGS:\s*(.+)/i);
      const dallePrompt  = sceneMatch  ? sceneMatch[1].trim()  : 'cute chibi couple sharing a tender moment, park, warm afternoon';
      const gancho       = ganchoMatch ? ganchoMatch[1].trim() : titulo.substring(0, 40);
      const reflexion    = reflexMatch ? reflexMatch[1].trim() : '';
      const microhistoria = mhMatch   ? mhMatch[1].trim()     : '';
      const ctaTexto     = ctaMatch   ? ctaMatch[1].trim()    : '';
      const hashTexto    = hashMatch  ? hashMatch[1].trim()   : pageConfig.hashtags || '#AmarEs #AmorPropio';
      // Deduplicar hashtags — evitar repetición
      const hashArr = [...new Set((hashTexto || '').split(/\s+/).filter(h => h.startsWith('#')))].slice(0,4).join(' ');
      captionTexto = microhistoria + (ctaTexto ? '\n\n' + ctaTexto : '') + '\n\n— ' + (pageConfig.branding.footerLinea1 || 'Amar es') + ' ✨\n\n' + hashArr;
      console.log('[AmarEs] SCENE:', dallePrompt);
      console.log('[AmarEs] GANCHO:', gancho);
      console.log('[AmarEs] Llamando gpt-image-1...');
      coverBuffer = await generarCoverAmarEs(pageConfig.branding, gancho, reflexion, dallePrompt);
    } else if (esFancy) {
      // ── Fancy Commerce Engine Fase 2 ─────────────────────────────────────
      const categoriaForzada = opciones.fancyCollection === 'TECH'
        ? FANCY_CATEGORIAS.find(c => resolverColeccionFancy(c).key === 'TECH')
        : null;
      const tipoEditorial  = categoriaForzada ? 'ESSENTIAL' : elegirTipoEditorialFancy();
      const categoria      = categoriaForzada || elegirCategoriaFancy(tipoEditorial);
      const intencion      = elegirIntencionCompraFancy(tipoEditorial, categoria);
      console.log('[Fancy] tipoEditorial:', tipoEditorial, '| cat:', categoria.tema, '| intencion:', intencion);
      // ── FANCY VISUAL ENGINE 2.0 ──────────────────────────────────────────────
      const searchTerm   = construirSearchTermFancy(categoria, intencion);
      const fancyResult  = await ejecutarCoverFancy({
        category:      categoria.tema,
        editorialType: tipoEditorial,
        intention:     intencion,
        searchTerm
      });

      coverBuffer  = fancyResult.imageBuffer;

      const capTexto  = (fancyResult.copy.caption   || '').trim().replace(/#\S+/g, '').replace(/\n{3,}/g, '\n\n').trim();
      const ctaTexto  = (fancyResult.copy.cta        || '').trim();
      const hashArr   = [...new Set(
        (fancyResult.copy.hashtags || '#FancyByRoxette #Moda').split(/\s+/).filter(h => h.startsWith('#'))
      )].slice(0, 4).join(' ');

      const storefrontPost = construirCaptionFancyStorefront({
        caption: capTexto,
        cta: ctaTexto,
        hashtags: hashArr
      }, categoria);
      captionTexto = storefrontPost.caption;
      console.log('[Fancy] ejecutarCoverFancy OK | strategy:', fancyResult.decision?.humanStrategy, '| family:', fancyResult.decision?.visualFamily);
      fancyAnalyticsContext = { tipoEditorial, category: categoria.tema, intention: intencion, visualStrategy: fancyResult.decision?.humanStrategy || fancyResult.decision?.visualFamily || null, headline: fancyResult.copy?.headline || null, microtext: fancyResult.copy?.microtext || null, affiliateUrlPresent: Boolean(storefrontPost.url), productionBudgetId: fancyResult.productionBudgetId || storefrontPost.productionBudgetId || null };
      // ── FIN FANCY VISUAL ENGINE 2.0 ──────────────────────────────────────────
    } else if (esTrabajando) {
      const ganchoMatch = caption.match(/GANCHO:\s*(.+)/i);
      const revelMatch  = caption.match(/REVELACION:\s*([\s\S]+?)(?=CTA:|HASHTAGS:|$)/i);
      const ctaMatch    = caption.match(/CTA:\s*(.+)/i);
      const hashMatch   = caption.match(/HASHTAGS:\s*(.+)/i);
      // Gancho: nunca usar fallback de otras páginas — fallback exclusivo Trabajando
      const GANCHO_FALLBACK_TRAB = 'EMPIEZA CON LO QUE TIENES';
      const MARCAS_PROHIBIDAS_TRAB = /pasarela|revista|fancy|amar\s*es|maravillas\s*del\s*reino/i;
      const ganchoRaw = ganchoMatch ? ganchoMatch[1].trim() : '';
      let gancho;
      if (!ganchoRaw) {
        console.error('[Trabajando] ⚠️ GANCHO ausente — usando fallback seguro');
        gancho = GANCHO_FALLBACK_TRAB;
      } else if (MARCAS_PROHIBIDAS_TRAB.test(ganchoRaw)) {
        console.error('[Trabajando] 🚫 GANCHO contaminado con marca ajena:', ganchoRaw, '— usando fallback');
        gancho = GANCHO_FALLBACK_TRAB;
      } else {
        gancho = ganchoRaw;
      }
      // Limpiar etiquetas internas si el modelo las incluyó en el texto
      const stripLabel = (t) => (t || '').replace(/^(REVELACION|CTA|ACTION|COMMENT|SAVE|SHARE|COMMUNITY|GANCHO|HASHTAGS)\s*:\s*/i, '').trim();
      const revelTexto  = stripLabel(revelMatch  ? revelMatch[1].trim()  : '');
      const ctaTexto    = stripLabel(ctaMatch    ? ctaMatch[1].trim()    : '');
      // Hashtags: solo los del modelo, deduplicados, máximo 5 total (sin concatenar pageConfig)
      const hashTexto   = hashMatch ? hashMatch[1].trim() : hashSampleTrab || '#TrabajarDesdeCasa #EmprendimientoLatino';
      const hashArr     = [...new Set(hashTexto.split(/\s+/).filter(h => h.startsWith('#')))].slice(0, 5).join(' ');
      // Copy: REVELACION + CTA + HASHTAGS (el gancho ya va en la imagen, no repetir)
      captionTexto = revelTexto + (ctaTexto ? '\n\n' + ctaTexto : '') + '\n\n' + hashArr;
      // ── Validación antes de publicar ──────────────────────────────────────
      const LABELS_INTERNAS_TRAB = /\b(GANCHO|REVELACION|CTA|ACTION|COMMENT|SAVE|SHARE|COMMUNITY|PILAR|HASHTAGS)\s*:/i;
      const hashFinalArr = hashArr.split(/\s+/).filter(h => h.startsWith('#'));
      const trabajandoOk = gancho && gancho.trim()
        && revelTexto && revelTexto.trim()
        && ctaTexto && ctaTexto.trim()
        && hashFinalArr.length >= 3 && hashFinalArr.length <= 5
        && !LABELS_INTERNAS_TRAB.test(revelTexto)
        && !LABELS_INTERNAS_TRAB.test(ctaTexto);
      if (!trabajandoOk) {
        console.error('[Trabajando] 🚫 VALIDACIÓN FALLIDA — publicación cancelada');
        console.error('[Trabajando] gancho:', gancho, '| revelChars:', revelTexto.length, '| ctaChars:', ctaTexto.length, '| hashtags:', hashFinalArr.length);
        return;
      }
      console.log('[Trabajando] PILAR:', pilarTrabajando, '| GANCHO:', gancho);
      coverBuffer = await generarCoverTrabajando(pageConfig.branding, gancho);
    } else {
      console.error('[MultiPage] Tipo no reconocido:', pageConfig.tipo, '— abortando');
      return;
    }
    if (!coverBuffer) {
      console.error('[MultiPage] No se generó imagen para:', pageConfig.nombre, '— abortando');
      return;
    }
    console.log('[MultiPage] Caption generado para:', pageConfig.nombre, '— publicando cover...');
    // Intercambiar por page token largo
    let pageToken = pageConfig.token;
    try {
      const tr = await fetch(`https://graph.facebook.com/v19.0/${pageConfig.id}?fields=access_token&access_token=${pageConfig.token}`);
      const td = await tr.json();
      if (td.access_token) pageToken = td.access_token;
    } catch(e) {}
    const FormData = require('form-data');
    const form = new FormData();
    form.append('caption', (esTrabajando || esFancy) ? captionTexto : captionTexto + '\n\n' + pageConfig.hashtags);
    form.append('access_token', pageToken);
    form.append('source', coverBuffer, { filename: 'cover.jpg', contentType: 'image/jpeg' });
    const facebookResult = await new Promise((resolve, reject) => {
      form.submit(`https://graph.facebook.com/v19.0/${pageConfig.id}/photos`, (err, res) => {
        if (err) return reject(err);
        let body = '';
        res.on('data', c => body += c);
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            if (json.error) {
              console.error('[MultiPage] FB error en', pageConfig.nombre, ':', json.error.message);
              reject(new Error(json.error.message));
            } else {
              console.log('[MultiPage] Cover publicado en:', pageConfig.nombre, '| post id:', json.id, '|', titulo);
              resolve(json);
            }
          } catch(e) { reject(e); }
        });
      });
    });

    if (esFancy && facebookResult && facebookResult.id && fancyAnalyticsContext) {
      try {
        const savedObservation = await fancyPublicationObserver.observeFacebookPublication({ ...fancyAnalyticsContext, externalPostId: facebookResult.id });
        console.log('[Fancy Analytics] Observación Facebook guardada | id:', savedObservation?.id, '| post:', facebookResult.id);
      } catch (analyticsError) {
        console.error('[Fancy Analytics] Error aislado:', analyticsError.message);
      }
    }

    // Instagram es un segundo destino independiente. Un error aquí nunca
    // revierte ni bloquea la publicación que ya se completó en Facebook.
    if (esFancy && facebookResult && facebookResult.id) {
      try {
        await publicarFancyInstagram({
          pageConfig,
          pageToken,
          photoId: facebookResult.id,
          caption: captionTexto
        });
      } catch (instagramError) {
        console.error('[Fancy Instagram] Error aislado:', instagramError.message);
      }
    }
    // Amar es: copia en Instagram (aislada; solo con AMAR_ES_INSTAGRAM_ENABLED=yes).
    if (esAmor && facebookResult && facebookResult.id) {
      await require('./src/services/AmarEsInstagramV1').publicarFotoDeFacebook({ photoId: facebookResult.id, pageToken, caption: captionTexto });
    }
    // Maravillas del Reino: copia en Instagram (aislada; solo con MARAVILLAS_INSTAGRAM_ENABLED=yes).
    if (esFe && facebookResult && facebookResult.id) {
      await require('./src/services/MaravillasInstagramV1').publicarFotoDeFacebook({ photoId: facebookResult.id, pageToken, caption: captionTexto + '\n\n' + pageConfig.hashtags });
    }
    return facebookResult;
  } catch(e) { console.error('[MultiPage] Error en', pageConfig.nombre, ':', e.message); }
}

function publicarEnFacebook(titulo, contenido, urlArticulo, imagen) {
  if (!FB_PAGE_TOKEN) { console.log('[Facebook] Token no configurado — saltando'); return Promise.resolve(null); }
  const resumen = contenido.replace(/[\r\n]+/g, ' ').substring(0, 220) + '...';
  const mensaje = titulo + '\n\n' + resumen + '\n\nLee el articulo completo en PASARELA →';
  const postData = new URLSearchParams({ message: mensaje, link: urlArticulo, access_token: FB_PAGE_TOKEN });
  return new Promise((resolve) => {
    const postBody = postData.toString();
    const opts = {
      hostname: 'graph.facebook.com',
      path: '/v19.0/' + FB_PAGE_ID + '/feed',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(postBody) },
    };
    const r = https.request(opts, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(d);
          if (parsed.id) { console.log('[Facebook] Publicado OK — post ID:', parsed.id); resolve(parsed.id); }
          else { console.error('[Facebook] Error:', JSON.stringify(parsed)); resolve(null); }
        } catch(e) { console.error('[Facebook] Parse error:', e.message); resolve(null); }
      });
    });
    r.on('error', e => { console.error('[Facebook] Network error:', e.message); resolve(null); });
    r.write(postBody);
    r.end();
  });
}


// Publicar FOTO en Facebook — alta monetizacion
function publicarFotoFacebook(imageUrl, caption) {
  if (!FB_PAGE_TOKEN || !imageUrl) { console.log('[FB Foto] Token o imagen faltante'); return Promise.resolve(null); }
  const postData = new URLSearchParams({ url: imageUrl, caption: caption, access_token: FB_PAGE_TOKEN });
  return new Promise((resolve) => {
    const postBody = postData.toString();
    const opts = {
      hostname: 'graph.facebook.com',
      path: '/v19.0/' + FB_PAGE_ID + '/photos',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(postBody) },
    };
    const r = https.request(opts, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(d);
          if (parsed.id) { console.log('[FB Foto] Publicada OK — ID:', parsed.id); resolve(parsed.id); }
          else { console.error('[FB Foto] Error:', JSON.stringify(parsed)); resolve(null); }
        } catch(e) { console.error('[FB Foto] Parse error:', e.message); resolve(null); }
      });
    });
    r.on('error', e => { console.error('[FB Foto] Network error:', e.message); resolve(null); });
    r.write(postBody);
    r.end();
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

  // GET /noticias
  if (req.method === 'GET' && req.url === '/noticias') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ noticias: cacheNoticias, actualizadas: new Date(ultimaActualizacion).toISOString() }));
    return;
  }

  // GET /blog — leer posts desde PostgreSQL
  if (req.method === 'GET' && req.url === '/blog') {
    pool.query('SELECT * FROM noticias WHERE publicado = true ORDER BY created_at DESC')
      .then(result => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result.rows));
      })
      .catch(e => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      });
    return;
  }
  // GET /test-pexels — verifica Pexels API y muestra imagen generada (sin publicar)
  if (req.method === 'GET' && req.url.startsWith('/test-pexels')) {
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const cat    = (params.get('cat') || 'MODA').toUpperCase();
      const titulo = params.get('titulo') || 'ELEGANCIA LATINA';
      const imgUrl = await getImagenCategoria(cat);
      const buffer = await generarCoverPasarela(titulo, imgUrl);
      console.log('[test-pexels] imagen:', imgUrl.substring(0, 80));
      res.writeHead(200, { 'Content-Type': 'image/png', 'X-Pexels-Url': imgUrl.substring(0, 120) });
      res.end(buffer);
    } catch(e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
    return;
  }

  // GET /test-cover — preview cover sin publicar en Facebook
  if (req.method === 'GET' && req.url === '/test-cover') {
   try {
     const buffer = await generarCoverPasarela('Elegancia latina. Poder. Transformación.');
     res.writeHead(200, { 'Content-Type': 'image/png' });
     res.end(buffer);
   } catch(e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e.message }));
   }
   return;
 }

  // GET /test-blog-facebook — prueba el flujo completo: RSS imagen real + articulo + link
  if (req.method === 'GET' && req.url === '/test-blog-facebook') {
    try {
      if (cacheNoticias.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Cache RSS vacio, espera 30s y reintenta' }));
        return;
      }
      // Elegir noticia con imagen
      const conImagen = cacheNoticias.filter(n => n.imagen && n.imagen.startsWith('http'));
      const noticia = conImagen.length > 0 ? conImagen[0] : cacheNoticias[0];
      // Generar articulo editorial
      const promptTest = 'Escribe un articulo editorial original sobre: ' + noticia.titulo + '. Para PASARELA, revista de moda latina. Voz propia, 280-350 palabras.';
      const genPayload = JSON.stringify({
        model: 'claude-sonnet-4-6', max_tokens: 900,
        system: 'Eres la editora de PASARELA™, revista de moda latina de Dallas. Voz sofisticada, empoderada, latina. NUNCA cites fuentes. Primera persona editorial.',
        messages: [{ role: 'user', content: promptTest }]
      });
      const contenido = await new Promise((resolve, reject) => {
        const opts = { hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(genPayload) } };
        const r = https.request(opts, apiRes => { let d = ''; apiRes.on('data', c => { d += c; }); apiRes.on('end', () => { try { resolve(JSON.parse(d).content?.[0]?.text || ''); } catch(e) { reject(e); } }); });
        r.on('error', reject); r.write(genPayload); r.end();
      });
      if (!contenido) throw new Error('Claude sin respuesta');
      // Guardar en DB
      const slug = generarSlug(noticia.titulo);
      await pool.query('INSERT INTO noticias (titulo, contenido, tono, slug, publicado, imagen) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING', [noticia.titulo, contenido, 'editorial', slug, true, noticia.imagen || '']);
      // Publicar en Facebook con imagen real
      const urlBlog = 'https://pasarelastudiointer.com/noticias/' + slug;
      const primerParrafo = contenido.split('\n').filter(p => p.trim().length > 40)[0] || contenido.substring(0, 350);
      const captionFB = primerParrafo.trim() + '\n\nLeer más → ' + urlBlog + '\n\n#Pasarela #ModaLatina #DallasFashion';
      let fbId = null;
      const fechaTest = new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
      const captionCompleto = contenido + '\n\nLeer más → ' + urlBlog + '\n\n#Pasarela #ModaLatina #DallasFashion';
      if (noticia.imagen) {
        try {
          const imgBuf = await fetchBuf(noticia.imagen);
          const coverBlog = await generarCoverBlogArticulo(imgBuf, noticia.titulo, fechaTest);
          const fbRes = await publicarFotoBuffer(coverBlog, captionCompleto);
          fbId = fbRes?.id || fbRes;
        } catch(efetch) {
          console.log('[test-blog-facebook] Imagen no accesible, usando cover canvas:', efetch.message);
          const _ct_1275 = noticia.titulo.split(' ').slice(0,5).join(' ');
          const coverBuffer = await generarCoverPasarela(_ct_1275, await getImagenCategoria('MODA', _ct_1275));
          fbId = await publicarFotoBuffer(coverBuffer, captionCompleto);
        }
      } else {
        const _ct_1275 = noticia.titulo.split(' ').slice(0,5).join(' ');
        const coverBuffer = await generarCoverPasarela(_ct_1275, await getImagenCategoria('MODA', _ct_1275));
        fbId = await publicarFotoBuffer(coverBuffer, captionCompleto);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, titulo: noticia.titulo, imagen: noticia.imagen || null, urlBlog, fb_id: fbId }));
    } catch(e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
    return;
  }

  // POST /claude — generar relato editorial fashion
  if (req.method === 'POST' && req.url === '/claude') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      let prompt = '';
      try { prompt = JSON.parse(body).prompt; }
      catch(e) { res.writeHead(400); res.end(JSON.stringify({ error: 'JSON invalido' })); return; }

      const SISTEMA_EDITORIAL = 'Eres la editora de PASARELA\u2122, revista de moda y talento latina con 37 a\u00f1os en Dallas, Texas, fundada por Nadeska Salas.\n\nREGLAS ABSOLUTAS:\n1. Escribe SIEMPRE con voz editorial propia (\"En PASARELA creemos...\", \"Desde nuestra perspectiva...\").\n2. NUNCA menciones la fuente original. CERO referencias externas.\n3. El art\u00edculo debe sentirse 100% original, investigado y producido por PASARELA.\n4. Voz: sofisticada, empoderada, latina, editorial. M\u00e1x 2 frases en ingl\u00e9s.\n5. Estructura: apertura impactante → desarrollo con perspectiva propia → cierre inspiracional.\n6. Extensi\u00f3n: 280-420 palabras. Denso pero elegante.\n7. PROHIBIDO: citar fuentes, usar \"seg\u00fan\", \"de acuerdo con\", \"reporta\", \"informa\", \"se\u00f1ala\", \"publica\".';

      const payload = JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 1200,
        system: SISTEMA_EDITORIAL,
        messages: [{ role: 'user', content: prompt }],
      });

      const options = {
        hostname: 'api.anthropic.com',
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': API_KEY,
          'anthropic-version': '2023-06-01',
          'Content-Length': Buffer.byteLength(payload),
        },
      };

      const apiReq = https.request(options, apiRes => {
        let data = '';
        apiRes.on('data', chunk => { data += chunk; });
        apiRes.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (parsed.error) { res.writeHead(200); res.end(JSON.stringify({ error: parsed.error.message })); return; }
            const texto = parsed.content?.[0]?.text || 'Sin respuesta';
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ texto }));
          } catch(e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'MATERIALIZE_FAILED', message: e.message }));
          }
        });
      });
      apiReq.on('error', err => { res.writeHead(500); res.end(JSON.stringify({ error: err.message })); });
      apiReq.write(payload);
      apiReq.end();
    });
    return;
  }

  // POST /publicar-blog — guardar noticia en PostgreSQL
  if (req.method === 'POST' && req.url === '/publicar-blog') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const { titulo, contenido, tono, imagen } = JSON.parse(body);
        if (!titulo || !contenido) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'titulo y contenido son requeridos' }));
          return;
        }
        const slug = generarSlug(titulo);
        // Evitar duplicados: si el artículo ya existe, devolverlo sin volver a publicarlo en Facebook.
        const _previo = await pool.query('SELECT id FROM noticias WHERE slug = $1 LIMIT 1', [slug]);
        if (_previo.rowCount > 0) {
          console.log('[publicar-blog] Duplicado omitido:', slug);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ url: `https://pasarelastudiointer.com/noticias/${slug}`, id: _previo.rows[0].id, slug, duplicado: true }));
          return;
        }
        const result = await pool.query(
          'INSERT INTO noticias (titulo, contenido, tono, slug, publicado, imagen) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
          [titulo, contenido, tono || 'editorial', slug, true, imagen || '']
        );
        const post = result.rows[0];
        const url = `https://pasarelastudiointer.com/noticias/${slug}`;
        console.log(`✓ Publicado: ${titulo} → ${url}`);
        publicarEnFacebook(titulo, contenido, url, imagen || '').catch(e => console.error('[Facebook] Error en publicar-blog:', e.message));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ url, id: post.id, slug }));
      } catch(e) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // POST /titulo-editorial
  if (req.method === 'POST' && req.url === '/titulo-editorial') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      let titulo = '';
      try { titulo = JSON.parse(body).titulo; }
      catch(e) { res.writeHead(400); res.end(JSON.stringify({ error: 'JSON invalido' })); return; }

      const prompt = `Eres director de arte editorial de la revista PASARELA™, inspirada en Vogue, Harper's Bazaar y Elle.

Tu tarea: transformar este título de noticia en un titular editorial premium para portada de revista.

TÍTULO ORIGINAL: "${titulo}"

REGLAS ESTRICTAS:
1. El titular debe ser corto, viral y emocional. Máximo 8 palabras en total.
2. Dividir en TRES partes:
   - "titular": 4 a 6 palabras descriptivas en mayúsculas. Va arriba, fuente pequeña.
   - "gancho": 2 a 3 frases emocionales en minúsculas, estilo Vogue. Máximo 120 caracteres. Sofisticado, evocador, con actitud. No mencionar la fuente original.
   - "hero": 1 a 3 palabras impactantes en mayúsculas. Va abajo, fuente ENORME. El nombre de la persona, marca o concepto más poderoso.
3. El "hero" debe ser el nombre de la persona, marca o concepto más poderoso del titular.
4. Nunca uses artículos (el, la, los, las, un, una) en el hero.
5. El resultado debe verse como portada de Vogue, nunca como título de nota de blog.

Responde ÚNICAMENTE con un JSON válido, sin texto adicional, sin markdown:
{"titular": "TEXTO AQUÍ", "gancho": "texto aquí en minúsculas", "hero": "TEXTO AQUÍ"}`;

      const payload = JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 300,
        messages: [{ role: 'user', content: prompt }],
      });

      const options = {
        hostname: 'api.anthropic.com',
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': API_KEY,
          'anthropic-version': '2023-06-01',
          'Content-Length': Buffer.byteLength(payload),
        },
      };

      const apiReq = https.request(options, apiRes => {
        let data = '';
        apiRes.on('data', chunk => { data += chunk; });
        apiRes.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            const texto = parsed.content?.[0]?.text || '{}';
            const resultado = JSON.parse(texto.trim());
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(resultado));
          } catch(e) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ titular: titulo.toUpperCase().substring(0, 40), hero: 'EXCLUSIVA' }));
          }
        });
      });
      apiReq.on('error', err => { res.writeHead(500); res.end(JSON.stringify({ error: err.message })); });
      apiReq.write(payload);
      apiReq.end();
    });
    return;
  }

  // POST /api/materialize
  if (req.method === 'POST' && req.url === '/api/materialize') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      let idea = '';
      try {
        const parsed = JSON.parse(body);
        idea = (parsed.idea || '').trim();
      } catch(e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'INVALID_JSON', message: 'Body no es JSON válido' }));
        return;
      }

      if (!idea) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'IDEA_REQUIRED', message: 'El campo idea es obligatorio' }));
        return;      }

      console.log('[materialize] iniciando request');
      const { ThinkingEngine } = require('./src/services/ThinkingEngine');
      console.log('[materialize] ThinkingEngine cargado');
      const engine = new ThinkingEngine();
      const brief = engine.analyze(idea);

      console.log('[ThinkingEngine] Brief generado:', JSON.stringify(brief));

      const systemPrompt = `Eres el motor editorial de PASARELA, revista de moda y talento latina con 37 años en Dallas, Texas.
Devuelves ÚNICAMENTE JSON puro, sin markdown, sin texto adicional.
La categoría DEBE ser exactamente una de: MODA, BELLEZA, TALENTO, EVENTOS, LIFESTYLE, EXCLUSIVAS.
Titular en MAYÚSCULAS máx 8 palabras.
Gancho: 2-3 líneas emocionales separadas por \\n, estilo fashion magazine, en minúscula.
Hero: UNA palabra en MAYÚSCULAS.
Formato exacto: {"categoria":"MODA","titular":"...","gancho":"...\\n...\\n...","hero":"..."}`;

      const userMessage = `Editorial Brief — PASARELA ThinkingEngine:
- Idea: "${brief.originalIdea}"
- Categoría: ${brief.category}
- Estilo: ${brief.editorialStyle}
- Hero: "${brief.hero.text}" [${brief.hero.type}]
- Emoción: ${brief.emotionProfile.primaryEmotion} / ${brief.emotionProfile.secondaryEmotion}
- Tono: ${brief.emotionProfile.tone}

VISUAL PROMPT DOMINANCE:
${brief.promptDominance.positiveTerms.join('\n')}

${brief.promptDominance.negativeTerms.join('\n')}

INSTRUCCIONES:
1. Categoría DEBE ser: ${brief.category}
2. Hero DEBE ser exactamente: "${brief.hero.text}"
3. Titular debe reflejar: ${brief.emotionProfile.primaryEmotion}
4. Gancho debe sonar: ${brief.emotionProfile.tone}
5. El gancho NO debe evocar: ${brief.promptDominance.negativeTerms.slice(0,3).join(', ')}`;

      const payload = JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 512,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMessage }],
      });

      const options = {
        hostname: 'api.anthropic.com',
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': API_KEY,
          'anthropic-version': '2023-06-01',
          'Content-Length': Buffer.byteLength(payload),
        },
      };

      const apiReq = https.request(options, apiRes => {
        let data = '';
        apiRes.on('data', chunk => { data += chunk; });
        apiRes.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (parsed.error) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'ANTHROPIC_ERROR', message: parsed.error.message }));
              return;
            }
            const raw = (parsed.content?.[0]?.text || '').replace(/```json|```/g, '').trim();
            const editorial = JSON.parse(raw);
            const valid = ['MODA','BELLEZA','TALENTO','EVENTOS','LIFESTYLE','EXCLUSIVAS'];
            const categoria = valid.includes((editorial.categoria || '').toUpperCase()) ? editorial.categoria.toUpperCase() : 'EXCLUSIVAS';
            const n = new Date();
            const pdpId = `PDP-${String(n.getFullYear()).slice(2)}${String(n.getMonth()+1).padStart(2,'0')}${String(n.getDate()).padStart(2,'0')}-${String(Math.floor(Math.random()*9000)+1000)}`;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              success: true,
              data: { categoria, titular: editorial.titular || 'PASARELA', gancho: editorial.gancho || 'El estilo es una declaración.', hero: editorial.hero || 'PODER', pdpId }
            }));
          } catch(e) {
            console.error('MATERIALIZE_ERROR:', e);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'MATERIALIZE_FAILED', message: e.message }));
          }
        });
      });
      apiReq.on('error', err => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'NETWORK_ERROR', message: err.message }));
      });
      apiReq.write(payload);
      apiReq.end();
    });
    return;
  }


  // POST /auto-publicar — publicar automaticamente los mejores articulos del dia
  if (req.method === 'POST' && req.url === '/auto-publicar') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      let cantidad = 3;
      try { cantidad = JSON.parse(body).cantidad || 3; } catch(e) {}

      if (cacheNoticias.length === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ publicados: 0, error: 'Cache RSS vacio' }));
        return;
      }

      const prioridad = ['Moda', 'Belleza', 'Talento', 'Dallas', 'Lifestyle'];
      const seleccionadas = [];
      for (const cat of prioridad) {
        const del_cat = cacheNoticias.filter(n => n.scope === cat && n.titulo.length > 20);
        seleccionadas.push(...del_cat.slice(0, 2));
        if (seleccionadas.length >= cantidad * 2) break;
      }
      const aPublicar = seleccionadas.slice(0, cantidad);
      const resultados = [];

      for (const noticia of aPublicar) {
        try {
          const promptEditorial = 'Escribe un articulo editorial original sobre este tema de moda/belleza/talento:\n\nTEMA: ' + noticia.titulo + '\nCONTEXTO: ' + (noticia.descripcion || '') + '\nCATEGORIA: ' + noticia.scope + '\n\nEl articulo es para PASARELA, revista de moda latina de Dallas. Voz propia, sin citar fuentes.';
          const genPayload = JSON.stringify({
            model: 'claude-sonnet-4-6',
            max_tokens: 1200,
            system: 'Eres la editora de PASARELA™, revista de moda latina de Dallas con 37 años, fundada por Nadeska Salas. Voz sofisticada, empoderada, latina. NUNCA cites fuentes externas ni menciones la fuente original. Primera persona editorial. 280-420 palabras. FIRMA obligatoria después del primer párrafo: "— Por la editora de PASARELA™ —". NUNCA uses "Equipo de Redacción".',
            messages: [{ role: 'user', content: promptEditorial }],
          });

          const contenido = await new Promise((resolve, reject) => {
            const opts = {
              hostname: 'api.anthropic.com',
              path: '/v1/messages',
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(genPayload) },
            };
            const r = https.request(opts, apiRes => {
              let d = '';
              apiRes.on('data', c => { d += c; });
              apiRes.on('end', () => { try { resolve(JSON.parse(d).content?.[0]?.text || ''); } catch(e) { reject(e); } });
            });
            r.on('error', reject);
            r.write(genPayload);
            r.end();
          });

          if (!contenido) { resultados.push({ titulo: noticia.titulo, error: 'Claude sin respuesta' }); continue; }

          const slug = generarSlug(noticia.titulo);
          const result = await pool.query(
            'INSERT INTO noticias (titulo, contenido, tono, slug, publicado, imagen) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
            [noticia.titulo, contenido, 'editorial', slug, true, noticia.imagen || '']
          );
          const url = 'https://pasarelastudiointer.com/noticias/' + slug;
          console.log('[auto-publicar] Publicado: ' + noticia.titulo);
          noticia.imagen
  ? publicarFotoFacebook(noticia.imagen, noticia.titulo + '\n\n' + contenido.substring(0,200) + '...\n\n🔗 ' + url)
  : publicarEnFacebook(noticia.titulo, contenido, url, '')
        } catch(e) {
          console.error('[auto-publicar] Error:', e.message);
          resultados.push({ titulo: noticia.titulo, error: e.message });
        }
      }

      const exitosos = resultados.filter(r => r.url).length;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ publicados: exitosos, total: aPublicar.length, resultados }));
    });
    return;
  }


  // POST /foto-facebook — publicar foto manualmente
  if (req.method === 'POST' && req.url === '/foto-facebook') {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', async () => {
      const { imageUrl, caption } = JSON.parse(body || '{}');
      if (!imageUrl) { res.writeHead(400); res.end(JSON.stringify({ error: 'imageUrl requerido' })); return; }
      const id = await publicarFotoFacebook(imageUrl, caption || '✨ PASARELA™ — Moda, cultura e identidad latina. #ModaLatina #Pasarela #DallasFashion');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: !!id, photo_id: id }));
    });
    return;
  }

  // POST /story-facebook — publicar Story manualmente
  if (req.method === 'POST' && req.url === '/story-facebook') {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', async () => {
      const data = JSON.parse(body || '{}');
      const imageUrl = data.imageUrl || (() => {
        const conImg = cacheNoticias.filter(n => n.imagen && n.imagen.startsWith('http'));
        return conImg.length > 0 ? conImg[Math.floor(Math.random() * conImg.length)].imagen : null;
      })();
      if (!imageUrl) { res.writeHead(400); res.end(JSON.stringify({ error: 'No hay imagen disponible' })); return; }
      const id = await publicarStoryFacebook(imageUrl);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: !!id, story_id: id, imagen: imageUrl }));
    });
    return;
  }

  // GET /debug-env — diagnostico variables de entorno
  if (req.method === 'GET' && req.url === '/debug-env') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      FB_TOKEN_PRESENT: !!process.env.FACEBOOK_PAGE_TOKEN,
      FB_TOKEN_LENGTH: (process.env.FACEBOOK_PAGE_TOKEN || '').length,
      FB_TOKEN_START: (process.env.FACEBOOK_PAGE_TOKEN || '').substring(0, 8),
      FB_PAGE_ID: process.env.FACEBOOK_PAGE_ID || 'not_set',
      NODE_ENV: process.env.NODE_ENV || 'not_set'
    }));
    return;
  }


  // TEST MULTI-PÁGINA — dispara publicarCoverParaPagina en todas las páginas extra

  // TEST gpt-image-1
  if (req.method === 'GET' && req.url === '/test-imagen-amor') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    (async () => {
      const testScene = 'Cute chibi couple sitting on a park bench sharing an ice cream cone on a sunny afternoon, the girl has long dark wavy hair with white flower accessories, the boy has short tousled dark hair, both smiling happily';
      const promptFinal = MASTER_PROMPT_AMOR.replace('{{SCENE}}', testScene);
      console.log('[test-imagen] OPENAI_API_KEY SET:', !!process.env.OPENAI_API_KEY);
      console.log('[test-imagen] Prompt length:', promptFinal.length);
      try {
        const body = JSON.stringify({ model: (process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst'), prompt: promptFinal, n: 1, size: '1024x1024', quality: 'medium' });
        const r = await fetch('https://api.openai.com/v1/images/generations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY },
          body
        });
        const j = await r.json();
        console.log('[test-imagen] Status:', r.status);
        console.log('[test-imagen] Respuesta:', JSON.stringify(j).substring(0, 400));
        if (j.data && j.data[0] && j.data[0].b64_json) {
          console.log('[test-imagen] ✅ b64_json recibido, length:', j.data[0].b64_json.length);
        }
      } catch(e) {
        console.error('[test-imagen] ERROR:', e.message);
      }
    })();
    res.end(JSON.stringify({ mensaje: 'Generando imagen de prueba — ver logs Railway' }));
    return;
  }

  // FANCY APPROVED PRODUCT V1 — publicación manual y dirigida.
  // POST solamente; no scheduler, no IA, no rotación automática.
  // Requiere confirmación explícita para evitar disparos accidentales desde navegador.
  if (req.method === 'POST' && req.url === '/fancy-approved-publish-v1') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    (async () => {
      try {
        const body = await new Promise((resolve, reject) => {
          let raw = '';
          req.on('data', c => { raw += c; if (raw.length > 10000) reject(new Error('Body demasiado grande')); });
          req.on('end', () => {
            try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error('JSON inválido')); }
          });
          req.on('error', reject);
        });
        if (body.confirm !== 'PUBLISH_ONE_APPROVED_FANCY_PRODUCT') {
          res.end(JSON.stringify({ ok: false, published: false, error: 'Confirmación requerida' }));
          return;
        }
        const productId = Number(body.productId);
        if (!Number.isInteger(productId) || productId < 1 || productId > 20) {
          res.end(JSON.stringify({ ok: false, published: false, error: 'productId debe ser 1-20' }));
          return;
        }
        const products = require('./src/data/fancy-approved-products-v1.json');
        const { publishApprovedFancyProduct } = require('./src/services/FancyApprovedFacebookPublisherV1');
        const fancyPage = PAGES_EXTRA.find(p => p.tipo === 'fancy');
        if (!fancyPage || !fancyPage.token || !fancyPage.id) throw new Error('Fancy Facebook config incompleta');
        const result = await publishApprovedFancyProduct({
          products,
          productId,
          pageId: fancyPage.id,
          pageToken: fancyPage.token,
          repoRoot: __dirname
        });
        res.end(JSON.stringify({ ...result, published: true }));
      } catch (e) {
        console.error('[Fancy Approved Publish V1] ERROR:', e.message);
        res.end(JSON.stringify({ ok: false, published: false, error: e.message }));
      }
    })();
    return;
  }

  // FANCY APPROVED ROTATION V1 — publica SOLO el próximo producto persistido.
  // El cursor avanza únicamente si Facebook confirma éxito.
  if (req.method === 'POST' && req.url === '/fancy-approved-publish-next-v1') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    (async () => {
      try {
        const body = await new Promise((resolve, reject) => {
          let raw = '';
          req.on('data', chunk => { raw += chunk; if (raw.length > 10000) reject(new Error('Body demasiado grande')); });
          req.on('end', () => {
            try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { reject(new Error('JSON inválido')); }
          });
          req.on('error', reject);
        });
        if (body.confirm !== 'PUBLISH_NEXT_APPROVED_FANCY_PRODUCT') {
          res.end(JSON.stringify({ ok: false, published: false, error: 'Confirmación requerida' }));
          return;
        }
        const products = require('./src/data/fancy-approved-products-v1.json');
        const { publishNextApprovedFancyProduct } = require('./src/services/FancyApprovedRotationRunnerV1');
        const fancyPage = PAGES_EXTRA.find(p => p.tipo === 'fancy');
        if (!fancyPage || !fancyPage.token || !fancyPage.id) throw new Error('Fancy Facebook config incompleta');
        const result = await publishNextApprovedFancyProduct({
          pool,
          products,
          pageId: fancyPage.id,
          pageToken: fancyPage.token,
          repoRoot: __dirname
        });
        res.end(JSON.stringify({ ...result, published: true }));
      } catch (e) {
        console.error('[Fancy Approved Publish Next V1] ERROR:', e.message);
        res.end(JSON.stringify({ ok: false, published: false, error: e.message }));
      }
    })();
    return;
  }

  // FANCY ROTATION STATE V1 — inicialización/consulta controlada; NO publica.
  if (req.method === 'POST' && req.url === '/fancy-rotation-state-v1') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    (async () => {
      try {
        const body = await new Promise((resolve, reject) => {
          let raw = '';
          req.on('data', chunk => { raw += chunk; if (raw.length > 10000) reject(new Error('Body demasiado grande')); });
          req.on('end', () => {
            try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { reject(new Error('JSON inválido')); }
          });
          req.on('error', reject);
        });
        if (body.confirm !== 'SET_FANCY_ROTATION_AFTER_PRODUCT_1') {
          res.end(JSON.stringify({ ok: false, published: false, error: 'Confirmación requerida' }));
          return;
        }
        const products = require('./src/data/fancy-approved-products-v1.json');
        const { getNextProduct } = require('./src/services/FancyRotationV1');
        const { saveFancyRotationState, getFancyRotationState } = require('./src/services/FancyRotationStateV1');
        const first = getNextProduct(products, { index: 0, cycle: 0 });
        if (!first.product || Number(first.product.id) !== 1) throw new Error('La rotación esperada no comienza en producto #1');
        await saveFancyRotationState(pool, first.nextState, 1);
        const state = await getFancyRotationState(pool);
        const next = getNextProduct(products, state);
        res.end(JSON.stringify({
          ok: true,
          published: false,
          state,
          nextProduct: next.product ? { id: next.product.id, name: next.product.name, category: next.product.category } : null
        }));
      } catch (e) {
        console.error('[Fancy Rotation State V1] ERROR:', e.message);
        res.end(JSON.stringify({ ok: false, published: false, error: e.message }));
      }
    })();
    return;
  }

  // TEST FANCY — dispara publicarCoverParaPagina SOLO para Fancy by Roxette

  // TEST AISLADO STOREFRONT — solo JSON, no publica y no modifica estado.
  if (req.method === 'GET' && req.url === '/test-fancy-storefront-links') {
    const samples = FANCY_CATEGORIAS.map(function(categoria) {
      const coleccion = resolverColeccionFancy(categoria);
      return { tema: categoria.tema, coleccion: coleccion.key, url: coleccion.url };
    });
    const techSample = resolverColeccionFancy('tecnologia util y accesorios digitales');
    samples.push({
      tema: 'tecnologia util y accesorios digitales',
      coleccion: techSample.key,
      url: techSample.url
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, productionChanged: false, samples: samples }, null, 2));
    return;
  }

  // Diagnóstico seguro: comprueba la vinculación con Instagram sin publicar.
  if (req.method === 'GET' && req.url === '/test-fancy-instagram-config') {
    const fancyPage = PAGES_EXTRA.find(p => p.tipo === 'fancy');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (!fancyPage || !fancyPage.token) {
      res.end(JSON.stringify({ ok: false, connected: false, error: 'FANCY_BY_TOKEN no configurado' }));
      return;
    }
    try {
      let pageToken = fancyPage.token;
      const tokenResponse = await fetch(`https://graph.facebook.com/v19.0/${fancyPage.id}?fields=access_token&access_token=${encodeURIComponent(fancyPage.token)}`);
      const tokenData = await tokenResponse.json();
      if (tokenData.access_token) pageToken = tokenData.access_token;
      const instagram = await obtenerInstagramVinculado(fancyPage, pageToken);
      res.end(JSON.stringify({
        ok: !!instagram,
        connected: !!instagram,
        instagramUserId: instagram ? instagram.id : null,
        username: instagram ? instagram.username || null : null,
        publishesContent: false
      }));
    } catch (error) {
      res.end(JSON.stringify({ ok: false, connected: false, error: error.message, publishesContent: false }));
    }
    return;
  }

  // TEST AISLADO CAPTION — valida copy + coleccion sin publicar en Facebook.
  if (req.method === 'GET' && req.url === '/test-fancy-storefront-caption') {
    const sampleCopy = {
      caption: 'Una selección pensada para hacer cada día más práctico y especial.',
      cta: '✨ Descubre nuestras opciones aquí 👇',
      hashtags: '#FancyByRoxette #AmazonFinds #ComprasConEstilo'
    };
    const sampleThemes = [
      'joyería fina y accesorios',
      'skincare y rutina de piel',
      'organización del hogar',
      'tecnología útil y accesorios digitales'
    ];
    const previews = sampleThemes.map(function(tema) {
      const result = construirCaptionFancyStorefront(sampleCopy, tema);
      return { tema: tema, coleccion: result.collection, url: result.url, caption: result.caption };
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, publishesToFacebook: false, previews: previews }, null, 2));
    return;
  }

  if (req.method === 'GET' && req.url === '/test-fancy') {
    const fancyPage = PAGES_EXTRA.find(p => p.tipo === 'fancy');
    if (!fancyPage) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Fancy page config no encontrada' }));
      return;
    }
    if (!fancyPage.token) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'FANCY_BY_TOKEN no configurado en Railway' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ mensaje: 'Publicando en Fancy by Roxette — ver logs Railway', pagina: fancyPage.nombre }));
    (async () => {
      console.log('[TEST FANCY] ── INICIO ──────────────────────────────');
      try {
        await publicarCoverParaPagina(fancyPage, 'Editorial Fancy');
        console.log('[TEST FANCY] ── FIN OK ──────────────────────────────');
      } catch(e) {
        console.error('[TEST FANCY] ERROR:', e.message);
        console.log('[TEST FANCY] ── FIN CON ERROR ──────────────────────');
      }
    })();
    return;
  }

  // Prueba de publicación dirigida: fuerza la colección TECH y conserva
  // intacta la rotación normal del scheduler.
  if (req.method === 'GET' && req.url === '/test-fancy-tech-publish') {
    const fancyPage = PAGES_EXTRA.find(p => p.tipo === 'fancy');
    if (!fancyPage || !fancyPage.token) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Fancy page config o FANCY_BY_TOKEN no disponible' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ mensaje: 'Publicando prueba TECH FAVORITES — ver logs Railway', pagina: fancyPage.nombre }));
    (async () => {
      console.log('[TEST FANCY TECH] ── INICIO ─────────────────────────');
      try {
        await publicarCoverParaPagina(fancyPage, 'Tech Favorites', { fancyCollection: 'TECH' });
        console.log('[TEST FANCY TECH] ── FIN OK ────────────────────────');
      } catch (e) {
        console.error('[TEST FANCY TECH] ERROR:', e.message);
      }
    })();
    return;
  }

  // ── FANCY FONT DIAGNOSTICS — TEST AISLADO ────────────────────────────────
  // Renderiza las familias realmente registradas por @napi-rs/canvas.
  // NO publica · NO scheduler · NO Amazon · NO modifica estado.
  if (req.method === 'GET' && req.url === '/test-fancy-fonts') {
    try {
      const canvas = createCanvas(1080, 1080);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFF8F1';
      ctx.fillRect(0, 0, 1080, 1080);
      ctx.textAlign = 'left';

      const samples = [
        { name: 'FancyPlayfair', loaded: _playfairLoaded, font: '64px FancyPlayfair' },
        { name: 'FancyCormorant', loaded: _cormorantLoaded, font: '64px FancyCormorant' },
        { name: 'FancyMontserrat', loaded: _montserratLoaded, font: '64px FancyMontserrat' },
        { name: 'Roboto', loaded: true, font: '64px Roboto' }
      ];

      ctx.font = 'bold 30px Roboto';
      ctx.fillStyle = '#D50067';
      ctx.fillText('FANCY FONT DIAGNOSTICS', 70, 90);

      samples.forEach(function(sample, i) {
        const y = 220 + i * 190;
        ctx.font = 'bold 22px Roboto';
        ctx.fillStyle = sample.loaded ? '#147A3A' : '#A00000';
        ctx.fillText(sample.name + ' — ' + (sample.loaded ? 'REGISTERED' : 'FALLBACK'), 70, y - 55);
        ctx.font = sample.font;
        ctx.fillStyle = '#111111';
        ctx.fillText('Fancy Editorial Glamour', 70, y + 25);
        ctx.font = '30px ' + sample.name;
        ctx.fillStyle = '#555555';
        ctx.fillText('El detalle que cambia todo', 70, y + 75);
      });

      console.log('[FancyFonts] Playfair:', _playfairLoaded ? 'OK' : 'FALLBACK',
        '| Cormorant:', _cormorantLoaded ? 'OK' : 'FALLBACK',
        '| Montserrat:', _montserratLoaded ? 'OK' : 'FALLBACK');

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(canvas.toBuffer('image/png'));
    } catch (err) {
      console.log('[FancyFonts] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ── FANCY VISUAL ENGINE V2 — TEST AISLADO ──────────────────────────────────
  // Devuelve image/png directamente al navegador.
  // NO publica · NO llama Commerce Engine · NO modifica FANCY_STATE · NO scheduler.
  if (req.method === 'GET' && req.url === '/test-fancy-visual-v2') {
    console.log('[ FancyV2 ] ── TEST INICIO ───────────────────────────────');
    const fancyPage    = PAGES_EXTRA.find(p => p.tipo === 'fancy');
    const testBranding = fancyPage ? fancyPage.branding : {
      nombreMarca:    'FANCY BY ROXETTE',
      subtituloMarca: 'BOUTIQUE · DALLAS TX',
      footerLinea1:   'Fancy by Roxette  ·  Dallas, TX',
      footerLinea2:   '@FancyByRoxette'
    };
    let imagenBuffer = null;
    try {
      const imgUrl = await getImagenCategoria('MODA', 'fashion woman full body handbag copy space right');
      if (imgUrl) {
        imagenBuffer = await descargarImagen(imgUrl);
        console.log('[ FancyV2 ] Imagen Pexels obtenida OK');
      } else {
        console.log('[ FancyV2 ] Pexels image unavailable — rendering fallback');
      }
    } catch (e) {
      console.log('[ FancyV2 ] Pexels image unavailable — rendering fallback');
    }
    try {
      const coverBuffer = await generarCoverFancyV2({
        branding:    testBranding,
        visualLabel: 'STYLE IT',
        titular:     'EL BOLSO QUE ELEVA TU LOOK',
        microtexto:  'Un detalle. Todo cambia.',
        imagenBuffer,
        layout:      'LIFESTYLE_HERO'
      });
      console.log('[ FancyV2 ] ── TEST OK ───────────────────────────────');
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(coverBuffer);
    } catch (e) {
      console.error('[ FancyV2 ] ERROR:', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/test-fancy-ai-scene') {
    try {
      console.log('[ FancyAI ] /test-fancy-ai-scene iniciado');

      const escenaBuffer = await generarEscenaFancyAI({
        category:      'fashion / handbags / accessories',
        visualFamily:  'STYLE_LIFESTYLE',
        editorialType: 'STYLE_IT',
        intention:     'style transformation / discovery',
        searchTerm:    'structured handbag for everyday outfits',
        recentVisuals: []
      });

      if (!escenaBuffer) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'GPT-Image no disponible. Revisar logs.' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(escenaBuffer);

    } catch (err) {
      console.log('[ FancyAI ] Error en /test-fancy-ai-scene:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }



  // TEST AMAZON FANCY — SOLO LOGS, NO PUBLICA NADA

  if (req.method === 'GET' && req.url === '/test-roxette-reference') {
    try {
      const refs = getRoxetteReferences();
      const status = refs.ok ? 200 : 503;      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok:      refs.ok,
        count:   refs.count,
        files:   refs.files,
        missing: refs.missing.length > 0 ? refs.missing : undefined
      }));
    } catch (err) {
      console.log('[ RoxetteRef ] Error en /test-roxette-reference:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/test-fancy-roxette-scene') {
    try {
      console.log('[ test-fancy-roxette-scene ] Iniciando prueba FASE 2 — identidad visual Roxette');

      const escenaBuffer = await generarEscenaRoxetteAI({
        category:      'fashion / handbags / accessories',
        visualFamily:  'STYLE_LIFESTYLE',
        editorialType: 'STYLE_IT',
        intention:     'style transformation / discovery',
        searchTerm:    'structured handbag for everyday outfits'
      });

      if (!escenaBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarEscenaRoxetteAI devolvio null. Revisar logs Railway.' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(escenaBuffer);

    } catch (err) {
      console.log('[ test-fancy-roxette-scene ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }
    if (req.method === 'GET' && req.url === '/test-fancy-ai-v3') {
    try {
      const _fs = require('fs');
      console.log('[ test-fancy-ai-v3 ] Pipeline completo: Master A → V3 branding');

      const rawBuffer = await generarEscenaRoxetteAI({
        category:      'fashion / handbags / accessories',
        visualFamily:  'STYLE_LIFESTYLE',
        editorialType: 'STYLE_IT',
        intention:     'style transformation / discovery',
        searchTerm:    'structured handbag for everyday outfits'
      });

      if (!rawBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarEscenaRoxetteAI devolvio null. Revisar logs Railway.' }));
        return;
      }

      const tmpPath = '/tmp/fancy-ai-base-' + Date.now() + '.png';
      _fs.writeFileSync(tmpPath, rawBuffer);
      console.log('[ test-fancy-ai-v3 ] Imagen temporal guardada:', tmpPath);

      const coverBuffer = await generarCoverFancyV3({
        imageBuffer: tmpPath,
        visualLabel: 'STYLE IT',
        headline:    'EL DETALLE QUE CAMBIA TODO',
        microtext:   'Un hallazgo. Otro look.'
      });

      try { _fs.unlinkSync(tmpPath); } catch(e) {}

      if (!coverBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarCoverFancyV3 devolvio null.' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(coverBuffer);

    } catch (err) {
      console.log('[ test-fancy-ai-v3 ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/test-ejecutar-cover') {
    try {
      console.log('[ test-ejecutar-cover ] Orquestador completo: Director → Master → V3 + Copy');

      const result = await ejecutarCoverFancy({
        category:      'fashion / handbags / accessories',
        editorialType: 'STYLE_IT',
        intention:     'style transformation / discovery',
        searchTerm:    'structured handbag for everyday outfits'
      });

      if (!result) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'ejecutarCoverFancy devolvió null. Revisar logs Railway.' }));
        return;
      }

      console.log('[ test-ejecutar-cover ] Copy:', JSON.stringify(result.copy));
      console.log('[ test-ejecutar-cover ] Decision label:', result.decision.visualLabel);

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(result.imageBuffer);

    } catch (err) {
      console.log('[ test-ejecutar-cover ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ── TEST STRATEGY: ROXETTE ──────────────────────────────────────────────────────
  // Fuerza humanStrategy=ROXETTE + visualFamily=STYLE_LIFESTYLE → Master A
  // Pipeline completo: resolverInputVisualFancy → generarEscenaRoxetteAI → /tmp → V3
  if (req.method === 'GET' && req.url === '/test-strategy-roxette') {
    try {
      const _fs = require('fs');
      let tmpPath = null;
      console.log('[ test-strategy-roxette ] humanStrategy=ROXETTE | visualFamily=STYLE_LIFESTYLE → Master A');

      const mockDecision = {
        visualFamily:      FANCY_VISUAL_FAMILY.STYLE_LIFESTYLE,
        humanStrategy:     FANCY_HUMAN_STRATEGY.ROXETTE,
        editorialType:     'STYLE_IT',
        visualLabel:       'STYLE IT',
        sceneType:         'STREET_EDITORIAL',
        action:            'walking_with_bag',
        environment:       'vibrant urban street with boutique storefronts',
        cameraDirection:   'three_quarter_right',
        wardrobeDirection: 'blazer_jeans_accessories',
        primaryObject:     'structured_handbag_neutral',
        lightingMood:      'bright_warm_natural',
        composition:       'asymmetric_right',
        negativeSpace:     'left_35pct_blurred_architecture'
      };

      const visualInput = resolverInputVisualFancy({
        decision:      mockDecision,
        category:      'fashion / handbags / accessories',
        searchTerm:    'structured handbag for everyday outfits',
        editorialType: 'STYLE_IT',
        intention:     'style transformation / discovery'
      });

      const rawBuffer = await generarEscenaRoxetteAI(visualInput);

      if (!rawBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarEscenaRoxetteAI devolvió null. Revisar logs.' }));
        return;
      }

      tmpPath = '/tmp/test-roxette-' + Date.now() + '.png';
      _fs.writeFileSync(tmpPath, rawBuffer);

      const coverBuffer = await generarCoverFancyV3({
        imageBuffer: tmpPath,
        visualLabel: mockDecision.visualLabel,
        headline:    'EL DETALLE QUE CAMBIA TODO',
        microtext:   'Un hallazgo. Otro look.'
      });

      try { _fs.unlinkSync(tmpPath); } catch(e) {}

      if (!coverBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarCoverFancyV3 devolvió null.' }));
        return;
      }

      console.log('[ test-strategy-roxette ] Pipeline completo. Buffer:', coverBuffer.length, 'bytes');
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(coverBuffer);

    } catch (err) {
      console.log('[ test-strategy-roxette ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ── TEST STRATEGY: GENERIC_MODEL ────────────────────────────────────────────────
  // Fuerza humanStrategy=GENERIC_MODEL + visualFamily=STYLE_LIFESTYLE → FancyAI
  // Pipeline completo: resolverInputVisualFancy → generarEscenaFancyAI → /tmp → V3
  // SIN referencias Roxette. Modelo genérica independiente.
  if (req.method === 'GET' && req.url === '/test-strategy-generic') {
    try {
      const _fs = require('fs');
      let tmpPath = null;
      console.log('[ test-strategy-generic ] humanStrategy=GENERIC_MODEL | visualFamily=STYLE_LIFESTYLE → FancyAI');

      const mockDecision = {
        visualFamily:      FANCY_VISUAL_FAMILY.STYLE_LIFESTYLE,
        humanStrategy:     FANCY_HUMAN_STRATEGY.GENERIC_MODEL,
        editorialType:     'STYLE_IT',
        visualLabel:       'STYLE IT',
        sceneType:         'URBAN_LIFESTYLE',
        action:            'walking_with_bag',
        environment:       'urban_cafe_terrace',
        cameraDirection:   'three_quarter_right',
        wardrobeDirection: 'blazer_jeans_accessories',
        primaryObject:     'structured_handbag_neutral',
        lightingMood:      'bright_warm_natural',
        composition:       'asymmetric_right',
        negativeSpace:     'left_35pct_blurred_architecture'
      };

      const visualInput = resolverInputVisualFancy({
        decision:      mockDecision,
        category:      'fashion / handbags / accessories',
        searchTerm:    'structured handbag for everyday outfits',
        editorialType: 'STYLE_IT',
        intention:     'style transformation / discovery'
      });

      const rawBuffer = await generarEscenaFancyAI({ ...visualInput, humanStrategy: FANCY_HUMAN_STRATEGY.GENERIC_MODEL });

      if (!rawBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarEscenaFancyAI devolvió null. Revisar logs.' }));
        return;
      }

      tmpPath = '/tmp/test-generic-' + Date.now() + '.png';
      _fs.writeFileSync(tmpPath, rawBuffer);

      const coverBuffer = await generarCoverFancyV3({
        imageBuffer: tmpPath,
        visualLabel: mockDecision.visualLabel,
        headline:    'EL DETALLE QUE CAMBIA TODO',
        microtext:   'Un hallazgo. Otro look.'
      });

      try { _fs.unlinkSync(tmpPath); } catch(e) {}

      if (!coverBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarCoverFancyV3 devolvió null.' }));
        return;
      }

      console.log('[ test-strategy-generic ] Pipeline completo. Buffer:', coverBuffer.length, 'bytes');
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(coverBuffer);

    } catch (err) {
      console.log('[ test-strategy-generic ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

      if (req.method === 'GET' && req.url === '/test-fancy-roxette-beauty') {
    try {
      console.log('[ test-fancy-roxette-beauty ] Iniciando prueba MASTER B — Beauty Find');

      const beautyBuffer = await generarEscenaRoxetteBeautyAI();

      if (!beautyBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarEscenaRoxetteBeautyAI devolvio null. Revisar logs Railway.' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(beautyBuffer);

    } catch (err) {
      console.log('[ test-fancy-roxette-beauty ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/test-fancy-roxette-home') {
    try {
      console.log('[ test-fancy-roxette-home ] Iniciando prueba MASTER C — Home Find');

      const homeBuffer = await generarEscenaRoxetteHomeAI();

      if (!homeBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarEscenaRoxetteHomeAI devolvio null. Revisar logs Railway.' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(homeBuffer);

    } catch (err) {
      console.log('[ test-fancy-roxette-home ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/test-fancy-roxette-tech') {
    try {
      console.log('[ test-fancy-roxette-tech ] Iniciando prueba MASTER D — Tech Lifestyle');

      const techBuffer = await generarEscenaRoxetteTechAI();

      if (!techBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarEscenaRoxetteTechAI devolvio null. Revisar logs Railway.' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(techBuffer);

    } catch (err) {
      console.log('[ test-fancy-roxette-tech ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }









  if (req.method === 'GET' && req.url === '/test-fancy-brand-v3') {
    try {
      // Foto real — reference-01.jpg (roxette) — TEMP TEST ASSET
      const _path = require('path');
      const _fs   = require('fs');
      const photoPath = _path.join(__dirname, 'assets', 'fancy', 'roxette', 'reference-01.jpg');
      const testImageBuffer = _fs.readFileSync(photoPath);

      const coverBuffer = await generarCoverFancyV3({
        imageBuffer: testImageBuffer,
        visualLabel: 'STYLE IT',
        headline:    'EL DETALLE QUE CAMBIA TODO',
        microtext:   'Un hallazgo. Otro look.',
        composition: 'SUBJECT_RIGHT_NEGATIVE_LEFT'
      });

      if (!coverBuffer) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'generarCoverFancyV3 devolvio null' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(coverBuffer);
    } catch (err) {
      console.log('[ test-fancy-brand-v3 ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/test-fancy-v3-photo-only') {
    try {
      const _path = require('path');
      const _fs   = require('fs');
      const photoPath = _path.join(__dirname, 'assets', 'fancy', 'roxette', 'reference-01.jpg');
      if (!_fs.existsSync(photoPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Photo not found: ' + photoPath);
        return;
      }
      const imageBuffer = _fs.readFileSync(photoPath);
      const img         = await loadImage(imageBuffer);
      const canvas      = createCanvas(1080, 1080);
      const ctx         = canvas.getContext('2d');
      drawImageCover(ctx, img, 1080, 1080);
      const png = canvas.toBuffer('image/png');
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length });
      res.end(png);
    } catch (err) {
      console.log('[ test-fancy-v3-photo-only ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.method === 'GET' && req.url === '/test-fancy-visual-director') {
    try {
      const scenarios = [
        { editorialType: 'STYLE_LIFESTYLE', category: 'fashion accessories', intention: 'product discovery', searchTerm: 'structured handbag' },
        { editorialType: 'BEAUTY_FIND',     category: 'skincare beauty',     intention: 'beauty find',       searchTerm: 'vitamin c serum' },
        { editorialType: 'HOME_FIND',       category: 'home decor',          intention: 'home find',         searchTerm: 'ceramic vase' },
        { editorialType: 'TECH_LIFESTYLE',  category: 'laptop productivity',  intention: 'tech lifestyle',    searchTerm: 'wireless headphones' }
      ];
      const recentVisuals = [];
      const results = scenarios.map(function(s) {
        const decision = dirigirVisualFancy(Object.assign({}, s, { recentVisuals: recentVisuals }));
        recentVisuals.push(decision);
        return { input: s, decision: decision };
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, director: 'FANCY VISUAL DIRECTOR v1', tests: results }, null, 2));
    } catch (err) {
      console.log('[ test-fancy-visual-director ] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // Diagnóstico de solo lectura. No consulta Amazon, no escribe productos y
  // no está conectado a la producción de contenido.
  if (req.method === 'GET' && req.url === '/test-fancy-catalog') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    try {
      const ready = await fancyCatalogReady;
      if (!ready) {
        res.end(JSON.stringify({ ok: false, error: 'catalog_schema_unavailable', publishesContent: false }));
        return;
      }
      const summary = await obtenerResumenCatalogoFancy();
      res.end(JSON.stringify({
        ok: true,
        catalog: 'fancy_product_catalog',
        connectedToScheduler: false,
        publishesContent: false,
        summary
      }));
    } catch (error) {
      res.end(JSON.stringify({ ok: false, error: error.message, publishesContent: false }));
    }
    return;
  }

  // Vista previa de solo lectura: consulta Amazon y devuelve candidatos, pero
  // nunca guarda productos ni publica contenido.
  if (req.method === 'GET' && req.url === '/test-fancy-catalog-preview') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    try {
      const preview = await prepararVistaPreviaCatalogoFancy();
      res.end(JSON.stringify({
        ...preview,
        writesCatalog: false,
        connectedToScheduler: false,
        publishesContent: false
      }));
    } catch (error) {
      res.end(JSON.stringify({
        ok: false,
        error: clasificarErrorAmazonFancy(error),
        writesCatalog: false,
        publishesContent: false
      }));
    }
    return;
  }

  if (req.method === 'GET' && new URL(req.url, 'http://localhost').pathname === '/test-amazon-fancy') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ mensaje: 'Consultando Amazon Creators API — ver logs Railway para resultado' }));
    (async () => {
      console.log('[AmazonFancy] ── INICIO PRUEBA ─────────────────────');
      console.log('[AmazonFancy] searchTerm: "women elegant midi dress"');
      const producto = await getAmazonProductFancy('women elegant midi dress');
      if (!producto) {
        console.error('[AmazonFancy] RESULTADO: null — sin producto válido');
        return;
      }
      // Log seguro — sin credenciales, sin tokens, sin secrets
      console.log('[AmazonFancy] ✅ OK');
      console.log('[AmazonFancy] ASIN:', producto.asin);
      console.log('[AmazonFancy] Title:', producto.title);
      console.log('[AmazonFancy] Price:', producto.price || '(no disponible)');
      console.log('[AmazonFancy] Image available:', !!producto.image);
      console.log('[AmazonFancy] Detail URL available:', !!producto.detailPageURL);
      console.log('[AmazonFancy] ── FIN PRUEBA ──────────────────────');
    })();
    return;
  }

  if (req.method === 'GET' && req.url === '/test-multipagina') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const resultados = [];
    const titulo = 'Estilo Editorial — PASARELA™ Revista';
    (async () => {
      for (const page of PAGES_EXTRA) {        if (!page.token) { resultados.push({ pagina: page.nombre, status: 'sin token' }); continue; }
        try {
          await publicarCoverParaPagina(page, titulo);
          resultados.push({ pagina: page.nombre, status: 'OK' });
          await new Promise(r => setTimeout(r, 5000));
        } catch(e) {
          resultados.push({ pagina: page.nombre, status: 'ERROR', error: e.message });
        }
      }
      console.log('[test-multipagina] Resultados:', JSON.stringify(resultados));
    })();
    res.end(JSON.stringify({ mensaje: 'Publicando en páginas extra...', paginas: PAGES_EXTRA.map(p => p.nombre), nota: 'Ver logs Railway para resultados' }));
    return;
  }
  // TEST MULTI-PÁGINA
  if (req.method === 'GET' && req.url === '/test-multipagina') {
    // ... (ya existe)
  }

  // Latina 768: vista previa (PNG + texto, sin publicar) o historial. Protegido con LATINA768_TEST_KEY.
  if (req.url.startsWith('/test-latina768')) {
    const u = new URL(req.url, 'http://x');
    if (!process.env.LATINA768_TEST_KEY || u.searchParams.get('key') !== process.env.LATINA768_TEST_KEY) { res.writeHead(404); res.end(); return; }
    try {
      const L = require('./src/services/Latina768V1');
      if (u.searchParams.get('modo') === 'reels') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(await require('./src/services/Latina768ReelV1').historial(pool), null, 2)); return; }
      if (u.searchParams.get('modo') === 'historial') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(await L.historial(pool), null, 2)); return; }
      const franja = L.FRANJAS.find(f => f.key === u.searchParams.get('franja')) || L.FRANJAS[0];
      const c = await L.prepararContenido({ fecha: require('./src/services/MaravillasV1').fechaCentral(), franja, pool });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<img style="max-width:540px" src="data:image/png;base64,' + c.png.toString('base64') + '"><pre style="white-space:pre-wrap;max-width:540px">' + c.caption.replace(/</g, '&lt;') + '</pre>');
    } catch (e) { res.writeHead(500); res.end(e.message); }
    return;
  }

  // TEST AISLADO — Maravillas del Reino (protegido con MARAVILLAS_TEST_KEY)
  //   ?key=...&modo=preview   → genera la imagen y la devuelve, NO publica
  //   ?key=...&modo=historial → registro de publicaciones
  //   ?key=...&modo=publicar  → publica una prueba real
  if (req.method === 'GET' && req.url.startsWith('/test-maravillas')) {
    const q = new URL(req.url, 'http://x').searchParams;
    const clave = process.env.MARAVILLAS_TEST_KEY;
    if (!clave || q.get('key') !== clave) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'forbidden' })); return; }
    const page = PAGES_EXTRA.find(p => p.tipo === 'fe');
    const modo = q.get('modo') || 'preview';
    try {
      if (modo === 'historial') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(await MaravillasV1.historial(pool), null, 2)); return;
      }
      const hora = Number(q.get('hora')) || 9;
      const opc = { franjaFe: MaravillasV1.franjaFe(hora) };
      if (modo === 'preview') {
        opc.soloVistaPrevia = true;
        await publicarCoverParaPagina(page, 'Vista previa', opc);
        const v = opc._vistaPrevia;
        if (!v || !v.coverBuffer) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'no se generó la vista previa' })); return; }
        res.writeHead(200, { 'Content-Type': 'image/png', 'X-Caption': encodeURIComponent(v.captionTexto).slice(0, 4000) });
        res.end(v.coverBuffer); return;
      }
      if (modo === 'publicar') {
        const r = await publicarCoverParaPagina(page, 'Prueba manual — Maravillas del Reino', opc);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: !!(r && r.id), post_id: r && r.id })); return;
      }
      res.writeHead(400); res.end('modo inválido'); return;
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: e.message })); return;
    }
  }


  // TEST AISLADO — Amar Es
  if (req.method === 'GET' && req.url === '/test-amar-es') {
    const page = PAGES_EXTRA.find(p => /^amar es$/i.test(p.nombre));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (!page) {
      res.end(JSON.stringify({ status: 'ERROR', error: 'Amar Es no encontrada en PAGES_EXTRA' }));
      return;
    }
    if (!page.token) {
      res.end(JSON.stringify({ status: 'ERROR', error: 'AMAR_ES_TOKEN no configurado' }));
      return;
    }
    (async () => {
      try {
        await publicarCoverParaPagina(page, 'Prueba de recuperación — Amar Es');
        console.log('[test-amar-es] ✅ Prueba completada para:', page.nombre);
      } catch (e) {
        console.error('[test-amar-es] ❌ Error:', e.message);
      }
    })();
    res.end(JSON.stringify({ status: 'INICIADA', pagina: page.nombre, nota: 'Ver logs Railway para resultado final' }));
    return;
  }

  // 👇 AGREGA AQUÍ el bloque setup-tokens
  if (req.method === 'GET' && req.url.startsWith('/setup-tokens')) {
    const urlObj = new URL(req.url, 'http://localhost');
    const shortToken = urlObj.searchParams.get('token');
    if (!shortToken) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Falta ?token=TU_TOKEN_CORTO' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    (async () => {
      try {
        const appId     = process.env.FB_APP_ID;
        const appSecret = process.env.FB_APP_SECRET;
        const exUrl = `https://graph.facebook.com/oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}&client_secret=${appSecret}&fb_exchange_token=${shortToken}`;
        const exRes  = await fetch(exUrl);
        const exData = await exRes.json();
        if (exData.error) throw new Error('Exchange: ' + exData.error.message);
        const longToken = exData.access_token;
        console.log('[setup-tokens] Token largo. Días:', Math.floor(exData.expires_in / 86400));
        const accRes  = await fetch(`https://graph.facebook.com/v19.0/me/accounts?access_token=${longToken}&limit=20`);
        const accData = await accRes.json();
        if (accData.error) throw new Error('Accounts: ' + accData.error.message);
        const paginas = accData.data.map(p => ({ nombre: p.name, id: p.id, token: p.access_token }));
        console.log('[setup-tokens] Páginas:', paginas.map(p => p.nombre));
        res.end(JSON.stringify({ ok: true, instruccion: 'Copia cada token a Railway', paginas }));
      } catch(e) {
        console.error('[setup-tokens] Error:', e.message);
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return;
  }


  // Fancy Analytics controlled persistence endpoint — manual only, never scheduler-driven.
  if (req.url === '/test-fancy-analytics-persistence') {
    const handled = await handleFancyAnalyticsTest(req, res);
    if (handled) return;
  }

  if (req.url === '/test-fancy-analytics-summary') {
    const handled = await handleFancyAnalyticsSummary(req, res);
    if (handled) return;
  }

  if (req.url === '/fancy-analytics') {
    const handled = await handleFancyAnalyticsDashboard(req, res);
    if (handled) return;
  }

  if (req.url.startsWith('/test-fancy-analytics-history')) {
    const handled = await handleFancyAnalyticsHistory(req, res);
    if (handled) return;
  }

  // Latina 768: MP4 de un solo uso para que Instagram copie el reel.
  if (req.url.startsWith('/latina768/reel/')) {
    if (require('./src/services/Latina768ReelV1').handlePublicVideo(req, res)) return;
  }
  // Fancy Reels: public unguessable MP4 for Instagram to fetch (approved reels only).
  if (req.url.startsWith('/fancy/reel/')) {
    try { if (await require('./src/services/FancyReelsV1').handlePublicReel(req, res, { pool })) return; }
    catch (e) { console.error('[Fancy Reels] video error:', e.message); if (!res.headersSent) { res.writeHead(500); res.end(); } return; }
  }
  // Fancy Autopilot owner approval page (secret key; 404 otherwise).
  if (req.url.startsWith('/fancy/aprobar')) {
    try {
      const { handleAutopilotRequest } = require('./src/services/FancyAutopilotV1');
      if (await handleAutopilotRequest(req, res, { pool })) return;
    } catch (e) {
      console.error('[Fancy Autopilot] approval page error:', e.message);
      if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Error'); }
      return;
    }
  }

  // Fancy Instagram controlled test endpoint — manual only, never scheduler-driven.
  if (req.url.startsWith('/test-fancy-instagram-publish')) {
    const { handleFancyInstagramTestEndpoint } = require('./src/services/FancyInstagramTestEndpoint');
    const handled = await handleFancyInstagramTestEndpoint(req, res);
    if (handled) return;
  }

  res.writeHead(404);
  res.end();
});
// ── AUTO-PUBLICADOR PÁGINAS EXTRA — cada 6 horas ──────────────────────────
async function autoPublicarPaginasExtra(horaProgramada = 9) {
  const _titulo = 'Reflexión del día — ' + new Date().toLocaleDateString('es-MX', {weekday:'long', month:'long', day:'numeric', timeZone:'America/Chicago'});
  console.log('[AutoPublish] Iniciando ciclo multi-página:', _titulo);
  for (const _pg of PAGES_EXTRA) {
    // Amar Es y Maravillas del Reino: solo a las 9 a. m.
    if (horaProgramada !== 9 && _pg.tipo === 'amor') continue;
    // Maravillas del Reino: 3 franjas (mañana, tarde, noche) con control de duplicados.
    if (_pg.tipo === 'fe') {
      if (!_pg.token) { console.log('[AutoPublish] Sin token:', _pg.nombre); continue; }
      const franja = MaravillasV1.franjaFe(horaProgramada);
      const reserva = await MaravillasV1.reservarFranja(pool, franja.key);
      if (!reserva.ok) { console.log('[Maravillas] Franja ya publicada hoy, se omite:', franja.key); continue; }
      const opc = { franjaFe: franja };
      try {
        const res = await publicarCoverParaPagina(_pg, _titulo + ' · ' + franja.nombre, opc);
        await MaravillasV1.cerrarFranja(pool, reserva, res && res.id
          ? { estado: 'publicado', fbPostId: res.id, ...(opc._feDatos || {}) }
          : { estado: 'fallido', error: 'sin post id', ...(opc._feDatos || {}) });
        console.log('[AutoPublish]', res && res.id ? '✅' : '⚠️', _pg.nombre, franja.key, (res && res.id) || '');
      } catch (e) {
        await MaravillasV1.cerrarFranja(pool, reserva, { estado: 'fallido', error: e.message });
        console.error('[AutoPublish] Error en', _pg.nombre, ':', e.message);
      }
      await new Promise(r => setTimeout(r, 8000));
      continue;
    }
    // When web-first is active, the Fancy-only clock owns all three slots.
    if (_pg.tipo === 'fancy' && process.env.FANCY_WEB_FIRST_MODE === 'yes') continue;
    if (!_pg.token) { console.log('[AutoPublish] Sin token:', _pg.nombre); continue; }
    try {
      await publicarCoverParaPagina(_pg, _titulo);
      console.log('[AutoPublish] ✅', _pg.nombre);
      await new Promise(r => setTimeout(r, 8000));
    } catch(e) { console.error('[AutoPublish] Error en', _pg.nombre, ':', e.message); }
  }
  console.log('[AutoPublish] Ciclo completado');
}
// ── AUTO-PUBLICADOR PASARELA STUDIO — misma hora que páginas extra ──────────
async function fetchBuf(url) {
  return descargarImagen(url);
}

async function publicarFotoBuffer(buffer, caption) {
  if (!FB_PAGE_TOKEN || !buffer) { console.log('[FB Buffer] Token o buffer faltante'); return null; }
  const FormData = require('form-data');
  const form = new FormData();
  form.append('caption', caption || '');
  form.append('access_token', FB_PAGE_TOKEN);
  form.append('source', buffer, { filename: 'cover.png', contentType: 'image/png' });
  return new Promise((resolve, reject) => {
    const req = require('https').request({
      hostname: 'graph.facebook.com',
      path: '/v19.0/' + FB_PAGE_ID + '/photos',
      method: 'POST',
      headers: form.getHeaders(),
    }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const json = JSON.parse(d);
          if (res.statusCode !== 200 || json.error) {
            console.error('[Pasarela FB] ERROR HTTP', res.statusCode, ':', JSON.stringify(json.error || json));
            reject(new Error(json.error ? json.error.message : 'HTTP ' + res.statusCode));
          } else {
            console.log('[Pasarela FB] ✅ PUBLICADO:', json.id);
            resolve(json);
          }
        } catch(e) { reject(e); }
      });
    });
    req.on('error', reject);
    form.pipe(req);
  });
}

async function generarCaptionFacebookPasarela(titulo, articulo) {
  const prompt = 'Redacta el texto breve para una publicación de Facebook de PASARELA STUDIO INTERNACIONAL a partir del titular y el artículo. Devuelve EXACTAMENTE tres líneas, cada una con su prefijo: GANCHO: [frase breve, atractiva y afirmativa; no hagas una pregunta aquí] / CONTEXTO: [una frase breve y fiel al artículo] / PREGUNTA: [una pregunta natural que invite a comentar y termine en ?]. Tono elegante, cercano y latino. Sin emojis, hashtags, enlaces, numeración ni texto adicional. Mantén el conjunto por debajo de 300 caracteres.\n\nTITULAR: ' + titulo + '\n\nARTÍCULO: ' + articulo;
  const payload = JSON.stringify({
    model: 'claude-sonnet-4-6', max_tokens: 180,
    system: 'Eres la editora de PASARELA STUDIO INTERNACIONAL. Escribes textos sociales breves, claros y fieles al material proporcionado.',
    messages: [{ role: 'user', content: prompt }]
  });
  const respuesta = await new Promise((resolve, reject) => {
    const opts = { hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(payload) } };
    const r = https.request(opts, res => {
      let d = '';
      res.on('data', chunk => { d += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(d);
          if (json.error) return reject(new Error(json.error.message || 'Error al generar el texto de Facebook'));
          resolve(json.content?.[0]?.text || '');
        } catch (e) { reject(e); }
      });
    });
    r.on('error', reject);
    r.write(payload);
    r.end();
  });
  const campos = {};
  for (const linea of respuesta.split(/\r?\n/)) {
    const match = linea.trim().match(/^(GANCHO|CONTEXTO|PREGUNTA)\s*:\s*(.+)$/i);
    if (match) campos[match[1].toUpperCase()] = match[2].trim();
  }
  if (!campos.GANCHO || !campos.CONTEXTO || !campos.PREGUNTA || !/\?$/.test(campos.PREGUNTA)) {
    throw new Error('Claude no devolvió el formato Facebook de tres líneas');
  }
  const texto = [campos.GANCHO, campos.CONTEXTO, campos.PREGUNTA].join('\n');
  if (texto.length > 300) throw new Error('El caption de Facebook excede 300 caracteres');
  return texto;
}

async function autoPublicarPasarela() {
  if (process.env.PASARELA_LEGACY_PUBLISH_DISABLED === 'yes') { console.log('[AutoPublish-Pasarela] Legacy publisher disabled by explicit cutover flag'); return; }
  if (!FB_PAGE_TOKEN) { console.log('[AutoPublish-Pasarela] Sin FB_PAGE_TOKEN — omitiendo'); return; }
  console.log('[AutoPublish-Pasarela] Iniciando publicación editorial...');
  try {
    // 1. Tomar noticia del cache RSS (con imagen preferida)
    const pool_noticias = cacheNoticias.length > 0 ? cacheNoticias : [];
    if (pool_noticias.length === 0) { console.log('[AutoPublish-Pasarela] Cache RSS vacío — omitiendo'); return; }
    // CAMBIO 4 — Filtro temático Pasarela: bloquear primero temas no editoriales
    const TEMAS_PROHIBIDOS_PASARELA = /\b(crimen|asesin|tiroteo|balacera|accidente|tr[aá]gedia|politic|congres|senado|elecci|guerra|terremoto|tornado|huraca|inundaci|flood|shooting|murder|crime|accident|politics|election|war|arrest|police|protest|violencia|ataque|atentado|muert[eo]s|matan|fatal|crash|disaster|evacua)\b/i;
    // Filtro positivo: solo noticias con ángulo editorial de moda/belleza/estilo
    const _KW_MODA = ['moda','fashion','style','estilo','belleza','beauty','model','modelo','runway','pasarela','tendencia','trend','look','outfit','ropa','clothing','lujo','luxury','elegancia','elegance','vogue','couture','diseño','design','temporada','season','coleccion','collection','latina','latin','vestido','dress','zapato','shoe','accesorio','accessory','makeup','maquillaje','alfombra roja','red carpet','celebridad','celebrity','imagen','icono','icónica'];
    const _noticiasFiltradas = pool_noticias.filter(n => {
      const txt = (n.titulo + ' ' + (n.descripcion || '')).toLowerCase();
      // Primero: excluir temas prohibidos
      if (TEMAS_PROHIBIDOS_PASARELA.test(txt)) return false;
      // Luego: requerir al menos un keyword editorial
      return _KW_MODA.some(kw => txt.includes(kw));
    });
    if (_noticiasFiltradas.length === 0) {
      console.log('[AutoPublish-Pasarela] Sin noticias editoriales válidas hoy — omitiendo');
      return { ok: false, error: 'NO_NOTICIA_EDITORIAL' };
    }
    // Evitar duplicados: descartar noticias RSS ya usadas en los últimos 30 días.
    const _usadas = await pool.query(
      "SELECT fuente FROM noticias WHERE fuente <> '' AND created_at > NOW() - INTERVAL '30 days'"
    ).then(r => new Set(r.rows.map(x => x.fuente))).catch(() => new Set());
    const _noticiasNuevas = _noticiasFiltradas.filter(n => !_usadas.has(n.link || n.titulo));
    if (_noticiasNuevas.length === 0) {
      console.log('[AutoPublish-Pasarela] Todas las noticias editoriales ya se usaron — omitiendo');
      return { ok: false, error: 'SIN_NOTICIAS_NUEVAS' };
    }
    const conImagen = _noticiasNuevas.filter(n => n.imagen && n.imagen.startsWith('http'));
    const noticia = conImagen.length > 0
      ? conImagen[Math.floor(Math.random() * conImagen.length)]
      : _noticiasNuevas[Math.floor(Math.random() * _noticiasNuevas.length)];

    // 2. Generar artículo editorial con Claude — incluye TITULAR en español para el cover
    const promptEditorial = 'Escribe un artículo editorial sobre este tema de moda/estilo: ' + noticia.titulo + '. Para PASARELA STUDIO INTERNACIONAL, escuela de modelaje y elegancia latina en Dallas, TX. Voz sofisticada, empoderada, latina. 280-350 palabras. NUNCA cites fuentes externas.\n\nFormato EXACTO de respuesta:\nTITULAR: [título editorial en ESPAÑOL, máx 8 palabras, impactante]\n\n[artículo completo en español]';
    const payload = JSON.stringify({
      model: 'claude-sonnet-4-6', max_tokens: 900,
      system: 'Eres la editora de PASARELA STUDIO INTERNACIONAL™, escuela de modelaje y elegancia latina de Dallas, TX. Voz sofisticada, empoderada, latina. NUNCA cites fuentes. Primera persona editorial.',
      messages: [{ role: 'user', content: promptEditorial }]
    });
    const contenido = await new Promise((resolve, reject) => {
      const opts = { hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(payload) } };
      const r = https.request(opts, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => { try { resolve(JSON.parse(d).content?.[0]?.text || ''); } catch(e) { reject(e); } }); });
      r.on('error', reject); r.write(payload); r.end();
    });
    if (!contenido) throw new Error('Claude sin respuesta');

    // CAMBIO 1 — Extraer tituloEditorial en español del response de Claude
    const _titMatch = contenido.match(/^TITULAR:\s*(.+)/im);
    const tituloEditorial = (_titMatch && _titMatch[1].trim()) || noticia.titulo;
    console.log('[AutoPublish-Pasarela] tituloEditorial:', tituloEditorial);

    // 3. Guardar en DB — contenido limpio (sin markers de Claude)
    const _contenidoLimpio = contenido
      .split('\n')
      .map(p => p.replace(/^TITULAR:\s*/i, '').replace(/^#+\s*/, '').replace(/\*\*/g, '').replace(/\*/g, '').replace(/^[-_]{3,}$/, '').trim())
      .filter(p => p.length > 0)
      .join('\n\n');
    const caption = await generarCaptionFacebookPasarela(tituloEditorial, _contenidoLimpio);
    console.log('[AutoPublish-Pasarela] Caption Facebook:', caption.replace(/\n/g, ' | '));
    // CAMBIO 2 — usar tituloEditorial en DB (título del blog = título del cover)
    const slug = generarSlug(tituloEditorial);
    // Evitar duplicados: si ya existe un artículo con el mismo título, no publicar de nuevo.
    const _existe = await pool.query('SELECT 1 FROM noticias WHERE slug = $1 LIMIT 1', [slug]);
    if (_existe.rowCount > 0) {
      console.log('[AutoPublish-Pasarela] Artículo duplicado (slug ya existe) — omitiendo:', slug);
      return { ok: false, titulo: tituloEditorial, facebook_id: null, error: 'DUPLICADO' };
    }
    await pool.query('INSERT INTO noticias (titulo, contenido, tono, slug, publicado, imagen, fuente) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING',
      [tituloEditorial, _contenidoLimpio, 'editorial', slug, true, noticia.imagen || '', noticia.link || noticia.titulo]);

    // 4. Generar cover con plantilla aprobada
    const fechaStr = new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
    let coverBuffer = null;
    // Diseño magazine editorial — descarga buffer y usa generarCoverBlogArticulo
    let _imgBuf = null;
    if (noticia.imagen) {
      try { _imgBuf = await fetchBuf(noticia.imagen); } catch(e) {
        console.log('[AutoPublish-Pasarela] Imagen RSS no descargable, usando Pexels:', e.message);
      }
    }
    if (!_imgBuf) {
      try {
        const _imgUrl = await getImagenCategoria('MODA', noticia.titulo.split(' ').slice(0,5).join(' '));
        _imgBuf = await fetchBuf(_imgUrl);
      } catch(e) { console.error('[AutoPublish-Pasarela] Pexels fallback error:', e.message); }
    }
    // CAMBIO 3 — Validar imagen antes de llamar al Master
    if (!_imgBuf || _imgBuf.length < 5000) {
      console.log('[Pasarela Image] NO VALID IMAGE — SKIP publicación');
      return { ok: false, titulo: tituloEditorial, facebook_id: null, error: 'NO_IMAGE — cover negro evitado' };
    }
    console.log('[Pasarela Image] OK —', _imgBuf.length, 'bytes');

    // CAMBIO 2 — Cover recibe tituloEditorial en español (no el RSS crudo)
    coverBuffer = await generarCoverPasarelaMaster({ imageBuf: _imgBuf, titulo: tituloEditorial, fecha: fechaStr });

    // 5. Publicar caption breve de tres líneas; la nota completa queda en el blog.
    const fbRes = await publicarFotoBuffer(coverBuffer, caption);
    console.log('[AutoPublish-Pasarela] ✅ Publicado:', tituloEditorial, '| FB ID:', fbRes?.id || fbRes);
    return { ok: true, titulo: tituloEditorial, facebook_id: fbRes?.id || null, error: null };
  } catch(e) {
    console.error('[AutoPublish-Pasarela] Error:', e.message);
    return { ok: false, titulo: null, facebook_id: null, error: e.message };
  }
}

// ── SCHEDULER HORARIO FIJO: 9am, 3pm, 9pm (Dallas Central Time) ──────────────
const HORAS_PUBLICACION = [9, 15, 21]; // hora en Central Time
let _ultimaHoraPublicada = -1;

function horaActualCentral() {
  // Hora real de Dallas (America/Chicago), con cambios de horario exactos.
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
}

setInterval(async () => {
  const hora = horaActualCentral();
  const min  = new Date().getUTCMinutes();
  if (HORAS_PUBLICACION.includes(hora) && min < 10 && hora !== _ultimaHoraPublicada) {
    _ultimaHoraPublicada = hora;
    console.log(`[AutoPublish] ⏰ Hora programada: ${hora}:00 Central — iniciando ciclo`);
    // Pasarela: un ciclo editorial en cada franja horaria activa (9 a. m., 3 p. m. y 9 p. m.).
    await autoPublicarPasarela();
    await new Promise(r => setTimeout(r, 15000));
    await autoPublicarPaginasExtra(hora);
  }
}, 60 * 1000); // revisa cada minuto

console.log('[AutoPublish] Scheduler activado — publica a las 9am, 3pm y 9pm (Dallas Central Time)');

// Maravillas del Reino: reel diario (encargo 5:30 pm, publicación 6 pm Central). Solo con MARAVILLAS_REEL_ENABLED=yes.
setInterval(() => {
  require('./src/services/MaravillasReelV1').tickReel({ pool, page: PAGES_EXTRA.find(p => p.tipo === 'fe') }).catch(e => console.error('[Maravillas-Reel]', e.message));
}, 60 * 1000);

// Amar es: reel diario (encargo 7 pm, publicación 7:30 pm Central). Solo con AMAR_ES_REEL_ENABLED=yes.
setInterval(() => {
  require('./src/services/AmarEsReelV1').tickReel({ pool, page: PAGES_EXTRA.find(p => p.tipo === 'amor') }).catch(e => console.error('[AmarEs-Reel]', e.message));
}, 60 * 1000);

// Latina 768 Services: 10 a. m. y 4 p. m. Central, bilingüe, Facebook + Instagram. Solo con LATINA768_ENABLED=yes.
setInterval(() => {
  require('./src/services/Latina768V1').tick({ pool }).catch(e => console.error('[Latina768]', e.message));
}, 60 * 1000);

// Latina 768 Services: reel diario en español (encargo 6:30 pm, publicación 7 pm Central). Solo con LATINA768_REEL_ENABLED=yes.
setInterval(() => {
  require('./src/services/Latina768ReelV1').tickReel({ pool }).catch(e => console.error('[Latina768-Reel]', e.message));
}, 60 * 1000);

// Amar es: republicación al azar de fotos antiguas a las 12 p. m. y 3 p. m. Central. Solo con AMAR_ES_REPOST_ENABLED=yes.
setInterval(() => {
  require('./src/services/AmarEsRepostV1').tickRepost({ pool, page: PAGES_EXTRA.find(p => p.tipo === 'amor') }).catch(e => console.error('[AmarEs-Repost]', e.message));
}, 60 * 1000);

// Isolated Fancy-only clock, off unless explicitly enabled.
if (process.env.FANCY_WEB_FIRST_MODE === 'yes') {
  try { require('./src/services/FancyWebFirstClockPreviewV1').startFancyWebFirstClock({ pool }); }
  catch (_error) { console.error('[Fancy Web-First] Clock failed to start'); }
}

// FANCY PRODUCT FIND: 1 publicación diaria a las 12:00 PM Central.
// Solo se activa con FANCY_APPROVED_ROTATION_ENABLED=true.
const FANCY_PRODUCT_FIND_HOUR = 12;
let _ultimaFechaFancyProductFind = null;
function fechaActualCentral() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
setInterval(async () => {
  if (process.env.FANCY_WEB_FIRST_MODE === 'yes') return;
  if (String(process.env.FANCY_APPROVED_ROTATION_ENABLED || '').toLowerCase() !== 'true') return;
  const hora = horaActualCentral();
  const min = new Date().getUTCMinutes();
  const fechaCentral = fechaActualCentral();
  if (hora !== FANCY_PRODUCT_FIND_HOUR || min >= 10 || _ultimaFechaFancyProductFind === fechaCentral) return;
  _ultimaFechaFancyProductFind = fechaCentral;
  try {
    const products = require('./src/data/fancy-approved-products-v1.json');
    const { publishNextApprovedFancyProduct } = require('./src/services/FancyApprovedRotationRunnerV1');
    const fancyPage = PAGES_EXTRA.find(p => p.tipo === 'fancy');
    if (!fancyPage || !fancyPage.token || !fancyPage.id) throw new Error('Fancy Facebook config incompleta');
    const result = await publishNextApprovedFancyProduct({ pool, products, pageId: fancyPage.id, pageToken: fancyPage.token, repoRoot: __dirname });
    console.log('[Fancy Product Find] publicado:', result.productId, result.productName, result.facebookPostId);
  } catch (e) {
    console.error('[Fancy Product Find] error:', e.message);
  }
}, 60 * 1000);
console.log('[Fancy Product Find] 12:00 PM Central | enabled:', String(process.env.FANCY_APPROVED_ROTATION_ENABLED || '').toLowerCase() === 'true');

// Fancy editorial web-first distribution: isolated opt-in, OFF by default.
// Never changes existing Pasarela / other-page schedulers.
// Stage-only unless a separate send switch and exact operator confirmation exist.
if (process.env.FANCY_WEB_FIRST_MODE !== 'yes' && process.env.FANCY_WEB_SOCIAL_SCHEDULER_ENABLED === 'yes') {
  try {
    const { startScheduler } = require('./src/services/FancyWebSocialScheduleV1');
    startScheduler();
    console.log('[Fancy Web-Social] isolated scheduler enabled (posting requires separate approval)');
  } catch (e) {
    console.error('[Fancy Web-Social] isolated scheduler startup error:', e.message);
  }
}

// Fancy Autopilot: weekly proposals + 9/3/9 posting of owner-approved items only.
// OFF unless FANCY_AUTOPILOT_GENERATE / FANCY_AUTOPILOT_POST = yes.
try {
  require('./src/services/FancyAutopilotV1').startAutopilot({ pool });
  // Fancy Reels: OFF unless FANCY_REELS_GENERATE / FANCY_REELS_POST = yes.
  require('./src/services/FancyReelsV1').startReels({ pool });
} catch (e) {
  console.error('[Fancy Autopilot] startup error:', e.message);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`[Servidor] Corriendo en puerto ${PORT}`);
});