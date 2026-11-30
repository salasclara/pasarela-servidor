'use strict';
// Explicit one-shot operator invocation only. Default is read-only preview.
// Do not set the approval switch in persistent Railway variables.
const PAGE='160291140702239';
const MESSAGE='La elegancia no tiene fecha de vencimiento.\n\nEl verdadero estilo nace de la seguridad con la que llevamos cada prenda.\n\n¿Crees que la elegancia se aprende o se lleva naturalmente?';
async function main(){
 const token=process.env.FACEBOOK_PAGE_TOKEN;
 if(!token||process.env.FACEBOOK_PAGE_ID!==PAGE)throw Error('PAGE_CONFIG_REQUIRED');
 if(process.env.PASARELA_VIRAL_PREVIEW!=='yes')throw Error('STAGING_FLAG_REQUIRED');
 const headers={Authorization:'Bearer '+token};
 const identity=await fetch('https://graph.facebook.com/v26.0/me?fields=id',{headers,signal:AbortSignal.timeout(15000),redirect:'error'});
 const who=await identity.json();
 if(!identity.ok||who.id!==PAGE)throw Error('PAGE_IDENTITY_MISMATCH');
 const approved=process.argv.length===3&&process.argv[2]==='--publish-approved-pasarela-text-once';
 if(!approved){console.log(JSON.stringify({mode:'DRY_RUN',pageMatches:true,message:MESSAGE,published:false}));return;}
 // Check recent posts for exact duplicate; fail closed on read errors.
 const recent=await fetch('https://graph.facebook.com/v26.0/'+PAGE+'/posts?fields=id,message&limit=100',{headers,signal:AbortSignal.timeout(15000),redirect:'error'});
 const posts=await recent.json();
 if(!recent.ok||!Array.isArray(posts.data))throw Error('DUPLICATE_CHECK_FAILED');
 if(posts.data.some(p=>p.message===MESSAGE)){console.log(JSON.stringify({mode:'SKIPPED_DUPLICATE',published:false}));return;}
 const res=await fetch('https://graph.facebook.com/v26.0/'+PAGE+'/feed',{method:'POST',headers:{...headers,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({message:MESSAGE}),signal:AbortSignal.timeout(20000),redirect:'error'});
 const data=await res.json();
 console.log(JSON.stringify({mode:'CONTROLLED_TEXT_TEST',httpStatus:res.status,published:res.ok&&!!data.id,postId:res.ok?data.id:null,errorCode:data.error?.code??null}));
 if(!res.ok||!data.id)process.exitCode=2;
}
main().catch(()=>{console.log(JSON.stringify({ok:false,reason:'CHECK_FAILED_OR_RESULT_UNKNOWN',retryAutomatically:false}));process.exitCode=1;});
