'use strict';
// Manual staging preview. Writes PNGs locally and records API usage in the existing ledger.
const {mkdir,writeFile}=require('node:fs/promises');
const {join}=require('node:path');
const {Pool}=require('pg');
const {validate}=require('../src/services/PasarelaDynamicEditorialV2');
const {requestEditorialImage,MODEL}=require('../src/services/PasarelaAIEditorialV1');
const {decodeEditorialJPEG}=require('../src/services/PasarelaJPEGDecodeV1');
const {composeEditorialLayout}=require('../src/services/PasarelaEditorialLayoutV2');
const {assess,requestDigitalReview,usageOf}=require('../src/services/PasarelaEditorialQualityV2');
const budget=require('../src/services/PasarelaProductionBudgetV1');

const samples=[
 {id:'maquillaje',theme:'Maquillaje luminoso',headline:'Delineado ciruela para una mirada luminosa',context:'Delineado ciruela y brillo melocotón en una mirada espontánea junto a una ventana.',question:'¿Qué color usarías para darle luz a tu mirada?',imageQuery:'Laughing adult applying plum eyeliner, peach shimmer, window light, close-up',artStyle:'BEAUTY_EDITORIAL'},
 {id:'sari-universitario',theme:'Sari universitario',headline:'El sari índigo conquista el campus',context:'Un sari de algodón índigo se mueve con una estudiante adulta al cruzar el campus con sus libros.',question:'¿Cómo combinarías un sari para un día de clases?',imageQuery:'Adult Indian student striding on campus, indigo cotton sari, books, sunlit steps',artStyle:'STREET_STYLE'},
 {id:'moda-creativa',theme:'Moda creativa',headline:'Una falda plisada pone la sastrería en movimiento',context:'Una chaqueta asimétrica y una falda plisada vuelven visible el contraste entre estructura y movimiento.',question:'¿Qué silueta te gustaría reinterpretar?',imageQuery:'Adult dancer turning in cobalt asymmetric blazer and lime pleated skirt, rooftop',artStyle:'FASHION_EDITORIAL'}
];

async function main(){
 const env=process.env,directory=process.argv[2];
 if(env.RAILWAY_ENVIRONMENT_NAME!=='pasarela-staging'||!directory||!env.OPENAI_API_KEY||!env.ANTHROPIC_API_KEY||!env.TIKTOK_MCP_DATABASE_URL)throw Error('STAGING_CONFIG_REQUIRED');
 const config=budget.monthlyLimits(env,new Date());
 if(!config)throw Error('STAGING_BUDGET_REQUIRED');
 const drafts=samples.map(sample=>({sample,draft:validate(sample,sample)}));
 const pool=new Pool({connectionString:env.TIKTOK_MCP_DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 await mkdir(directory,{recursive:true});
 try{
  for(const {sample,draft} of drafts){
   const id='VISUAL-V3-FINAL:'+sample.id;
   if(!await budget.reservePackage(pool,{...config,id}))throw Error('SAMPLE_RESERVATION_BLOCKED');
   async function paid(provider,request){
    if(!await budget.beginPaid(pool,id))throw Error('SAMPLE_PAYMENT_BLOCKED');
    const response=await request();
    if(!response.ok)throw Error('SAMPLE_'+provider+'_HTTP_'+response.status);
    const data=await response.json();
    if(!await budget.finishPaid(pool,id,provider,usageOf(data)))throw Error('SAMPLE_COST_UNKNOWN_OR_OVER_RESERVE');
    return data;
   }
   const data=await paid('openai-image-2.5-flare',()=>requestEditorialImage(draft,{apiKey:env.OPENAI_API_KEY}));
   const encoded=data.data?.[0]?.b64_json;
   if(typeof encoded!=='string'||encoded.length>24000000)throw Error('SAMPLE_IMAGE_INVALID');
   const imageBytes=Buffer.from(encoded,'base64'),image=await decodeEditorialJPEG(imageBytes);
   await writeFile(join(directory,sample.id+'.jpg'),imageBytes,{flag:'wx'});
   await writeFile(join(directory,sample.id+'.png'),composeEditorialLayout({image},draft.headline,1080,1350),{flag:'wx'});
   const review=assess(await paid('claude-sonnet-4-6',()=>requestDigitalReview({draft,apiKey:env.ANTHROPIC_API_KEY,imageBytes,allowSuggestion:false})));
   const {rows:[cost]}=await pool.query("UPDATE pasarela_production_budget_v1 SET status='SETTLED' WHERE id=$1 AND NOT cost_unknown AND estimated_micros<=reserved_cents::bigint*10000 RETURNING estimated_micros,paid_calls",[id]);
   const summary={sample:sample.id,headline:draft.headline,model:MODEL,review,costUsd:Number(cost.estimated_micros)/1000000,paidCalls:cost.paid_calls};
   await writeFile(join(directory,sample.id+'.json'),JSON.stringify(summary,null,2),{flag:'wx'});
   console.log(JSON.stringify(summary));
  }
 }finally{await pool.end();}
}
main().catch(error=>{
 const code=String(error.message);
 console.error(/^(?:STAGING|SAMPLE)_[A-Z0-9_.-]+$/i.test(code)?code:'STAGING_SAMPLE_FAILED');
 process.exitCode=1;
});
