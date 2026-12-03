'use strict';
const assert=require('node:assert/strict');
const {createFancyHomeRecoveryReviewStore,validProposal}=require('../src/services/FancyHomeRecoveryReviewStoreV1');
const proposal={status:'RECOVERY_PROPOSED_REQUIRES_EDITORIAL_REVIEW',sourceDraftSlug:'ordenar-despensa',originalSourceTopic:'organización de despensas',sourceEvidence:{socialViralityConfirmed:false,researchSources:[]},sourceReviewPath:'editorial-drafts/ordenar-despensa.json',imageSha256:'a'.repeat(64),headline:'Una despensa clara por zonas',context:'Agrupa los productos por uso y deja a la vista lo que conviene consumir primero.',question:'¿Qué zona te resulta más difícil ordenar?',requiresNewVisual:false,webApproved:false,distributionApproved:false};
assert.equal(validProposal(proposal),true);
assert.equal(validProposal({...proposal,distributionApproved:true}),false);
let writes=0;
const fetchImpl=async(url,init={})=>{
 if(init.method==='PUT'){writes++;return {ok:true,status:201};}
 if(url.includes('/branches/'))return {ok:true,status:200};
 return {ok:false,status:404};
};
(async()=>{
 const store=createFancyHomeRecoveryReviewStore({token:'test',fetchImpl,dryRun:false});
 const path=store.pathFor(proposal);
 assert.equal(path,'editorial-drafts/recoveries/ordenar-despensa-aaaaaaaaaaaa.json');
 assert.equal((await store.canSave(proposal)).ok,true);
 const saved=await store.save(proposal);
 assert.equal(saved.saved,true);assert.equal(writes,1);
 console.log('Fancy HOME recovery private review store checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});
