'use strict';
const assert=require('node:assert/strict');
const {approveReviewedProposal}=require('../scripts/fancy-home-review-publish-v1');
const {renderArticle}=require('../src/services/FancyGitHubWebAdapterV1');
const {createFancyFeedUpdater}=require('../src/services/FancyWebFeedPublisherV1');
async function main(){
 const draft={category:'HOME',slug:'prueba-home-imagen',title:'Una guia practica para ordenar tu hogar',summary:'Una guia practica para organizar los espacios de tu hogar con calma.',intro:'Una introduccion informativa sobre el hogar y como ordenar los espacios de manera sencilla y practica.'.repeat(2),sections:[1,2,3].map(i=>({heading:'Paso '+i,body:'Una recomendacion practica para ordenar los objetos del hogar con cuidado y facilitar el uso diario de cada espacio. '.repeat(2)}))};
 const visual={url:'https://www.fancybyroxette.com/images/home/prueba-home-imagen-web.jpg',sourceUrl:'https://www.pexels.com/photos/123/example/',alt:'Despensa ordenada',credit:'Fotografa',rightsReviewed:true,mimeType:'image/jpeg',imageBase64:'/9j/AAAA',imageSha256:'a'.repeat(64)};
 const review={approved:true,reviewed_by:'editora',approved_at:'2026-11-19T12:00:00Z',productsVerified:true,imagesRightsReviewed:true,affiliateDisclosureReviewed:true};
 const {article}=approveReviewedProposal({draft,visual,review,discovery:{brand:'fancy_home'}});
 assert.equal(article.visual.rightsReviewed,true);
 assert.match(renderArticle(article).html,/Despensa ordenada/);
 let saved;const fetchImpl=async(_url,opts={})=>opts.method==='PUT'?(saved=JSON.parse(opts.body),{ok:true}):{ok:true,json:async()=>({sha:'abc',content:Buffer.from(JSON.stringify({schema_version:1,category:'HOME',articles:[]})).toString('base64')})};
 await createFancyFeedUpdater({token:'fake',dryRun:false,fetchImpl}).addPublished({...article,status:'published',publishedUrl:'https://www.fancybyroxette.com/home/prueba-home-imagen/'},{verified:true});
 const entry=JSON.parse(Buffer.from(saved.content,'base64').toString()).articles[0];
 assert.equal(entry.visual.sha256,visual.imageSha256);assert.equal(entry.visual.rightsReviewed,true);assert.equal(entry.visual.reviewedBy,'editora');
 const generated={imagePath:'editorial-drafts/assets/prueba-home-imagen-web.jpg',imageBase64:'/9j/AAAA',imageSha256:'b'.repeat(64),mimeType:'image/jpeg',alt:'Despensa organizada con recipientes etiquetados'};
 const generatedArticle=approveReviewedProposal({draft,visual:generated,review,discovery:{brand:'fancy_home'}}).article;
 assert.equal(generatedArticle.visual.url,'https://www.fancybyroxette.com/images/home/prueba-home-imagen-web.jpg');
 assert.equal(generatedArticle.visual.sourceUrl,generatedArticle.visual.url);
 assert.equal(generatedArticle.visual.credit,'Imagen editorial generada con IA para Fancy By Roxette');
 assert.equal(generatedArticle.visual.rightsReviewed,true);
 assert.throws(()=>approveReviewedProposal({draft,visual:{...generated,alt:''},review,discovery:{brand:'fancy_home'}}),/alt text/);
 assert.throws(()=>approveReviewedProposal({draft,visual:generated,review:{...review,imagesRightsReviewed:false},discovery:{brand:'fancy_home'}}),/Human review metadata/);
 console.log('Revision visual HOME conservada hasta el feed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
