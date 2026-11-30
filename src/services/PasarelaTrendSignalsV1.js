'use strict';
// Signals are supplied by an authorized data source; no scraping or invented metrics.
function evaluateSignal(s, now=Date.now()){
 if(!s || s.authorized!==true || !s.provider || !s.reference) return null;
 const captured=Date.parse(s.capturedAt);
 if(!Number.isFinite(captured)||captured>now||now-captured>72*3600000) return null;
 const valid=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
 if(s.kind==='social'){
  if(![s.reactions,s.comments,s.shares].every(valid)) return null;
  return {kind:'social',provider:s.provider,reference:s.reference,capturedAt:s.capturedAt,
   interactions:s.reactions+s.comments+s.shares,shares:s.shares,
   status:'observed_engagement',viralConfirmed:false};
 }
 if(s.kind==='search' && valid(s.interest) && s.interest<=100)
  return {kind:'search',provider:s.provider,reference:s.reference,capturedAt:s.capturedAt,
    relativeInterest:s.interest,status:'observed_relative_interest'};
 return null;
}
module.exports={evaluateSignal};
