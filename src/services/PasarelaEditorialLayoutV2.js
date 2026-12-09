'use strict';
const {createCanvas}=require('@napi-rs/canvas');
const {enhanceEditorialCanvas}=require('./PasarelaFashionEnhancementV1');
const VERSION='MAGAZINE_LAYOUT_V3';
function visualDisclosure(h){return h===1920?'Imagen generada con IA':'';}
// The original photograph fits entirely between the two typography bands.
function layoutGeometry(w,h,iw,ih,feedFooter=130){
 if(w!==1080||![1350,1920].includes(h)||!(iw>0&&ih>0))throw Error('INVALID_LAYOUT_DIMENSIONS');
 const story=h===1920;
 const safeTop=story?232:0,safeBottom=story?250:0;
 const header=story?78:72,footer=story?258:feedFooter;
 const photoTop=safeTop+header,photoBottom=h-safeBottom-footer;
 const scale=Math.min(w/iw,(photoBottom-photoTop)/ih);
 const pw=Math.round(iw*scale),ph=Math.round(ih*scale);
 return {safeTop,safeBottom,photoTop,photoBottom,photo:{x:Math.floor((w-pw)/2),y:photoTop+Math.floor((photoBottom-photoTop-ph)/2),w:pw,h:ph},textTop:photoBottom,textBottom:h-safeBottom};
}
function headlineLines(ctx,headline,width,maxLines,maxHeight){
 const words=String(headline).trim().split(/\s+/);
 for(let size=58;size>=24;size-=2){
  ctx.font='bold '+size+'px serif';let lines=[],line='';
  for(const word of words){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>width){lines.push(line);line=word;}else line=next;}
  if(line)lines.push(line);
  if(lines.length<=maxLines&&lines.length*Math.round(size*1.12)<=maxHeight&&lines.every(l=>ctx.measureText(l).width<=width))return {lines,size};
 }
 // Final bounded fallback for unusual font metrics: fit each of four balanced word groups using fillText maxWidth.
 const groups=[];let line='';const limit=Math.ceil(String(headline).length/4)+5;
 for(const word of words){if(line&&line.length+word.length+1>limit&&groups.length<3){groups.push(line);line=word;}else line=line?line+' '+word:word;}
 if(line)groups.push(line);
 const size=Math.min(38,Math.floor(maxHeight/(Math.max(1,groups.length)*1.12)));ctx.font='bold '+size+'px serif';return {lines:groups,size};
}
function composeFeed(photo,headline,w,h){
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
 const violet='#23152f',fuchsia='#e91e8f',green='#78b843';
 const text=headlineLines(ctx,headline,w-80,3,202),lh=Math.round(text.size*1.12);
 const footer=text.lines.length*lh+43;
 const image=photo.image,g=layoutGeometry(w,h,image.width,image.height,footer),p=g.photo;
 ctx.fillStyle=violet;ctx.fillRect(0,0,w,h);
 const frame=createCanvas(p.w,p.h),fc=frame.getContext('2d');
 fc.drawImage(image,0,0,p.w,p.h);
 try{enhanceEditorialCanvas(fc,p.w,p.h);}catch{console.log(JSON.stringify({status:'PHOTO_ENHANCEMENT_FALLBACK'}));}
 // Extend the edge colors to the sides without duplicating recognizable features.
 const wings=createCanvas(24,24),wc=wings.getContext('2d');
 wc.drawImage(frame,0,0,24,24);
 ctx.drawImage(wings,0,0,2,24,0,g.photoTop,p.x,g.textTop-g.photoTop);
 ctx.drawImage(wings,22,0,2,24,p.x+p.w,g.photoTop,w-p.x-p.w,g.textTop-g.photoTop);
 ctx.drawImage(frame,p.x,p.y,p.w,p.h);
 ctx.textBaseline='middle';ctx.font='bold 27px sans-serif';ctx.fillStyle='#fff';
 ctx.fillText('PASARELA STUDIO INTERNACIONAL',61,36,w-101);
 ctx.fillStyle=fuchsia;ctx.fillRect(40,21,8,30);
 ctx.font='bold '+text.size+'px serif';
 const first=g.textTop+12+lh/2;
 ctx.fillStyle='#fff';
 for(const [index,line] of text.lines.entries())ctx.fillText(line,40,first+index*lh,w-80);
 ctx.fillStyle=green;ctx.fillRect(40,h-21,118,5);
 return canvas.toBuffer('image/png');
}
function composeEditorialLayout(photo,headline,w,h){
 const g=layoutGeometry(w,h,photo.image.width,photo.image.height);
 if(h===1350)return composeFeed(photo,headline,w,h);
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
 const ink='#23152f',paper='#f5f1eb';
 ctx.fillStyle=ink;ctx.fillRect(0,0,w,h);
 // Light neutral side margins give the uncropped photograph a magazine-page treatment.
 ctx.fillStyle=paper;ctx.fillRect(0,g.photoTop,w,g.photoBottom-g.photoTop);
 const p=g.photo;
 const frame=createCanvas(p.w,p.h),fc=frame.getContext('2d');
 fc.drawImage(photo.image,0,0,p.w,p.h);
 try{enhanceEditorialCanvas(fc,p.w,p.h);}catch{console.log(JSON.stringify({status:'PHOTO_ENHANCEMENT_FALLBACK'}));}
 ctx.drawImage(frame,p.x,p.y,p.w,p.h);
 ctx.textAlign='center';ctx.textBaseline='middle';
 ctx.fillStyle='#fff';ctx.font='bold 31px sans-serif';
 ctx.fillText('PASARELA STUDIO INTERNACIONAL',w/2,g.safeTop+35,w-100);
 ctx.fillStyle='#e91e8f';ctx.fillRect(w/2-96,g.photoTop-9,192,4);
 // Typography has its own dedicated zone below the photo, with no dark gradient.
 ctx.fillStyle=paper;ctx.fillRect(0,g.textTop,w,g.textBottom-g.textTop);
 const disclosure=visualDisclosure(h);
 const available=g.textBottom-g.textTop-(disclosure?65:35);
 const text=headlineLines(ctx,headline,w-100,4,available),lh=Math.round(text.size*1.12);
 const block=text.lines.length*lh;
 if(block>available)throw Error('HEADLINE_ZONE_OVERFLOW');
 let y=g.textTop+14+(available-block)/2+lh/2;
 ctx.fillStyle=ink;
 for(const line of text.lines){ctx.fillText(line,w/2,y,w-100);y+=lh;}
 ctx.fillStyle='#78b843';ctx.fillRect(w/2-65,g.textBottom-(disclosure?48:19),130,4);
 if(disclosure){ctx.fillStyle=ink;ctx.font='24px sans-serif';ctx.fillText(disclosure,w/2,g.textBottom-22,w-80);}
 return canvas.toBuffer('image/png');
}
module.exports={composeEditorialLayout,layoutGeometry,VERSION,visualDisclosure};
