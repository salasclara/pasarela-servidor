# Fancy Engine V1 — piloto web primero

## Archivos agregados
- `src/services/FancyWebPublisherV1.js`: validación del artículo, aprobación, contrato de publicación, URL canónica y preparación de trabajos sociales.
- `test/fancy-web-publisher-v1.test.js`: pruebas unitarias aisladas.

## Estado real
**Preparado pero NO conectado ni activado**. El servidor `server.js`, scheduler, tokens, publicaciones existentes y bases de datos no se modificaron. Publicar en GitHub no equivale a desplegar en Railway. Las pruebas requieren ejecución y comprobación, no basta con que estén almacenadas.

## Cómo probar localmente
`node test/fancy-web-publisher-v1.test.js`

## Piloto
Reseña de cocina: `https://www.fancybyroxette.com/home/ordenar-cocina-pequena/`.

## Selección afiliada automática de HOME

- El proceso independiente de Fancy lee el feed público y confirma título y URL canónica en la página desplegada. Requiere estado publicado, responsable y fecha de aprobación web. Los campos de redes no intervienen.
- La frase de búsqueda se toma de reglas de tema sobre el titular, el resumen y el contenido. Se aceptan hasta tres resultados en el orden de Amazon que coincidan con todos los términos requeridos, estén en stock y tengan imagen oficial y enlace al ASIN con la etiqueta de Fancy. Se deduplica por ASIN y título normalizado.
- El catálogo existente guarda los datos comerciales mínimos. La tabla de asociaciones conserva el orden de los ASIN por artículo. Cada artículo puede buscar de nuevo después de seis horas. Hay un máximo de tres búsquedas por ciclo de diez minutos y un bloqueo de PostgreSQL para evitar ciclos concurrentes. Una denegación vacía las asociaciones visibles y aplica una pausa global de una hora.
- Los datos vencen a las 20 horas y la limpieza retira las filas caducadas que pertenecen al flujo. El navegador elimina las tarjetas vencidas y no cachea la respuesta. Antes de activar, verificar que la limpieza se ejecuta dentro de las 24 horas incluso durante interrupciones del servicio. El contenido almacenado no incluye imágenes binarias, precios, disponibilidad pública, ratings ni reseñas.
- El proceso requiere `FANCY_HOME_AFFILIATES_ENABLED=yes` de forma explícita, además de `AMAZON_CREATORS_CREDENTIAL_ID`, `AMAZON_CREATORS_CREDENTIAL_SECRET`, `AMAZON_CREATORS_CREDENTIAL_VERSION`, `AMAZON_TAG` y la conexión existente del catálogo (`PASARELA_PG`). Los diagnósticos de Fancy que consumen búsquedas se desactivan mientras funciona el proceso automático. La ruta pública devuelve el catálogo vigente exclusivamente a la web de Fancy y nunca consulta Amazon.
- Activar solo después de una búsqueda real exitosa de Creators API, verificación de permisos y revisión de la limpieza. Para cocina pequeña, primero registrar la aprobación web en el feed si aún falta. Sin productos verificables aparece la guía editorial.

## Contratos
1. normalizeDraft valida categoría, slug, titular, resumen, introducción y secciones.
2. approveDraft exige firma de revisión editorial, revisión de productos, licencias de imágenes y divulgación de afiliados.
3. publishApprovedArticle requiere un adapter con métodos `publish(article, expectedUrl)` y `verifyPublicUrl(url)`; no intenta publicar ni acepta un enlace arbitrario.
4. makeSocialJobs exige estado publicado, aprobación explícita para distribuir, URL canónica y revision; devuelve entradas de cola en `pending_review`. Debe existir una restricción UNIQUE en persistencia para `idempotencyKey`.

## Pendientes de implementación (no asumir resueltos)
- Adapter real para Fancy Web: hoy el sitio es HTML estático en GitHub/Vercel; diseñar la escritura de contenido aprobado con credencial del servidor y disparo de despliegue, sin exponer tokens al navegador.
- Confirmación HTTP pública de la URL y de la revisión exacta antes de distribución.
- Persistencia durable de workflow y cola, con estados/reintentos/bloqueo/idempotencia en PostgreSQL.
- Adaptadores sociales que **reutilicen** publicadores existentes, con Instagram verificado.
- Manejo de edición de páginas existentes frente a nuevos artículos para evitar duplicados.
- Pruebas E2E controladas sin publicación externa involuntaria.
- Revisar restricciones de publicación comercial y noindex antes del lanzamiento.

## Regla de seguridad
No activar un cron, endpoint público o distribución automática hasta una prueba completa manual con el artículo de cocina. No interrumpir el scheduler multipágina existente.


## Avance 2 — Adaptador GitHub/Vercel (20-oct-2026)
- Archivo: `src/services/FancyGitHubWebAdapterV1.js` (sin importación en server.js).
- Genera HTML para **nuevos** artículos HOME, reutilizando `styles.css` y vínculos legales.
- `createGitHubWebAdapter()` tiene `dryRun=true` por defecto. Sin actividad externa ni credenciales activas.
- Para ejecutar publicaciones reales necesitará un GitHub token de permisos mínimos, guardado exclusivamente en entorno seguro, y una invocación separada tras aprobación. No existe esa invocación todavía.
- Antes de escribir, rechaza cualquier archivo ya existente; por tanto no modificará `home/ordenar-cocina-pequena/index.html`.
- Verifica que el HTML servido por el dominio público corresponda exactamente al HTML preparado. Es un bloqueo intencional contra distribuir algo que Vercel aún no ha desplegado.
- Prueba escrita: `node test/fancy-github-web-adapter-v1.test.js` (ejecución pendiente). La simulación **nunca** satisface `verifyPublicUrl`.
- Limitación: la plantilla actual es editorial sin fichas comerciales; la publicación de reseñas con productos requiere extender el esquema y validar cada enlace, el contenido y el aviso de afiliado.
- Limitación: actualización y revisiones de páginas existentes, estado durable de publicación y cola social todavía pendientes.
- No hay cambios en `server.js`, tareas Railway, PostgreSQL ni redes sociales.


