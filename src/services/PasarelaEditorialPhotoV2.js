'use strict';
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {enhanceEditorialCanvas}=require('./PasarelaFashionEnhancementV1');
function safePhoto(p){
 try{const u=new URL(p.src.large2x||p.src.large),page=new URL(p.url);return Number.isSafeInteger(p.id)&&u.protocol==='https:'&&u.hostname==='images.pexels.com'&&!u.username&&!u.password&&!u.port&&page.protocol==='https:'&&page.hostname==='www.pexels.com'&&p.width>=800&&p.height>=800&&typeof p.photographer==='string'&&p.photographer.trim()&&typeof p.alt==='string'&&p.alt.trim();}catch{return false;}
}
async function getPhoto(query,{pool,fetcher=fetch,apiKey=process.env.PEXELS_API_KEY,brand='pasarela'}={}){
 if(!apiKey||!pool||typeof query!=='string'||!query.trim()||query.length>90)return null;
 if(!/^[a-z0-9_]+$/.test(brand))throw Error('INVALID_PHOTO_BRAND');
 const photoTable=brand==='pasarela'?'pasarela_photo_used_v2':'pasarela_photo_used_'+brand+'_v2';
 await pool.query('CREATE TABLE IF NOT EXISTS '+photoTable+' (id bigint PRIMARY KEY, source text NOT NULL, photographer text NOT NULL, used_at timestamptz DEFAULT now())');
 const url=new URL('https://api.pexels.com/v1/search');url.searchParams.set('query',query);url.searchParams.set('orientation','portrait');url.searchParams.set('per_page','12');
 const res=await fetcher(url,{headers:{Authorization:apiKey},redirect:'error',signal:AbortSignal.timeout(15000)});if(!res.ok)return null;
 const data=await res.json();
 for(const p of rankPhotos(data.photos||[],query).slice(0,5)){
 const exists=await pool.query('SELECT id FROM '+photoTable+' WHERE id=$1',[p.id]);if(exists.rowCount)continue;
 const response=await fetcher(p.src.large2x||p.src.large,{redirect:'error',signal:AbortSignal.timeout(15000)});if(!response.ok)continue;
 const length=Number(response.headers.get('content-length'));if(length>12000000)continue;
 const reader=response.body.getReader();let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>12000000){await reader.cancel();break;}chunks.push(Buffer.from(value));}if(size>12000000)continue;
 const buffer=Buffer.concat(chunks);if(buffer[0]!==255||buffer[1]!==216||buffer[2]!==255)continue;
 const image=await loadImage(buffer);if(!image.width||!image.height||image.width*image.height>40000000)continue;
 const reservation=await pool.query('INSERT INTO '+photoTable+'(id,source,photographer) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[p.id,p.url,p.photographer]);if(!reservation.rowCount)continue;
 return {image,source:p.url,imageUrl:p.src.large2x||p.src.large,alt:p.alt.slice(0,240),photographer:p.photographer.slice(0,100),id:p.id};
 }
 return null;
}
// Favor relevant editorial subjects over arbitrary first results; metadata is not a visual review.
function rankPhotos(photos,query){
 const words=s=>String(s||'').toLowerCase().match(/[a-z]{3,}/g)||[];
 const generic=new Set(['photo','image','editorial','style','fashion','portrait','elegant','wearing','with','and','the','outfit']);
 const terms=[...new Set(words(query).filter(w=>!generic.has(w)))];
 const subject=/\b(woman|women|model|person|man|men|people)\b/i.test(query);
 return photos.filter(safePhoto).map(p=>{
 const alt=words(p.alt),match=terms.filter(w=>alt.some(a=>a===w||a===w+'s'||w===a+'s')).length;
 const person=/\b(woman|women|model|person|man|men|girl|people|female|male)\b/i.test(p.alt);
 const score=match*5+(person&&subject?7:0)+(p.height>=p.width?2:0)+Math.min(p.width,p.height)/2000;
 return {p,score,match,person};
 }).filter(x=>(!subject||x.person)&&(!terms.length||x.match>0)).sort((a,b)=>b.score-a.score).map(x=>x.p);
}
function compose(photo,headline,w,h){
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
 const scale=Math.max(w/photo.image.width,h/photo.image.height);
 ctx.drawImage(photo.image,(w-photo.image.width*scale)/2,(h-photo.image.height*scale)/2,photo.image.width*scale,photo.image.height*scale);
 // Enhance the photograph only, before typography and brand overlays.
 try{enhanceEditorialCanvas(ctx,w,h);}catch{console.log(JSON.stringify({status:'PHOTO_ENHANCEMENT_FALLBACK'}));}
 const gradient=ctx.createLinearGradient(0,h*.42,0,h);
 gradient.addColorStop(0,'rgba(35,21,47,0)');gradient.addColorStop(.55,'rgba(35,21,47,.88)');gradient.addColorStop(1,'#23152f');
 ctx.fillStyle=gradient;ctx.fillRect(0,h*.42,w,h*.58);
 const story=h>1500,top=story?220:90,bottom=story?h-250:h-50;
 ctx.fillStyle='rgba(35,21,47,.82)';ctx.fillRect(55,top-48,w-110,78);
 ctx.textAlign='center';ctx.fillStyle='#fff';ctx.font='bold 32px sans-serif';
 ctx.fillText('PASARELA STUDIO INTERNACIONAL',w/2,top,w-170);
 ctx.fillStyle='#e91e8f';ctx.fillRect(75,top+23,w-150,7);
 const words=String(headline).trim().split(/\s+/);let lines=[],size=72;
 for(;size>=42;size-=4){
 ctx.font='bold '+size+'px serif';lines=[];let line='';
 for(const word of words){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>w-170){lines.push(line);line=word;}else line=next;}
 if(line)lines.push(line);if(lines.length<=4&&lines.every(l=>ctx.measureText(l).width<=w-170))break;
 }
 if(size<42)throw Error('HEADLINE_TOO_LONG');
 const lineHeight=Math.round(size*1.18);let y=bottom-120-(lines.length-1)*lineHeight;
 ctx.fillStyle='#fff';for(const l of lines){ctx.fillText(l,w/2,y,w-170);y+=lineHeight;}
 ctx.fillStyle='#78b843';ctx.fillRect(w/2-110,bottom-90,220,6);
 ctx.fillStyle='#fff';ctx.font='24px sans-serif';ctx.fillText('Foto ilustrativa: '+photo.photographer+' / Pexels',w/2,bottom-46,w-140);
 return canvas.toBuffer('image/png');
}
async function renderEditorialPhoto(draft,options){
 // Only general fashion advice, never imply a stock image depicts a specific news event.
 if(draft.format!=='ORIGINAL_LIFESTYLE_DISCUSSION'||!draft.imageQuery)return null;
 const photo=await getPhoto(draft.imageQuery,options);if(!photo)return null;
 return {feed:compose(photo,draft.headline,1080,1350),story:compose(photo,draft.headline,1080,1920),credit:'Foto ilustrativa: '+photo.photographer+' / Pexels',source:photo.source};
}
module.exports={safePhoto,rankPhotos,getPhoto,compose,renderEditorialPhoto};
