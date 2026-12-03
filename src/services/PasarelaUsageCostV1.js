'use strict';
// Standard public USD rates per million tokens, verified 2026-12-02.
// Integer microdollars: one million tokens at $3/M = 3 microdollars per token.
// These estimates are not invoices and exclude taxes, credits and other services.
const nonneg=n=>Number.isSafeInteger(n)&&n>=0;
function estimateMicros(provider,usage){
 if(!usage||!nonneg(usage.input_tokens)||!nonneg(usage.output_tokens))return null;
 let cost;
 if(provider==='openai-image-2.5-flare'){
 const details=usage.input_tokens_details;
 // Generation requests contain only text. Where details are unavailable,
 // conservatively price every input token at the higher image input rate.
 const known=details&&nonneg(details.text_tokens)&&nonneg(details.image_tokens)&&details.text_tokens+details.image_tokens===usage.input_tokens;
 cost=(known?5*details.text_tokens+8*details.image_tokens:8*usage.input_tokens)+30*usage.output_tokens;
 }else if(provider==='claude-sonnet-4-6'){
 const read=usage.cache_read_input_tokens??0,write=usage.cache_creation_input_tokens??0;
 if(!nonneg(read)||!nonneg(write))return null;
 // Use the more expensive one-hour cache-write rate if caching occurs.
 cost=3*usage.input_tokens+15*usage.output_tokens+Math.ceil(read*0.3)+6*write;
 }else return null;
 return nonneg(cost)?cost:null;
}
module.exports={estimateMicros};
