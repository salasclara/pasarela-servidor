'use strict';
// Read-only preflight. Run with existing Railway environment variables, not command-line tokens.
// No server import, no database, no publication. Never logs tokens or raw API errors.
async function main(){
 const token=process.env.FACEBOOK_PAGE_TOKEN;
 const expected=process.env.FACEBOOK_PAGE_ID||'160291140702239';
 if(!token){console.log(JSON.stringify({ok:false,reason:'MISSING_PAGE_TOKEN'}));process.exitCode=2;return;}
 if(!/^\d+$/.test(expected))throw Error('INVALID_PAGE_ID');
 const res=await fetch('https://graph.facebook.com/v26.0/me?fields=id,name',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000),redirect:'error'});
 const data=await res.json();
 const matches=res.ok&&String(data.id)===expected;
 console.log(JSON.stringify({mode:'READ_ONLY',ok:matches,httpStatus:res.status,pageMatches:matches,pageName:matches?data.name:null,errorCode:data.error?.code??null,publishPermissionVerified:false,published:false}));
 if(!matches)process.exitCode=2;
}
main().catch(()=>{console.log(JSON.stringify({ok:false,reason:'PREFLIGHT_FAILED',published:false}));process.exitCode=1;});
