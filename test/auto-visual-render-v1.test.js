'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {renderAutoVisuals}=require('../src/services/AutoVisualRenderV1');
test('renderer uses separate photo zone and produces both layout buffers',async()=>{
 const draws=[];
 const backend={loadImage:async()=>({width:2000,height:3000}),createCanvas:(w,h)=>({getContext:()=>({fillRect(){},fillText(){},measureText:s=>({width:s.length*24}),drawImage:(img,x,y,iw,ih)=>draws.push({w,h,x,y,iw,ih})}),toBuffer:()=>Buffer.from('fixture')})};
 const r=await renderAutoVisuals({headline:'Compara tu seguro de auto',brief:'Driver',photoBuffer:Buffer.from('fixture'),canvasBackend:backend});
 assert.deepEqual(r.outputs.map(o=>[o.width,o.height]),[[1080,1350],[1080,1920]]);
 assert.equal(r.published,false);assert.equal(r.approvalRequired,true);
 assert.ok(draws[0].y>=150&&draws[0].y+draws[0].ih<=1050.01);
 assert.ok(draws[1].y>=260&&draws[1].y+draws[1].ih<=1520.01);
});
test('rejects missing image before rendering',async()=>{await assert.rejects(renderAutoVisuals({headline:'Compare',brief:'Driver'}));});
