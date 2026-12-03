'use strict';
// Single source of truth for the writer, image generator and visual reviewer.
const STYLES=Object.freeze({
 FASHION_EDITORIAL:Object.freeze({description:'Model-led fashion editorial: silhouette, tailoring, movement, styling.',generate:'Use fictional adult models wearing the specified garments; refined poses, elegant setting, intentional silhouette and styling.',review:'Judge wardrobe coherence, fit, silhouette, pose and fashion storytelling; check anatomy.'}),
 FLAT_LAY_EDITORIAL:Object.freeze({description:'Overhead curated outfit or accessory combinations; no model required.',generate:'Create an overhead editorial arrangement of the specified garments and accessories, clear visual hierarchy, deliberate negative space, tactile materials, subtle directional shadows, accurate item proportions. No visible model necessary.',review:'Judge outfit coordination, arrangement, spacing, visual hierarchy, texture, object accuracy and styling. The absence of a model is not a defect; do not demand couture or a runway setting.'}),
 STREET_STYLE:Object.freeze({description:'Wearable urban or everyday fashion on fictional adult models.',generate:'Use fictional adult models wearing the specified outfits in a credible urban or everyday setting; natural poses, authentic textures, polished candid photography.',review:'Judge wearability, outfit coherence, natural posing, credible setting and anatomy; casual clothes are not a quality defect.'}),
 LUXURY_DETAIL:Object.freeze({description:'Close-up editorial of a bag, shoe, jewelry, fabric or craftsmanship.',generate:'Create a sophisticated close-up emphasizing the specified accessory, craft or material; precise proportions, tactile detail, controlled lighting and intentional framing.',review:'Judge detail clarity, material realism, accurate product geometry, lighting and elegant framing; neither a full body nor a complete outfit is required.'}),
 BEAUTY_EDITORIAL:Object.freeze({description:'Beauty, hairstyle, makeup or skincare-inspired visual.',generate:'Create a beauty editorial with realistic skin and hair, refined makeup or the specified beauty subject, natural texture and controlled lighting; fictional adults if people appear.',review:'Judge relevance of the beauty technique, believable skin and hair texture, lighting, color fidelity and anatomy; avoid excessive retouching.'})
});
const STYLE_IDS=Object.freeze(Object.keys(STYLES));
function isStyle(id){return typeof id==='string'&&Object.hasOwn(STYLES,id);}
function artDirection(draft){const id=isStyle(draft?.artStyle)?draft.artStyle:'FASHION_EDITORIAL';return {id,...STYLES[id]};}
const STYLE_GUIDE=STYLE_IDS.map(id=>id+': '+STYLES[id].description).join(' ');
module.exports={STYLE_IDS,isStyle,artDirection,STYLE_GUIDE};
