'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {authorized,page}=require('../src/services/PasarelaPrivatePreviewV2');
const pass='a-long-test-password-for-preview-only';
test('private view requires correct credentials',()=>{assert.equal(authorized('Basic '+Buffer.from('pasarela:'+pass).toString('base64'),pass),true);assert.equal(authorized(undefined,pass),false);assert.equal(authorized('Basic '+Buffer.from('pasarela:wrong').toString('base64'),pass),false);});
test('rendered content is escaped and points to real stored image routes',()=>{const k='a'.repeat(64);const html=page([{key:k,theme:'<script>alert(1)</script>',caption:'<b>example</b>',status:'PREVIEW',created_at:new Date('2026-12-01T10:00:00Z'),has_feed:true}]);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));assert.ok(html.includes('/image/'+k+'/feed'));assert.ok(html.includes('/image/'+k+'/story'));});
