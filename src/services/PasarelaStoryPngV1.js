'use strict';
// Export the existing original SVG artwork to PNG using the installed canvas dependency.
// No network, scheduler, database or publication.
async function renderStoryPng(text){
 const {storySvg}=require('./PasarelaStoryVisualV1');
 const {createCanvas,loadImage}=require('@napi-rs/canvas');
 const svg=storySvg(text);
 const img=await loadImage(Buffer.from(svg));
 const canvas=createCanvas(1080,1920);
 canvas.getContext('2d').drawImage(img,0,0,1080,1920);
 return canvas.toBuffer('image/png');
}
module.exports={renderStoryPng};
