'use strict';
// Manually verified editorial input, not a live RSS adapter or evidence of viral reach.
const {buildDailyDraft}=require('../src/services/PasarelaDailyDraftV1');
const plan=buildDailyDraft({
 now:Date.parse('2026-11-29T23:00:00Z'),
 items:[{titulo:'Regresan las blusas de los años 80 a la moda de otoño-invierno',descripcion:'Hombros marcados y detalles dorados inspiran el estilo de temporada.',fuente:'Vogue México',link:'https://www.vogue.mx/articulo/blusas-de-los-80-de-hm-para-otono-invierno-2026',fecha:'2026-11-28T00:00:00Z'}],
 dayIndex:2
});
console.log(JSON.stringify(plan,null,2));
