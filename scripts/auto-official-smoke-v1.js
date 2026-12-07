'use strict';
const {fetchAutoEvidence}=require('../src/services/AutoOfficialEvidenceV1');
const url='https://www.tdi.texas.gov/Consumer/auto-insurance-shopping-guide.html';
(async()=>{
 const evidence=await fetchAutoEvidence(url);
 if(!/insurance/i.test(evidence.excerpt)||!/coverage|coverages/i.test(evidence.excerpt))throw new Error('Relevant content not found');
 console.log(JSON.stringify({mode:'DRY_RUN',source:evidence.url,retrievedAt:evidence.retrievedAt,excerptLength:evidence.excerpt.length,status:evidence.status,published:false,claudeCalled:false},null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
