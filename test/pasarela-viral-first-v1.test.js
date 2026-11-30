'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {discover,parseTraffic,parseTrends}=require('../src/services/ViralFirstDiscoveryV1');
const now=Date.parse('2026-11-30T18:00:00Z'),date='Mon, 30 Nov 2026 15:00:00 GMT';
const trend=(title,traffic,d=date)=>'<item><title>'+title+'</title><ht:approx_traffic>'+traffic+'</ht:approx_traffic><pubDate>'+d+'</pubDate></item>';
const article=(title,source,id)=>'<item><title>'+title+'</title><source>'+source+'</source><link>https://news.google.com/rss/articles/'+id+'</link><pubDate>'+date+'</pubDate></item>';
const rss=items=>'<rss><channel>'+items.join('')+'</channel></rss>';
test('parses traffic and rejects old or unmeasured trends',()=>{
 assert.equal(parseTraffic('20K+'),20000);
 assert.equal(parseTraffic('1,000+'),1000);
 assert.equal(parseTrends(rss([trend('Tema actual','20K+'),trend('Tema sin medida',''),trend('Tema antiguo','10K+','Fri, 20 Nov 2026 15:00:00 GMT')]),'US',now).length,1);
});
test('discovers trends before researching, rejects unrelated articles, requires distinct sources',async()=>{
 const calls=[];
 const result=await discover({now,fetchText:async url=>{
 calls.push(url);
 if(url.includes('trends.google.com'))return rss([trend('Zendaya','20K+'),trend('Fútbol','50K+')]);
 const q=new URL(url).searchParams.get('q');
 if(q.includes('Zendaya'))return rss([article('Zendaya: vestido de gala','Medio A','1'),article('Zendaya en la alfombra roja','Medio B','2'),article('Moda sin relación','Medio C','3')]);
 return rss([article('Fútbol y resultados','Medio A','4')]);
 }});
 assert.ok(calls.slice(0,2).every(u=>u.includes('trends.google.com')));
 assert.equal(result.candidates.length,1);
 assert.equal(result.candidates[0].theme,'Zendaya');
 assert.equal(result.candidates[0].articles.length,2);
 assert.equal(result.candidates[0].socialViralityConfirmed,false);
 assert.equal(result.published,false);
});
test('does not select a generic article or one-source topic as qualified',async()=>{
 const result=await discover({now,fetchText:async url=>url.includes('trends.google.com')?rss([trend('Zendaya','20K+')]):rss([article('Zendaya: moda y vestido','Medio A','1'),article('Zendaya: moda de gala','Medio A','2')])});
 assert.equal(result.decision,'NO_QUALIFIED_CURRENT_TOPIC');
});
