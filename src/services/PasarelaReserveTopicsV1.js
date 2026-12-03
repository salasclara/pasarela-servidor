'use strict';
// Original evergreen editorial topics, not measured trends or claims about real people.
const topics=Object.freeze([
 'Combinaciones de ropa cómoda para una salida familiar',
 'Colores coordinados para madres, padres e hijos sin vestir idéntico',
 'Estilo juvenil cotidiano con prendas básicas',
 'Capas ligeras y accesorios para adultos de distintas generaciones',
 'Peinados sencillos para adultos en ocasiones cotidianas',
 'Prendas infantiles cómodas para actividades familiares',
 'Combinaciones de colores y texturas para personas mayores',
 'Accesorios para transformar un conjunto cotidiano'
]);
function reserveSeeds(used=new Set(),normalize=s=>s.toLowerCase()){
 return topics.filter(theme=>!used.has(normalize(theme))).map(theme=>({theme,evidence:'ORIGINAL_EDITORIAL_RESERVE'}));
}
module.exports={reserveSeeds,topics};
