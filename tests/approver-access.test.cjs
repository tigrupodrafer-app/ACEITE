'use strict';
const { test }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');
test('supervisor and vendor share the protected commercial dashboard',()=>{
  const me=read('netlify/functions/me.cjs');
  assert.match(me,/allowedRoles: \['admin', 'vendedor', 'aprovador'\]/);
  const app=read('src/App.jsx');
  assert.match(app,/<PrivatePage><Dashboard \/><\/PrivatePage>/);
  assert.doesNotMatch(app,/<ApproverHome\s*\/>/);
  assert.match(app,/if \(!isAuthenticated\) return <Navigate to="\/Login"/);
  assert.match(app,/user\?\.role!=='admin'/);
});
test('access-restricted screen is translated into Portuguese',()=>{
  const page=read('src/components/UserNotRegisteredError.jsx');
  assert.match(page,/Acesso ainda não autorizado/);
  assert.doesNotMatch(page,/Access Restricted/);
});
