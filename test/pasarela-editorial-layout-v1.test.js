'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {layoutGeometry,composeEditorialLayout,visualDisclosure}=require('../src/services/PasarelaEditorialLayoutV2');
const {refreshApprovedLayout}=require('../src/services/PasarelaLayoutRefreshV2');
test('photo is entirely contained in disjoint safe zones in both formats',()=>{
 for(const h of [1350,1920])for(const [iw,ih] of [[1024,1536],[1536,1024],[1024,1024]]){
 const g=layoutGeometry(1080,h,iw,ih),p=g.photo;
 assert.ok(p.x>=0&&p.x+p.w<=1080&&p.y>=g.photoTop&&p.y+p.h<=g.textTop);
 assert.ok(Math.abs(p.w/p.h-iw/ih)<.005);
 if(h===1920){assert.ok(g.safeTop>=220);assert.ok(g.textBottom<=1670);}
 }
});
test('both formats preserve upper and lower photo edges; feed extends side colors',async()=>{
 const image=createCanvas(1024,1536),c=image.getContext('2d');c.fillStyle='#117744';c.fillRect(0,0,1024,1536);c.fillStyle='#ee2222';c.fillRect(0,0,1024,180);c.fillStyle='#2233ee';c.fillRect(0,1356,1024,180);
 for(const h of [1350,1920]){
 const g=layoutGeometry(1080,h,1024,1536,108),p=g.photo,b=composeEditorialLayout({image},'El gesto cambia la luz',1080,h);
 assert.equal(b.readUInt32BE(20),h);const canvas=createCanvas(1080,h),ctx=canvas.getContext('2d');ctx.drawImage(await loadImage(b),0,0);
 const top=ctx.getImageData(p.x+Math.floor(p.w/2),p.y+20,1,1).data,bottom=ctx.getImageData(p.x+Math.floor(p.w/2),p.y+p.h-20,1,1).data;
 assert.ok(top[0]>top[2]&&top[0]>top[1]);assert.ok(bottom[2]>bottom[0]&&bottom[2]>bottom[1]);
 if(h===1350)for(const x of [0,1079]){const edge=ctx.getImageData(x,650,1,1).data;assert.ok(edge[1]>edge[0]&&edge[1]>edge[2]);}
 }
});
test('local refresh writes only the private sample and uses matching stored approval',async()=>{
 const image=createCanvas(1024,1536),raw=image.toBuffer('image/jpeg',95);
 const e={approved:true,kind:'AI_EDITORIAL_V1',score:93,imageSha256:require('node:crypto').createHash('sha256').update(raw).digest('hex')};const queries=[];
 const pool={query:async(sql,args)=>{queries.push({sql,args});if(sql.startsWith('SELECT s.'))return {rows:[{raw_image:raw,review_evidence:e}]};if(sql.startsWith('SELECT caption'))return {rows:[{caption:'Old design'}]};return {rowCount:1};}};
 const result=await refreshApprovedLayout({pool,env:{},decode:async()=>image});
 assert.equal(result.status,'LAYOUT_V3_READY_93');assert.ok(queries.at(-1).sql.includes("status='VISUAL_TEST'"));assert.match(queries.at(-1).args[1],/MAGAZINE_LAYOUT_V3/);
});

test('long editorial headlines fit the dedicated text zone without cropping the photograph',()=>{
 const image=createCanvas(1024,1536);
 const headline='El movimiento como elemento de diseño: cómo las telas fluidas transforman una silueta de verano';
 for(const h of [1350,1920])assert.equal(composeEditorialLayout({image},headline,1080,h).readUInt32BE(20),h);
});

test('disclosure is off the feed image and remains visible in stories',()=>{
 assert.equal(visualDisclosure(1350),'');
 assert.equal(visualDisclosure(1920),'Imagen generada con IA');
 const {publicCaption}=require('../src/services/PasarelaViralReleaseV1');
 assert.equal(publicCaption('Un consejo de moda\n\nImagen editorial ilustrativa generada con IA'),'Un consejo de moda\n\nImagen editorial creada con IA');
});
