'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

test('modal de consulta tem dialog acessivel e passos reais do backend',()=>{
 const code=read('src/components/OrderLoadingModal.jsx');
 assert.match(code,/aria-modal="true"/);
 assert.match(code,/role="dialog"/);
 for(const state of ['enviando','pending','processing','montando','verificando','erro']){
  assert.ok(code.includes(state),'Etapa ausente: '+state);
 }
 assert.match(code,/animate-spin/);
 assert.match(code,/Tempo decorrido/);
 assert.match(code,/Fechar e tentar novamente/);
});

test('modal acompanha todo o ciclo SIC incluindo erro e timeout',()=>{
 const code=read('src/components/VendorWorkflow.jsx');
 assert.match(code,/OrderLoadingModal/);
 assert.match(code,/setLoadingPhase\('enviando'\)/);
 assert.match(code,/setLoadingPhase\('montando'\)/);
 assert.match(code,/setLoadingPhase\('verificando'\)/);
 assert.match(code,/180000/);
 assert.match(code,/failures>=3/);
 assert.match(code,/setLoadingPhase\(null\)/);
 assert.match(code,/window\.setTimeout\(poll,/);
 assert.match(code,/window\.clearTimeout\(timer\)/);
 assert.match(code,/\[request\?\.requestId,isWaitingForSic\]/);
 assert.doesNotMatch(code,/setInterval\([^\n]*poll/);
});

test('geracao do link apresenta progresso e erro visivel',()=>{
 const code=read('src/components/VendorWorkflowSimplificado.jsx');
 assert.match(code,/setLinkBusy\(true\);setLinkError\(''\)/);
 assert.match(code,/catch\(e\)\{setLinkError\(e.message\);\}/);
 assert.match(code,/linkBusy\?'Processando\.\.\.':'Gerar link do cliente'/);
 assert.match(code,/linkError&&<p role="alert"/);
});
test('envio exige link ativo e impressao exige assinatura integra',()=>{
 const code=read('src/components/VendorWorkflowSimplificado.jsx');
 assert.match(code,/disabled=\{order\.validacao\?\.financeiroV2===true\|\|linkBusy\|\|!deliverySelection\|\|!status\} onClick=\{createAcceptance\}/);
 assert.match(code,/disabled=\{!canIssueV2Link\} onClick=\{issueV2Link\}/);
 assert.doesNotMatch(code,/Registrar conferência interna V2|Gerar ou recuperar link V2/);
 assert.match(code,/customerLink&&status\?\.state==='link_ativo'&&Date\.parse\(status\.latestLink\?\.expiresAt\)>Date\.now\(\)/);
 assert.match(code,/<CustomerWhatsApp/);
 assert.match(read('src/components/order/CustomerWhatsApp.jsx'),/disabled=\{!link\|\|!number\|\|!confirmed\}/);
 assert.match(code,/disabled=\{linkBusy\|\|!evidence\?\.signed\|\|!evidence\?\.signatureIntegrity\} onClick=\{printSigned\}/);
 assert.doesNotMatch(code,/signOrderByToken|aceite_tokens\?.*insert/);
});
