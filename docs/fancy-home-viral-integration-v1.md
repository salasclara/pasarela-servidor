# Fancy HOME Viral Intelligence

## Estado
La integración del radar compartido está en `main`. Usa un perfil `fancy_home` con datos de HOME separados de Pasarela. Es un proceso puntual; no está conectado al reloj ni al publicador social.

Fancy no usará Pexels para este flujo. La dirección visual del artículo se redacta como `visualBrief` y la imagen debe provenir del **Fancy Visual Engine existente (GPT Image)**, pasar revisión editorial y conservarse como el mismo archivo aprobado para web y redes.

La selección automática de una imagen generada y su adjunto al borrador todavía requiere conectar el Fancy Visual Engine con la revisión. No se debe sustituir por una foto de stock.

## Descubrimiento y redacción
El script `scripts/fancy-home-viral-discovery-v1.js` puede ejecutarse una vez:
- Google Trends y Google News aportan descubrimiento y corroboración de tema.
- YouTube solo aporta visualizaciones e interacciones cuando se miden crecimiento real.
- TikTok es complementario y opcional.
- Claude crea como máximo un borrador original; el tema requiere al menos dos fuentes recientes e independientes.
- Las señales de búsqueda no se etiquetan como viralidad social confirmada.

Lectura de señales, sin redactar:
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes node scripts/fancy-home-viral-discovery-v1.js
```

Crear un borrador con Claude:
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes FANCY_HOME_EDITORIAL_GENERATE=yes node scripts/fancy-home-viral-discovery-v1.js
```

Guardar únicamente el borrador de texto en la rama privada de revisión:
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes FANCY_HOME_EDITORIAL_GENERATE=yes FANCY_HOME_SAVE_REVIEW=yes node scripts/fancy-home-viral-discovery-v1.js
```

El borrador no se publica al guardarlo. La imagen editorial debe generarse con el sistema Fancy existente, revisarse y adjuntarse junto a su hash antes de usar el publicador web. El publicador rechaza una imagen sin revisión humana.

## Publicación web y redes
El publicador web usa el repositorio privado de Fancy como revisión y solo escribe al sitio con confirmación exacta por slug. La imagen aprobada se copia al sitio y se verifica por hash antes de publicar el artículo y actualizar `editorial-feed.json`.

La autorización web y la autorización social son independientes. Este flujo no manda contenido a Meta.

La propuesta de transición de horarios está en [PR #59](https://github.com/salasclara/pasarela-servidor/pull/59), todavía en borrador. Conserva los horarios Fancy de **9:00, 15:00 y 21:00, hora de Chicago**. Si no hay reseña web aprobada, el horario se omite. La automatización social previa sigue activa hasta probar el reemplazo; el nuevo reloj no está activado.

## Pendientes para activación controlada
1. Conectar el Fancy Visual Engine existente al borrador y revisión, sin Pexels.
2. Confirmar que Meta descarga la misma imagen aprobada desde una URL pública y estable.
3. Verificar permisos y vigencia de Facebook e Instagram.
4. Conciliar envíos interrumpidos sin reintento duplicado.
5. Preparar y revisar la migración de reserva de horarios en Railway.
6. Hacer una prueba real con una reseña autorizada para redes.
7. Solo después, activar el nuevo flujo y apagar el anterior.
