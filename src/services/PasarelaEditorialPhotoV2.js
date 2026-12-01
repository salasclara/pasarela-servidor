'use strict';
const {createCanvas,loadImage}=require('@napi-rs/canvas');
function safePhoto(p){
 try{const u=new URL(p.src.large2x||p.src.large),page=new URL(p.url);return Number.isSafeInteger(p.id)&&u.protocol==='https:'&&u.hostname==='images.pexels.com'&&!u.username&&!u.password&&!u.port&&page.protocol==='https:'&&page.hostname==='www.pexels.com'&&p.width>=800&&p.height>=800&&typeof p.photographer==='string'&&p.photographer.trim()&&typeof p.alt==='string'&&p.alt.trim();}catch{return false;}
}
async function getPhoto(query,{pool,fetcher=fetch,apiKey=process.env.PEXELS_API_KEY}={}){
 if(!apiKey||!pool||typeof query!=='string'||!query.trim()||query.length>90)return null;
 await pool.query("CREATE TABLE IF NOT EXISTS pasarela_photo_used_v2 (id bigint PRIMARY KEY, source text NOT NULL, photographer text NOT NULL, used_at timestamptz DEFAULT now())");
 const url=new URL('https://api.pexels.com/v1/search');url.searchParams.set('query',query);url.searchParams.set('orientation','portrait');url.searchParams.set('per_page','12');
 const res=await fetcher(url,{headers:{Authorization:apiKey},redirect:'error',signal:AbortSignal.timeout(15000)});if(!res.ok)return null;
 const data=await res.json();
 for(const p of (data.photos||[]).filter(safePhoto)){
 const exists=await pool.query('SELECT id FROM pasarela_photo_used_v2 WHERE id=$1',[p.id]);if(exists.rowCount)continue;
 const response=await fetcher(p.src.large2x||p.src.large,{redirect:'error',signal:AbortSignal.timeout(15000)});if(!response.ok)continue;
 const length=Number(response.headers.get('content-length'));if(length>12000000)continue;
 const reader=response.body.getReader();let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>12000000){await reader.cancel();break;}chunks.push(Buffer.from(value));}if(size>12000000)continue;
 const buffer=Buffer.concat(chunks);if(buffer[0]!==255||buffer[1]!==216||buffer[2]!==255)continue;
 const image=await loadImage(buffer);if(!image.width||!image.height||image.width*image.height>40000000)continue;
 const reservation=await pool.query('INSERT INTO pasarela_photo_used_v2(id,source,photographer) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[p.id,p.url,p.photographer]);if(!reservation.rowCount)continue;
 return {image,source:p.url,photographer:p.photographer.slice(0,100),id:p.id};
 }
 return null;
}
function compose(photo,headline,w,h){
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');ctx.fillStyle='#23152f';ctx.fillRect(0,0,w,h);
 const top=Math.round(h*.11),bottom=Math.round(h*.67),ih=bottom-top;
 const scale=Math.max(w/photo.image.width,ih/photo.image.height);
 ctx.save();ctx.beginPath();ctx.rect(0,top,w,ih);ctx.clip();ctx.drawImage(photo.image,(w-photo.image.width*scale)/2,top+(ih-photo.image.height*scale)/2,photo.image.width*scale,photo.image.height*scale);ctx.restore();
 ctx.fillStyle='#e91e8f';ctx.fillRect(70,top-12,w-140,8);
 ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='bold 32px sans-serif';ctx.fillText('PASARELA STUDIO INTERNACIONAL',w/2,top-35,w-130);
 ctx.font='bold 58px sans-serif';const lines=[];let line='';for(const word of headline.split(/\s+/)){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>w-150){lines.push(line);line=word;}else line=next;}if(line)lines.push(line);if(lines.length>4)throw Error('HEADLINE_TOO_LONG');
 let y=bottom+Math.round((h-bottom-110-lines.length*70)/2)+65;for(const l of lines){ctx.fillText(l,w/2,y,w-150);y+=70;}
 ctx.fillStyle='#78b843';ctx.fillRect(w/2-120,h-115,240,6);
 ctx.font='26px sans-serif';ctx.fillStyle='#fff';ctx.fillText('Foto ilustrativa: '+photo.photographer+' / Pexels',w/2,h-65,w-120);
 return canvas.toBuffer('image/png');
}
async function renderEditorialPhoto(draft,options){
 // Only general fashion advice, never imply a stock image depicts a specific news event.
 if(draft.format!=='ORIGINAL_LIFESTYLE_DISCUSSION'||!draft.imageQuery)return null;
 const photo=await getPhoto(draft.imageQuery,options);if(!photo)return null;
 return {feed:compose(photo,draft.headline,1080,1350),story:compose(photo,draft.headline,1080,1920),credit:'Foto ilustrativa: '+photo.photographer+' / Pexels',source:photo.source};
}
module.exports={safePhoto,compose,renderEditorialPhoto};
