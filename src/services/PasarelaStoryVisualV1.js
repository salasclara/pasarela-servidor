'use strict';
// Original typographic story, no stock photos or external image requests.
function storySvg(text){
 const clean=String(text||'').trim();
 if(!clean||clean.length>180) throw new RangeError('Story text must have 1–180 characters');
 const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
 const lines=[];let line='';
 for(const word of clean.split(/\s+/)){
  if(word.length>22) throw new RangeError('Word too long for story layout');
  if(line && (line+' '+word).length>22){lines.push(line);line=word;}else line+=(line?' ':'')+word;
 }
 if(line) lines.push(line);
 if(lines.length>10) throw new RangeError('Too many story lines');
 const start=960-(lines.length-1)*46;
 return '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><rect width="1080" height="1920" fill="#7829A0"/><rect x="90" y="220" width="900" height="12" fill="#E52691"/><text x="540" y="310" text-anchor="middle" font-family="sans-serif" font-size="32" fill="white">PASARELA STUDIO INTERNACIONAL</text>'+lines.map((s,i)=>'<text x="540" y="'+(start+i*92)+'" text-anchor="middle" font-family="sans-serif" font-weight="bold" font-size="64" fill="white">'+esc(s)+'</text>').join('')+'<rect x="390" y="1570" width="300" height="12" fill="#78B843"/><text x="540" y="1660" text-anchor="middle" font-family="sans-serif" font-size="32" fill="white">MODA · BELLEZA · ESTILO</text></svg>';
}
module.exports={storySvg};
