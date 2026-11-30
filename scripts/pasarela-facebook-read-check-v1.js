'use strict';
// Read-only engagement check with existing Page token. Does not prove write permissions.
async function main(){
 const token=process.env.FACEBOOK_PAGE_TOKEN;
 const id=process.env.FACEBOOK_PAGE_ID||'160291140702239';
 if(!token||!/^\d+$/.test(id))throw Error('CONFIG');
 const headers={Authorization:'Bearer '+token};
 const res=await fetch('https://graph.facebook.com/v26.0/'+id+'/posts?fields=id&limit=1',{headers,signal:AbortSignal.timeout(15000),redirect:'error'});
 const data=await res.json();
 const ok=res.ok&&Array.isArray(data.data);
 console.log(JSON.stringify({mode:'READ_ONLY',ok,httpStatus:res.status,canReadPosts:ok,errorCode:data.error?.code??null,publishPermissionVerified:false,published:false}));
 if(!ok)process.exitCode=2;
}
main().catch(()=>{console.log(JSON.stringify({ok:false,reason:'READ_CHECK_FAILED',published:false}));process.exitCode=1;});
