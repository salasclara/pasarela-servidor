'use strict';
// Bypass native encoded-image decoder. Decode JPEG into RGBA, then use canvas only for composition.
const jpeg=require('jpeg-js');
const {createCanvas}=require('@napi-rs/canvas');
async function decodeEditorialJPEG(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<24||bytes.length>18000000||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error('INVALID_JPEG_BYTES');
 const raw=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,maxResolutionInMP:12,maxMemoryInMB:160,tolerantDecoding:false});
 const {width:w,height:h,data}=raw;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<800||h<1000||w>4096||h>4096||w*h>12000000||data.length!==w*h*4)throw Error('INVALID_JPEG_DIMENSIONS');
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
 const pixels=ctx.createImageData(w,h);pixels.data.set(data);ctx.putImageData(pixels,0,0);
 return canvas;
}
module.exports={decodeEditorialJPEG};
