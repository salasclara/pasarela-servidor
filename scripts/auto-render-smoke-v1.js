'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {renderAutoVisuals}=require('../src/services/AutoVisualRenderV1');
(async()=>{
 const c=createCanvas(1200,1800),ctx=c.getContext('2d');
 ctx.fillStyle='#cbd5e1';ctx.fillRect(0,0,1200,1800);
 ctx.fillStyle='#101E55';ctx.font='42px sans-serif';ctx.fillText('SYNTHETIC TEST IMAGE',100,900);
 const result=await renderAutoVisuals({headline:'Compara antes de renovar tu seguro',brief:'Synthetic geometry test only',photoBuffer:c.toBuffer('image/png')});
 assert.equal(result.outputs.length,2);
 assert.equal(result.published,false);
 await fs.mkdir('auto-render-smoke',{recursive:true});
 for(const item of result.outputs){
  const image=await loadImage(item.buffer);
  assert.equal(image.width,1080);
  assert.equal(image.height,item.type==='feed'?1350:1920);
  assert.equal(item.buffer.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  await fs.writeFile('auto-render-smoke/'+item.type+'.png',item.buffer);
 }
 console.log('Real Canvas PNG smoke test passed; synthetic photo; no publication.');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
