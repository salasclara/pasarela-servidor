'use strict';
// Measured public video popularity; source video is evidence, never a media asset for reuse.
const queries=['fashion moda outfit','makeup belleza maquillaje','red carpet celebrity moda','Miss Universe pasarela','fashion week runway'];
const count=v=>typeof v==='string'&&/^\d+$/.test(v)?Number(v):null;
function selectMeasured(items,previous,now=new Date()){
 return items.flatMap(v=>{
 const s=v.snippet||{},st=v.statistics||{},id=v.id,age=now.getTime()-Date.parse(s.publishedAt);
 const views=count(st.viewCount),likes=count(st.likeCount),comments=count(st.commentCount),p=previous.get(id);
 if(!/^[\w-]{11}$/.test(id||'')||!s.title||!Number.isFinite(age)||age<0||age>172800000||views===null||views<100000||likes===null||comments===null||!p||now.getTime()-new Date(p.observed_at).getTime()>86400000||now.getTime()<=new Date(p.observed_at).getTime()||views<=Number(p.views)||likes+comments<=Number(p.engagement))return [];
 return [{theme:String(s.title).slice(0,200),evidence:'MEASURED_SOCIAL_VIDEO',viralEvidence:{provider:'YouTube Data API',id,source:'https://www.youtube.com/watch?v='+id,title:String(s.title).slice(0,200),publishedAt:s.publishedAt,observedAt:now.toISOString(),views,engagement:likes+comments,viewsGrowth:views-Number(p.views),engagementGrowth:likes+comments-Number(p.engagement)}}];
 }).sort((a,b)=>b.viralEvidence.viewsGrowth-a.viralEvidence.viewsGrowth);
}
async function discoverMeasured({pool,apiKey=process.env.YOUTUBE_API_KEY,fetcher=fetch,now=new Date(),profile={id:'pasarela',queries,topicPattern:/\\b(fashion|moda|outfit|makeup|maquillaje|beauty|belleza|red carpet|alfombra roja|miss universe|miss universo|runway|pasarela|vestido|dress|couture)\\b/i,minViews:100000}}){
 if(!apiKey)return {status:'YOUTUBE_KEY_REQUIRED',seeds:[]};
 if(!profile||!/^([a-z0-9_]+)$/.test(profile.id)||!Array.isArray(profile.queries)||!profile.queries.length||!(profile.topicPattern instanceof RegExp))throw Error('INVALID_MEASURED_PROFILE');
 const suffix=profile.id==='pasarela'?'':'_'+profile.id;
 const snapshotsTable='pasarela_measured_snapshots'+suffix+'_v1';
 const runsTable='pasarela_measured_runs'+suffix+'_v1';
 await pool.query('CREATE TABLE IF NOT EXISTS '+snapshotsTable+' (id text PRIMARY KEY, views bigint NOT NULL, engagement bigint NOT NULL, observed_at timestamptz NOT NULL)');
 await pool.query('CREATE TABLE IF NOT EXISTS '+runsTable+' (id text PRIMARY KEY)');
 const window=String(Math.floor(now.getTime()/1800000));
 const lock=await pool.query('INSERT INTO '+runsTable+'(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',[window]);if(!lock.rowCount)return {status:'ALREADY_OBSERVED',seeds:[]};
 async function get(path,params){const url=new URL('https://www.googleapis.com/youtube/v3/'+path);for(const [k,v] of Object.entries({...params,key:apiKey}))url.searchParams.set(k,v);const r=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok){let reason='';try{const body=await r.json();const v=body.error?.errors?.[0]?.reason;if(typeof v==='string'&&/^[a-zA-Z0-9_]{1,60}$/.test(v))reason='_'+v;}catch{}throw Error('YOUTUBE_HTTP_'+r.status+reason);}return r.json();}
 try{
 const q=profile.queries[Number(window)%profile.queries.length];
 const search=await get('search',{part:'snippet',type:'video',q,order:'viewCount',publishedAfter:new Date(now.getTime()-172800000).toISOString(),maxResults:'25'});
 const fresh=(search.items||[]).map(i=>i.id?.videoId).filter(i=>/^[\w-]{11}$/.test(i||''));
 const tracking=await pool.query("SELECT id FROM "+snapshotsTable+" WHERE observed_at>=now()-interval '24 hours' ORDER BY views DESC,observed_at DESC LIMIT 25");
 const ids=[...new Set([...fresh,...tracking.rows.map(r=>r.id).filter(id=>/^[\w-]{11}$/.test(id||''))])].slice(0,50);
 if(!ids.length)return {status:'NO_VIDEO_RESULTS',seeds:[],measuredCount:0};
 const data=await get('videos',{part:'snippet,statistics',id:ids.join(',')});
 const items=(data.items||[]).filter(v=>now.getTime()-Date.parse(v.snippet?.publishedAt)>=0&&now.getTime()-Date.parse(v.snippet?.publishedAt)<=172800000).filter(v=>/\b(fashion|moda|outfit|makeup|maquillaje|beauty|belleza|red carpet|alfombra roja|miss universe|miss universo|runway|pasarela|vestido|dress|couture)\b/i.test(v.snippet?.title||''));
 const prior=await pool.query('SELECT id,views,engagement,observed_at FROM '+snapshotsTable+' WHERE id=ANY($1::text[])',[items.map(v=>v.id)]);
 const seeds=selectMeasured(items,new Map(prior.rows.map(r=>[r.id,r])),now);
 for(const v of items){const views=count(v.statistics?.viewCount),likes=count(v.statistics?.likeCount),comments=count(v.statistics?.commentCount);if(views===null||likes===null||comments===null)continue;await pool.query('INSERT INTO '+snapshotsTable+'(id,views,engagement,observed_at) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET views=EXCLUDED.views,engagement=EXCLUDED.engagement,observed_at=EXCLUDED.observed_at WHERE '+snapshotsTable+'.observed_at<EXCLUDED.observed_at',[v.id,views,likes+comments,now]);}
 await pool.query("DELETE FROM "+snapshotsTable+" WHERE observed_at<now()-interval '48 hours'");
 return {status:seeds.length?'MEASURED_READY':'WAITING_FOR_MEASURED_GROWTH',seeds,measuredCount:items.filter(v=>count(v.statistics?.viewCount)!==null&&count(v.statistics?.likeCount)!==null&&count(v.statistics?.commentCount)!==null).length,aboveThreshold:items.filter(v=>count(v.statistics?.viewCount)>=(profile.minViews??100000)).length};
 }catch(e){return {status:/^YOUTUBE_HTTP_\d{3}(?:_[a-zA-Z0-9_]{1,60})?$/.test(e.message)?e.message:'MEASURED_DISCOVERY_FAILED',seeds:[]};}
}
module.exports={selectMeasured,discoverMeasured};