## Avance 3 — ejecución piloto bajo aprobación
- La usuaria comprobó visualmente la ruta de prueba creada por GitHub: `https://www.fancybyroxette.com/home/piloto-editorial-fancy-v1/` (GitHub → Vercel).
- `scripts/fancy-web-pilot-v1.js` y `test/fixtures/fancy-v1-sample.json`: ejecución manual de un artículo **nuevo** (`piloto-automatico-fancy-v1`) en modo simulación por defecto.
- Requiere `FANCY_APPROVED_BY` y tres verificaciones editoriales. En simulación: `FANCY_APPROVED_BY=editor node scripts/fancy-web-pilot-v1.js`.
- Solo para ejecución controlada aprobada: `FANCY_ENABLE_LIVE_PUBLISH=yes` y `FANCY_WEB_GITHUB_TOKEN` con permisos mínimos para escribir en `salasclara/fancy-by-roxette-web`. Nunca escribir el token en archivos o conversaciones. Una cuenta sin acceso de escritura a ese repo no funcionará.
- El token **no está configurado por este cambio** y no se intentó publicación real con el adaptador.
- La confirmación del despliegue reintenta hasta 12 verificaciones y compara el hash SHA-256 del HTML exacto; la falla **no** da permiso para redes sociales.
- La prueba automática del ejecutor usa solo simulación y no expone credenciales.
- No conectar el comando al scheduler y no publicar duplicados ni sobrescribir páginas. El script sigue dentro de la rama de validación.


## Avance del 11-nov-2026 — cierre de la integración web + preparación Facebook
- El sitio HOME tenía cuatro artículos publicados pero solo tres en su listado; se añadió `mesas-superficies-limpias` al listado.
- `site.js` ahora enruta los registros aprobados del `editorial-feed.json` a rutas HTML reales, no a vistas hash sin URL propia. El feed solo admite entradas con `url` canónica y metadatos de revisión.
- `src/services/FancyWebFeedPublisherV1.js` agrega al feed los artículos HOME que hayan superado revisión y verificación web. Rechaza duplicados y discrepancias de slug.
- `scripts/fancy-web-pilot-v1.js` solicita el registro en el feed **después** de comprobar el HTML servido por Vercel. Este cambio sigue en la rama de validación y NO está activado en la rama principal. La página piloto publicada anteriormente no se incluye automáticamente retroactivamente.
- `scripts/fancy-facebook-kitchen-preview-v1.js`: prepara una propuesta de copy y URL para la reseña de cocina sin credenciales, sin publicaciones Meta y sin escribir en PostgreSQL.
- `test/fancy-web-feed-publisher-v1.test.js` y CI: pruebas sin red ni escrituras externas; comprobar estado de Actions antes de integrar.
- No se modificaron `server.js`, el scheduler multipágina, variables Railway ni los datos PostgreSQL. Una publicación real a Facebook aún NO fue realizada.
- Antes de activar distribución real: migración PostgreSQL controlada, autorización específica de cada post, verificación de Meta page token, registro durable de claves únicas y resultado de la API.


## Avance 11-nov-2026 — ejecución Facebook con aprobación explícita
- `scripts/fancy-facebook-kitchen-publish-v1.js` prepara una publicación de la reseña de cocina y la envía **únicamente** mediante una operación manual autorizada. Por defecto ejecuta una simulación sin DB ni Meta.
- Antes del envío real comprueba que la URL pública devuelva el título esperado.
- Requiere `DATABASE_URL` para que cada artículo/revisión/canal tenga una sola reserva SQL; errores posteriores al envío quedan en `outcome_unknown` para revisión humana, sin reintento automático.
- La migración explícita es `FANCY_FB_LIVE=yes FANCY_FB_CONFIRM=PUBLICAR-FANCY-COCINA-FACEBOOK-V1 FANCY_DB_MIGRATE=yes DATABASE_URL=... node scripts/fancy-facebook-kitchen-publish-v1.js`. Solo ejecutar con credenciales protegidas en el entorno del servidor, no escribirlas en el historial de terminal ni en GitHub.
- Para preparar un trabajo sin publicar: ejecutar el mismo comando con `FANCY_DB_MIGRATE` omitido y `FANCY_FB_APPROVE` omitido, más `FANCY_BY_TOKEN` configurado; deja el trabajo `pending_review`.
- Para una publicación real **debe existir autorización explícita** y comprobarse que Facebook no tiene ya la reseña. La invocación final utiliza `FANCY_FB_APPROVE=yes` además de las condiciones anteriores.
- No se ha ejecutado ninguna operación real, no se han alterado tokens ni tablas de Railway.
- `test/fancy-facebook-kitchen-publish-v1.test.js` cubre la ruta segura offline. El resultado de CI se debe comprobar antes de utilizar comandos reales.
- PR en borrador: https://github.com/salasclara/pasarela-servidor/pull/54 . No fusionar antes de revisión y pruebas.
