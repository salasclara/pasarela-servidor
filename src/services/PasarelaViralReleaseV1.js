'use strict';
const {CURRENT_EDITORIAL_EVIDENCE_SQL}=require('./PasarelaEditorialQualityV2');
// Explicit single-package release; never invoked by discovery or a restart alone.
// A reserved/uncertain package is never retried automatically.
const PAGE='160291140702239';
// Only remove internal discovery links and Pexels photo URLs from the outgoing caption.
// Preserve the full stored caption, photo credit, evidence, and any other source links.
function publicCaption(caption){
 return String(caption).split(/\r?\n/).filter(line=>!/^Tema de actualidad detectado en:\s+https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}\s*$/.test(line.trim())).map(line=>line.trim()==='Imagen editorial ilustrativa generada con IA'?'Imagen editorial creada con IA':line.replace(/^(Foto ilustrativa: .+? \/ Pexels)\s+—\s+https:\/\/www\.pexels\.com\/photo\/[^\s]+\s*$/, '$1')).join('\n').replace(/\n{3,}/g,'\n\n').trim();
}
async function publishOne({pool,key,format,token,pageId,enabled,fetcher=fetch}){
 if(enabled!==true||String(pageId)!==PAGE||!token||! /^[a-f0-9]{64}$/.test(key||'')||format!=='feed_photo')throw Error('RELEASE_NOT_AUTHORIZED');
 async function request(path,options={}){
 const response=await fetcher('https://graph.facebook.com/v26.0/'+path,{...options,headers:{Authorization:'Bearer '+token,...options.headers},redirect:'error',signal:AbortSignal.timeout(25000)});
 const data=await response.json();
 if(!response.ok||data.error)throw Error('FACEBOOK_API_FAILURE');
 return data;
 }
 const who=await request('me?fields=id');if(String(who.id)!==PAGE)throw Error('PAGE_MISMATCH');
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS story_external_id text');
 await pool.query('ALTER TABLE pasarela_viral_outbox_v1 ADD COLUMN IF NOT EXISTS viral_evidence jsonb, ADD COLUMN IF NOT EXISTS photo_verified boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS visual_evidence jsonb');
 const reserved=await pool.query("UPDATE pasarela_viral_outbox_v1 SET status='RESERVED' WHERE key=$1 AND status='PREVIEW' AND feed IS NOT NULL AND photo_verified=true AND "+CURRENT_EDITORIAL_EVIDENCE_SQL+" AND visual_evidence->>'kind'='AI_EDITORIAL_V1' AND visual_evidence->>'approved'='true' AND (visual_evidence->>'score')::integer>=85 AND (( viral_evidence IS NOT NULL AND (viral_evidence->>'provider')='YouTube Data API' AND (viral_evidence->>'views')::bigint>=100000 AND (viral_evidence->>'viewsGrowth')::bigint>0 AND (viral_evidence->>'engagementGrowth')::bigint>0 AND (viral_evidence->>'publishedAt')::timestamptz>=now()-interval '48 hours' AND (viral_evidence->>'observedAt')::timestamptz>=now()-interval '24 hours' )"+(process.env.PASARELA_EDITORIAL_RESERVE_ENABLED==='yes'?" OR (viral_evidence IS NULL AND visual_evidence->>'editorialReserve'='true')":"")+") AND created_at >= now()-interval '24 hours' AND created_at <= now() RETURNING key,caption,feed,story",[key]);
 const row=reserved.rows[0];if(!row)return {status:'NOT_RESERVED',published:false};
 let feedId=null,storyId=null;
 try{
 if(format==='feed_photo'){
 const form=new FormData();form.append('source',new Blob([row.feed],{type:'image/png'}),'pasarela-feed.png');form.append('message',publicCaption(row.caption));
 const photo=await request(PAGE+'/photos',{method:'POST',body:form});feedId=photo.post_id||photo.id;
 }else{
 const post=await request(PAGE+'/feed',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({message:publicCaption(row.caption)})});feedId=post.id;
 }
 if(!feedId)throw Error('FEED_RESULT_UNKNOWN');
 await pool.query("UPDATE pasarela_viral_outbox_v1 SET external_id=$2,status='FEED_SENT' WHERE key=$1 AND status='RESERVED'",[key,String(feedId)]);
 const form=new FormData();form.append('published','false');form.append('source',new Blob([row.story],{type:'image/png'}),'pasarela-story.png');
 const photo=await request(PAGE+'/photos',{method:'POST',body:form});if(!photo.id)throw Error('STORY_UPLOAD_UNKNOWN');
 const story=await request(PAGE+'/photo_stories',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({photo_id:String(photo.id)})});
 if(story.success!==true)throw Error('STORY_RESULT_UNKNOWN');storyId=story.post_id||null;
 await pool.query("UPDATE pasarela_viral_outbox_v1 SET status='PUBLISHED',story_external_id=$2 WHERE key=$1",[key,storyId]);
 return {status:'PUBLISHED',published:true,feedId,storyId,format};
 }catch{
 try{await pool.query("UPDATE pasarela_viral_outbox_v1 SET status='RECONCILE_REQUIRED' WHERE key=$1",[key]);}catch{}
 return {status:'RECONCILE_REQUIRED',published:feedId?true:null,feedId,storyId,retryAutomatically:false};
 }
}
module.exports={publishOne,publicCaption};
