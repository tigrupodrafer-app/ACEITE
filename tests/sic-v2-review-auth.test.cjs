'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {handler}=require('../netlify/functions/sic-v2-review.cjs');
test('V2 review rejects GET before authentication',async()=>{
 const r=await handler({httpMethod:'GET',headers:{}});
 assert.equal(r.statusCode,405);
});
test('V2 review rejects anonymous POST',async()=>{
 const r=await handler({httpMethod:'POST',headers:{},body:'{}'});
 assert.equal(r.statusCode,401);
});
test('V2 review rejects malformed bearer',async()=>{
 const r=await handler({httpMethod:'POST',headers:{authorization:'Bearer a b'},body:'{}'});
 assert.equal(r.statusCode,401);
});
