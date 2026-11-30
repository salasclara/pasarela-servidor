'use strict';
// Synthetic full-layout demonstration; never publish or claim real photo rights.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createCanvas}=require('@napi-rs/canvas');
const {buildDailyDraft}=require('../src/services/PasarelaDailyDraftV1');
const {renderStoryPng}=require('../src/services/PasarelaStoryPngV1');
const {renderPhotoVariants}=require('../src/services/PasarelaPhotoVariantsV1');
async function main(){
 const dir=path.resolve(process.argv[2]||'pasarela-preview');
 const plan=buildDailyDraft({now:Date.parse('2026-11-29T23:00:00Z'),dayIndex:2,
 items:[{titulo:'Moda y estilo: inspiración de los años 80',fuente:'Muestra editorial (no noticia verificada)',link:'https://example.com/sample',fecha:'2026-11-28T12:00:00Z'}]});
 const text=plan.slots.find(s=>s.type==='text');
 const canvas=createCanvas(1080,1350),ctx=canvas.getContext('2d');
 ctx.fillStyle='#7829A0';ctx.fillRect(0,0,1080,1350);
 ctx.fillStyle='#E52691';ctx.fillRect(100,100,880,12);
 ctx.fillStyle='white';ctx.font='bold 48px sans-serif';ctx.textAlign='center';
 ctx.fillText('MUESTRA VISUAL',540,600);ctx.font='32px sans-serif';ctx.fillText('No es una fotografía real',540,680);
 const variants=await renderPhotoVariants(canvas.toBuffer('image/png'),{approved:true,kind:'owned',evidence:'Synthetic artwork created by this script for tests only'});
 const files={
 'story-text.png':await renderStoryPng(text.story.text),
 'story-news-sample.png':await renderStoryPng('MUESTRA: Moda y estilo de los años 80'),
 'story-photo-sample.png':variants.story,
 'feed-photo-sample.png':variants.feed,
 'feed-text.txt':text.draft.caption+'\n',
 'feed-news-sample.txt':'MUESTRA NO PUBLICABLE: Moda y estilo de los años 80. Verificar noticia y fuente antes de publicar.\n'};
 await fs.mkdir(dir,{recursive:true});
 for(const [name,data] of Object.entries(files))await fs.writeFile(path.join(dir,name),data);
 await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({mode:'DRY_RUN',published:false,fixture:true,approvalRequired:true,slots:plan.slots.map(s=>({hour:s.hour,type:s.type,status:s.status})),files:Object.keys(files),pending:['verified news copy','real authorized photo','editorial review','Facebook permissions']},null,2));
 console.log('Six sample outputs exported, three stories and three feed items. No publication.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
