'use strict';
// HOME-specific no-crop layouts; preserves the source photograph and material colors.
const {createCanvas}=require('@napi-rs/canvas');
const {enhanceEditorialCanvas}=require('./Latina768EditorialEnhancementV1');
function composeFancyHomeLayout(photo,title,width,height){
 if(width!==1080||![1350,1920].includes(height))throw Error('INVALID_LAYOUT_DIMENSIONS');
 const story=height===1920, top=story?232:0,bottom=story?250:0,header=story?78:82,footer=story?258:220;
 const photoTop=top+header,photoBottom=height-bottom-footer;
 const scale=Math.min(width/photo.image.width,(photoBottom-photoTop)/photo.image.height);
 const pw=Math.round(photo.image.width*scale),ph=Math.round(photo.image.height*scale);
 const x=Math.floor((width-pw)/2),y=photoTop+Math.floor((photoBottom-photoTop-ph)/2);
 const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
 const ink='#2B2330',paper='#F7F4EF',accent='#A88270',sage='#89927A';
 ctx.fillStyle=ink;ctx.fillRect(0,0,width,height);ctx.fillStyle=paper;ctx.fillRect(0,photoTop,width,photoBottom-photoTop);
 const frame=createCanvas(pw,ph),fc=frame.getContext('2d');fc.drawImage(photo.image,0,0,pw,ph);
 try{enhanceEditorialCanvas(fc,pw,ph);}catch{}
 ctx.drawImage(frame,x,y,pw,ph);
 ctx.fillStyle=ink;ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 30px sans-serif';
 ctx.fillText('FANCY BY ROXETTE',width/2,top+header/2,width-100);
 ctx.fillStyle=accent;ctx.fillRect(width/2-76,photoTop-9,152,4);
 ctx.fillStyle=paper;ctx.fillRect(0,photoBottom,width,height-photoBottom-bottom);
 const disclosure=story?'Imagen ilustrativa generada con IA':'';
 const maxH=photoBottom-photoTop;let size=58,lines=[];
 for(;size>=24;size-=2){ctx.font='bold '+size+'px serif';lines=[];let line='';
  for(const word of String(title).trim().split(/\s+/)){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>width-100){lines.push(line);line=word;}else line=next;}
  if(line)lines.push(line);if(lines.length<=4&&lines.length*size*1.12<=maxH)break;
 }
 ctx.font='bold '+size+'px serif';ctx.fillStyle=ink;ctx.textBaseline='middle';
 const lineH=Math.round(size*1.12),block=lines.length*lineH;let ty=photoBottom+(height-bottom-photoBottom-block)/2+lineH/2;
 for(const line of lines){ctx.fillText(line,width/2,ty,width-100);ty+=lineH;}
 ctx.fillStyle=sage;ctx.fillRect(width/2-55,height-bottom-18,110,4);
 if(disclosure){ctx.fillStyle=ink;ctx.font='22px sans-serif';ctx.fillText(disclosure,width/2,height-bottom-68,width-90);}
 return canvas.toBuffer('image/png');
}
module.exports={composeFancyHomeLayout};
