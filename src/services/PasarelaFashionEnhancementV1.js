'use strict';
// Local, conservative luminance-only editorial enhancement; no generative edits.
// Operates on the final-sized photograph, not logos, headlines or credits.
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const luminance=(r,g,b)=>Math.round(.2126*r+.7152*g+.0722*b);
function enhancePixels(data,width,height){
 const n=width*height;
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||n>2500000||data.length!==n*4)throw Error('ENHANCE_INVALID_DIMENSIONS');
 const luma=new Uint8Array(n),hist=new Uint32Array(256);
 let opaque=0;
 for(let i=0,j=0;i<n;i++,j+=4){const y=luminance(data[j],data[j+1],data[j+2]);luma[i]=y;if(data[j+3]===255){hist[y]++;opaque++;}}
 if(!opaque)return {applied:false};
 function percentile(p){let sum=0;for(let i=0;i<256;i++){sum+=hist[i];if(sum>=opaque*p)return i;}return 255;}
 const low=percentile(.05),median=percentile(.5),high=percentile(.95);
 // Protect intentional low-key/high-key lighting and avoid aggressive histogram stretching.
 const span=high-low;
 if(span<12)return {applied:false};
 const lift=median<90&&high>100?clamp((90-median)*.15,0,6):0;
 const contrast=span<170?1.035:1.012;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
 const i=y*width+x,j=i*4;if(data[j+3]!==255)continue;
 const v=luma[i];let detail=0;
 if(x>0&&x<width-1&&y>0&&y<height-1){
 const d=v-(luma[i-1]+luma[i+1]+luma[i-width]+luma[i+width])/4;
 // Ignore low-amplitude variations rather than amplify noise; cap edge halos.
 if(Math.abs(d)>=6&&Math.abs(d)<=85)detail=clamp(d*.12,-5,5);
 }
 const tone=(v-128)*(contrast-1)+lift;
 const protect=Math.min(1,v/28,(255-v)/28);
 const delta=Math.round(clamp((tone+detail)*protect,-8,8));
 const min=Math.min(data[j],data[j+1],data[j+2]),max=Math.max(data[j],data[j+1],data[j+2]);
 // Identical channel offsets preserve RGB differences and exact monochrome neutrality.
 const safe=clamp(delta,-min,255-max);
 data[j]+=safe;data[j+1]+=safe;data[j+2]+=safe;
 }
 return {applied:true,median,low,high};
}
function enhanceEditorialCanvas(ctx,width,height){
 const image=ctx.getImageData(0,0,width,height);
 const result=enhancePixels(image.data,width,height);
 if(result.applied)ctx.putImageData(image,0,0);
 return result;
}
module.exports={enhancePixels,enhanceEditorialCanvas};
