'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const jpeg=require('jpeg-js');
const {decodeEditorialJPEG}=require('../src/services/PasarelaJPEGDecodeV1');
const {compose}=require('../src/services/PasarelaEditorialPhotoV2');
test('independent JPEG decoder gives real pixels to editorial composer',async()=>{
 const width=800,height=1200,data=Buffer.alloc(width*height*4);
 for(let i=0;i<data.length;i+=4){data[i]=20;data[i+1]=100;data[i+2]=55;data[i+3]=255;}
 const encoded=jpeg.encode({data,width,height},95).data;
 const image=await decodeEditorialJPEG(encoded);
 const pixel=image.getContext('2d').getImageData(400,600,1,1).data;
 assert.ok(pixel[1]>pixel[0]&&pixel[1]>pixel[2]);assert.equal(pixel[3],255);
 for(const h of [1350,1920]){const png=compose({image,credit:'Imagen editorial ilustrativa generada con IA'},'Verde esmeralda: elegancia coordinada en pareja',1080,h);assert.equal(png.readUInt32BE(20),h);}
});
test('malformed input is rejected',async()=>{await assert.rejects(decodeEditorialJPEG(Buffer.alloc(50)));});
