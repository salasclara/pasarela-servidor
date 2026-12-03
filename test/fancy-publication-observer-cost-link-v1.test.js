'use strict';
const assert=require('node:assert/strict');
const {createFancyPublicationObserver}=require('../src/services/FancyPublicationObserver');
const statements=[];
const pool={async query(sql,params){
 statements.push({sql,params});
 if(sql.startsWith('UPDATE fancy_home_production_budget_v1'))return {rowCount:1,rows:[{estimated_micros:'71200'}]};
 if(sql.includes('INSERT INTO fancy_analytics_observations'))return {rowCount:1,rows:[{id:8,created_at:'2026-12-03T15:00:00Z'}]};
 return {rowCount:0,rows:[]};
}};
(async()=>{
 const observer=createFancyPublicationObserver(pool);
 const saved=await observer.observeFacebookPublication({category:'HOME',headline:'Ordenar despensa',externalPostId:'page_456',productionBudgetId:'fancy-home:2026-12:abc'});
 assert.equal(saved.id,8);
 assert.equal(statements.some(x=>x.sql.startsWith('UPDATE fancy_home_production_budget_v1')&&x.params[1]==='page_456'),true);
 assert.equal(statements.some(x=>x.sql.includes('INSERT INTO fancy_analytics_observations')),true);
 console.log('Fancy publication analytics cost-link checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});
