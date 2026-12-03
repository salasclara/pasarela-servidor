'use strict';
const assert=require('node:assert/strict');
const {createFancyFacebookMetricsCollector,metricValue}=require('../src/services/FancyFacebookMetricsCollectorV1');
assert.equal(metricValue([{name:'post_media_view',values:[{value:12}]}],'post_media_view'),12);
assert.equal(metricValue([{name:'x',values:[{value:2}]}],'post_media_view'),null);
const calls=[];const db={async query(sql,params){calls.push([sql,params]);if(sql.includes('SELECT external_post_id'))return {rows:[{external_post_id:'123_456'}]};if(sql.includes('SELECT estimated_micros'))return {rows:[{estimated_micros:'71234'}]};return {rows:[]};}};
const fetcher=async url=>{
 const u=new URL(url);const path=u.pathname;
 if(path.endsWith('/insights'))return {ok:true,status:200,json:async()=>({data:[{name:'post_media_view',values:[{value:100}]},{name:'post_total_media_view_unique',values:[{value:45}]}]})};
 return {ok:true,status:200,json:async()=>({id:'123_456',from:{id:'fancy-page'},comments:{summary:{total_count:4}},reactions:{summary:{total_count:9}},shares:{count:2}})};
};
(async()=>{
 const c=createFancyFacebookMetricsCollector(db,{fetcher});
 const out=await c.collectRecent({pageId:'fancy-page',pageToken:'secret-test',limit:1});
 assert.equal(out.status,'READ_ONLY');assert.equal(out.collected,1);assert.equal(out.items[0].views,100);assert.equal(out.items[0].uniqueViewers,45);assert.equal(out.items[0].reactions,9);assert.equal(out.items[0].comments,4);assert.equal(out.items[0].shares,2);assert.equal(out.items[0].productionCostMicros,71234);
 assert.equal(calls.some(([sql])=>sql.includes('CREATE TABLE IF NOT EXISTS fancy_analytics_facebook_metrics')),true);
 assert.equal(fetcher&&true,true);
 console.log('Fancy Facebook analytics collector checks passed with mocked Graph data');
})().catch(e=>{console.error(e);process.exitCode=1});
