'use strict';
// Local preview only. Rights metadata is an operator attestation, not independent legal verification.
async function renderPhotoVariants(buffer,rights){
 if(!rights||rights.approved!==true||!['owned','licensed'].includes(rights.kind)||typeof rights.evidence!=='string'||!rights.evidence.trim())throw Error('Documented image rights required');
 if(!Buffer.isBuffer(buffer)||buffer.length===0||buffer.length>20*1024*1024)throw Error('Invalid image buffer');
 const png=buffer.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
 const jpeg=buffer[0]===255&&buffer[1]===216&&buffer[2]===255;
 if(!png&&!jpeg)throw Error('Only PNG and JPEG accepted');
 const {createCanvas,loadImage}=require('@napi-rs/canvas');
 const img=await loadImage(buffer);
 if(!img.width||!img.height||img.width*img.height>40000000)throw Error('Unsupported image dimensions');
 function render(w,h){
  const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
  ctx.fillStyle='#17121f';ctx.fillRect(0,0,w,h);
  const scale=Math.min(w/img.width,h/img.height);
  const iw=img.width*scale,ih=img.height*scale;
  ctx.drawImage(img,(w-iw)/2,(h-ih)/2,iw,ih);
  return canvas.toBuffer('image/png');
 }
 return {mode:'DRY_RUN',published:false,feed:render(1080,1350),story:render(1080,1920)};
}
module.exports={renderPhotoVariants};
