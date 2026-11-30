'use strict';
// Original editorial seed library; no external services or publishing.
const seeds = Object.freeze([
 ['elegancia','La elegancia no necesita un armario infinito.','Una prenda bien elegida puede transformar un conjunto sencillo.','¿Qué prenda te hace sentir más tú?'],
 ['estilo','Tu estilo puede evolucionar sin perder tu esencia.','Experimentar con colores y siluetas es una forma de descubrir nuevas combinaciones.','¿Qué cambio de estilo te gustaría probar?'],
 ['nostalgia','Hay prendas que guardan recuerdos de toda una época.','La moda también cuenta nuestra historia personal.','¿Qué tendencia de tu juventud volverías a usar?'],
 ['armario','Antes de comprar otra prenda, mira tu armario con nuevos ojos.','Combinar piezas de maneras distintas puede renovar tus looks.','¿Cuál es la combinación que más repites?'],
 ['color','Un toque de color puede cambiar la personalidad de un conjunto.','Prueba un accesorio de un tono que normalmente no usas.','¿Qué color disfrutas llevar?'],
 ['madurez','El estilo no tiene fecha de vencimiento.','Con los años podemos descubrir formas de vestir que reflejan mejor nuestra identidad.','¿Cómo ha evolucionado tu manera de vestir?'],
 ['accesorios','Un detalle pequeño puede contar una gran historia.','Los accesorios permiten dar un carácter distinto a prendas básicas.','¿Cuál es tu accesorio favorito?']
]);
function draftText({dayIndex=0,usedTopics=[]}={}){
 if(!Number.isSafeInteger(dayIndex)||dayIndex<0) throw new TypeError('Invalid dayIndex');
 const used=new Set(usedTopics);
 for(let i=0;i<seeds.length;i++){
  const [topic,hook,context,question]=seeds[(dayIndex+i)%seeds.length];
  if(used.has(topic)) continue;
  return {mode:'DRY_RUN',status:'draft_only',published:false,topic,
   caption:[hook,context,question].join('\n\n'),
   story:{text:hook,format:'9:16',status:'draft_only'},sourceType:'original_editorial_seed'};
 }
 return null;
}
module.exports={draftText};
