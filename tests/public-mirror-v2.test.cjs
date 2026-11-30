'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {projectV2}=require('../netlify/functions/_lib/public-mirror-v2.cjs');
function fixture(){
 const item={item:1,descricao:'Telha',valorTotal:530.10,valorTotalEfetivo:551.41,pcp:{interno:true}};
 return {pedidoCompleto:{numero:350980,empresa:6,cliente:{nome:'Cliente teste',email:'interno@example.invalid'},valores:{subtotal:530.10,total:551.41,totalEfetivo:551.41},itens:[item],cobranca:{parcelas:[{PARCELA:1,VALOR:551.41,TIPO_COBRANCA:'Boleto'}]},enderecoEntregaResolucao:{},observacoes:{texto:null},pcp:{interno:true}},itens:[item],validacao:{financeiroV2:true,identidadeConferida:true,itensConferem:true,parcelasConferem:true,aptoParaAceite:false,pendencias:[]}};
}
test('projecao V2 usa valores efetivos e parcelas',()=>{
 const p=projectV2(fixture(),350980,'Rua teste, SP');
 assert.equal(p.items[0].total,551.41);
 assert.equal(p.totals.total,551.41);
 assert.equal(p.installments[0].amount,551.41);
 assert.equal(p.order.deliveryAddress,'Rua teste, SP');
});
test('projecao exclui PCP e dados internos',()=>{
 const p=projectV2(fixture(),350980,'Rua teste, SP');
 assert.equal(p.items[0].pcp,undefined);
 assert.equal(p.pcp,undefined);
 assert.equal(p.client.email,undefined);
});
test('projecao rejeita divergencia financeira e endereco ausente',()=>{
 const f=fixture();
 assert.throws(()=>projectV2(f,350980,''));
 f.pedidoCompleto.cobranca.parcelas[0].VALOR=530.10;
 assert.throws(()=>projectV2(f,350980,'Rua teste, SP'));
});
