'use strict';
// Explicit, read-only diagnostic command. Never prints tokens or changes jobs.
const {readDiagnostics}=require('../src/services/FancyWebFirstDiagnosticsPreviewV1');
async function main({env=process.env,PoolClass}={}){
 if(env.FANCY_WEB_FIRST_DIAGNOSTICS!=='yes')return {enabled:false,readOnly:true};
 if(!env.DATABASE_URL)throw Error('Database connection missing');
 const Pool=PoolClass||require('pg').Pool;
 const pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 let client;
 try{client=await pool.connect();return await readDiagnostics(client);}
 finally{if(client)client.release();await pool.end();}
}
if(require.main===module)main().then(x=>console.log(JSON.stringify(x))).catch(()=>{console.error('Diagnostics unavailable; verify connection and required tables');process.exitCode=1;});
module.exports={main};

