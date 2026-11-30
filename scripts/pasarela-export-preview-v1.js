'use strict';
// Export an isolated editorial sample for human review. No publication.
const fs=require('node:fs/promises');
const path=require('node:path');
const {buildDailyDraft}=require('../src/services/PasarelaDailyDraftV1');
const {renderStoryPng}=require('../src/services/PasarelaStoryPngV1');
async function main(){
 const dir=path.resolve(process.argv[2]||'pasarela-preview');
 const plan=buildDailyDraft({now:Date.parse('2026-11-29T23:00:00Z'),dayIndex:2,
 items:[{titulo:'Moda y estilo: inspiración de los años 80',fuente:'Muestra editorial (no noticia verificada)',link:'https://example.com/sample',fecha:'2026-11-28T12:00:00Z'}]});
 // Only render original text. The sample news and photo remain unapproved.
 const text=plan.slots.find(s=>s.type==='text');
 const png=await renderStoryPng(text.story.text);
 await fs.mkdir(dir,{recursive:true});
 await fs.writeFile(path.join(dir,'story-text.png'),png);
 await fs.writeFile(path.join(dir,'feed-text.txt'),text.draft.caption+'\n');
 await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({mode:'DRY_RUN',published:false,fixture:true,slots:plan.slots.map(s=>({hour:s.hour,type:s.type,status:s.status})),files:['story-text.png','feed-text.txt'],pending:['verified news copy','licensed original photo','remaining stories']},null,2));
 console.log('Preview exported: story PNG, original text and manifest. No publication.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
