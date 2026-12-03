'use strict';
const assert=require('node:assert/strict');
const {selectHomeArtDirection,productImagePolicy,buildFancyHomeImagePrompt,evaluateHomeVisual,REVIEW_MAX,MIN_SCORE}=require('../src/services/FancyHomeArtDirectionV1');
const {renderFancyHomeVisual}=require('../src/services/FancyHomeAIVisualV1');
async function run(){
 assert.equal(selectHomeArtDirection({title:'Organize kitchen drawers'}).id,'HOME_ORGANIZATION');
 assert.equal(selectHomeArtDirection({title:'Warm lifestyle routine at home'}).id,'LIFESTYLE_HOME');
 assert.equal(productImagePolicy({hasSpecificRetailProduct:true}).allowed,false);
 assert.equal(productImagePolicy({hasSpecificRetailProduct:true,authorizedProductImage:true}).mode,'AUTHORIZED_PRODUCT_IMAGE');
 assert.equal(buildFancyHomeImagePrompt({title:'Kitchen refresh',artStyle:'BEFORE_AFTER'}).allowed,false);
 const passing={...Object.fromEntries(Object.entries(REVIEW_MAX).map(([key,max])=>[key,max])),matchesTheme:true,styleFit:true,notMisleading:true,materialFidelity:true,noCriticalDefects:true};
 assert.equal(evaluateHomeVisual(passing).score,100);
 assert.equal(evaluateHomeVisual({...passing,match:0}).approved,false);
 assert.equal(evaluateHomeVisual({...passing,notMisleading:false}).approved,false);
 let called=false;
 const gated=await renderFancyHomeVisual({category:'HOME',slug:'review-only',title:'Kitchen'},{
  env:{},fetcher:async()=>{called=true;throw Error('network must not run');}
 });
 assert.equal(gated.status,'DISABLED');
 assert.equal(called,false);
 assert.equal(MIN_SCORE,85);
 console.log('Fancy HOME visual policy and disabled-by-default checks passed');
}
run().catch(error=>{console.error(error);process.exitCode=1});
