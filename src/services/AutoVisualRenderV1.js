'use strict';
const {buildAutoVisualSpec}=require('./AutoVisualPreviewV1');
// Rendering is isolated and never writes files or publishes. Inject the existing canvas backend.
async function renderAutoVisuals({headline,brief,photo,photoBuffer,canvasBackend}={}){
 const spec=buildAutoVisualSpec({headline,brief,photo});
 if(!Buffer.isBuffer(photoBuffer)||!photoBuffer.length||photoBuffer.length>12000000)throw Error('Invalid photo buffer');
 const backend=canvasBackend||require('@napi-rs/canvas');
 const image=await backend.loadImage(photoBuffer);
 if(!image.width||!image.height||image.width*image.height>50000000)throw Error('Invalid photo dimensions');
 const outputs=[];
 for(const layout of spec.layouts){
  const {width:w,height:h,header,footer}=layout;
  const canvas=backend.createCanvas(w,h),ctx=canvas.getContext('2d');
  ctx.fillStyle=spec.palette.primary;ctx.fillRect(0,0,w,header);
  ctx.fillStyle='#FFFFFF';ctx.font='bold 46px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(spec.brand,w/2,header/2);
  const ph=h-header-footer;
  ctx.fillStyle=spec.palette.dark;ctx.fillRect(0,header,w,ph);
  // Contain rather than crop: preserve the entire photograph and avoid cutting faces.
  const scale=Math.min(w/image.width,ph/image.height);
  const iw=image.width*scale,ih=image.height*scale;
  ctx.drawImage(image,(w-iw)/2,header+(ph-ih)/2,iw,ih);
  ctx.fillStyle=spec.palette.dark;ctx.fillRect(0,h-footer,w,footer);
  ctx.fillStyle=spec.palette.accent;ctx.fillRect(48,h-footer+24,100,8);
  let lines=[],size=48;
  for(;size>=30;size-=2){
   ctx.font='bold '+size+'px sans-serif';lines=[];let line='';
   for(const word of headline.trim().split(/\s+/)){
    const next=line?line+' '+word:word;
    if(ctx.measureText(next).width>w-96&&line){lines.push(line);line=word;}else line=next;
   }
   if(line)lines.push(line);
   if(lines.length<=3&&lines.every(l=>ctx.measureText(l).width<=w-96))break;
  }
  if(size<30)throw Error('Headline cannot fit safely');
  ctx.fillStyle='#FFFFFF';ctx.textAlign='left';
  lines.forEach((line,i)=>ctx.fillText(line,48,h-footer+72+i*(size+10)));
  ctx.fillStyle=spec.palette.accent;ctx.font='28px sans-serif';ctx.fillText('auto.latina768.com',48,h-36);
  outputs.push({type:layout.type,width:w,height:h,mimeType:'image/png',buffer:canvas.toBuffer('image/png')});
 }
 return {mode:'DRY_RUN',published:false,status:'needs_visual_and_rights_review',approvalRequired:true,outputs};
}
module.exports={renderAutoVisuals};
