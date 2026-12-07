'use strict';
// Isolated photo discovery. No publishing, no shared Fancy state, no default API calls.
function createAutoPhotoProvider({apiKey,enabled=false,fetchImpl=globalThis.fetch}={}){
 return async ({query,seenIds=[]}={})=>{
  if(enabled!==true||!apiKey)throw Error('Auto photo preview disabled');
  if(typeof query!=='string'||!query.trim()||query.length>180)throw Error('Invalid photo query');
  const url=new URL('https://api.pexels.com/v1/search');
  url.search=new URLSearchParams({query,per_page:'15',orientation:'portrait'}).toString();
  const r=await fetchImpl(url.href,{headers:{Authorization:apiKey},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Photo provider HTTP '+r.status);
  const data=await r.json();
  const seen=new Set(seenIds.map(String));
  const photos=(Array.isArray(data.photos)?data.photos:[]).filter(p=>{
   if(!p||!Number.isSafeInteger(p.id)||seen.has(String(p.id))||p.width<1080||p.height<1350)return false;
   try{const u=new URL(p.src.large2x);const page=new URL(p.url);return u.protocol==='https:'&&u.hostname==='images.pexels.com'&&!u.username&&!u.password&&!u.port&&page.protocol==='https:'&&page.hostname==='www.pexels.com'&&!page.username&&!page.password&&!page.port;}catch{return false;}
  }).map(p=>({id:p.id,imageUrl:p.src.large2x,sourceUrl:p.url,photographer:String(p.photographer||''),description:String(p.alt||''),width:p.width,height:p.height,status:'needs_visual_and_rights_review'}));
  return {mode:'DRY_RUN',published:false,photos};
 };
}
function buildAutoVisualSpec({headline,brief,photo}={}){
 if(typeof headline!=='string'||!headline.trim()||headline.length>90||typeof brief!=='string'||!brief.trim())throw Error('Invalid visual brief');
 return {mode:'DRY_RUN',published:false,status:'needs_visual_review',brand:'768 AUTO INSURANCE',headline,brief,photo:photo||null,palette:{primary:'#1548F5',accent:'#00DEC7',cta:'#FF6B20',dark:'#101E55'},layouts:[{type:'feed',width:1080,height:1350,header:150,footer:300},{type:'story',width:1080,height:1920,header:260,footer:400}],rules:['Use separate header, photograph and headline zones','Never cover faces with text','Review photo relevance, crop and usage rights','Do not imply pictured people endorse insurance products'],approvalRequired:true};
}
module.exports={createAutoPhotoProvider,buildAutoVisualSpec};
