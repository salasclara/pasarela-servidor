'use strict';
const {createCanvas,GlobalFonts}=require('@napi-rs/canvas');
const fs=require('node:fs');
const candidates=['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf','/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf','/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'];
function font(){
 for(const p of candidates)if(fs.existsSync(p)&&GlobalFonts.registerFromPath(p,'PasarelaStory'))return 'PasarelaStory';
 return 'sans-serif';
}
async function renderStoryPng(text){
 if(typeof text!=='string'||!text.trim()||text.length>240)throw new RangeError('Story text required, max 240 characters');
 const canvas=createCanvas(1080,1920),ctx=canvas.getContext('2d'),family=font();
 ctx.fillStyle='#23152f';ctx.fillRect(0,0,1080,1920);
 ctx.fillStyle='#e91e8f';ctx.fillRect(120,240,840,10);
 ctx.textAlign='center';ctx.fillStyle='#ffffff';ctx.font='bold 38px '+family;
 ctx.fillText('PASARELA STUDIO INTERNACIONAL',540,330,900);
 ctx.font='bold 78px '+family;
 const lines=[];let line='';
 for(const word of text.trim().split(/\s+/)){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>820){lines.push(line);line=word;}else line=next;}
 if(line)lines.push(line);
 if(lines.length>9)throw new RangeError('Story text too long to fit');
 let y=960-(lines.length-1)*48;
 for(const l of lines){ctx.fillText(l,540,y,820);y+=96;}
 // Fail closed if the headline region contains no rendered white glyph pixels.
 const pixels=ctx.getImageData(100,480,880,960).data;let white=0;
 for(let i=0;i<pixels.length;i+=4)if(pixels[i]>220&&pixels[i+1]>220&&pixels[i+2]>220&&pixels[i+3]>240)white++;
 if(white<300)throw Error('STORY_TEXT_NOT_RENDERED: install a compatible font');
 ctx.fillStyle='#78b843';ctx.fillRect(360,1510,360,8);
 ctx.fillStyle='#ffffff';ctx.font='32px '+family;ctx.fillText('MODA · BELLEZA · ESTILO',540,1590,820);
 return canvas.toBuffer('image/png');
}
module.exports={renderStoryPng};
