'use strict';
const {effectivePiecePrice}=require('../../../src/lib/sicEffectivePiecePrice.cjs');
const {validateV2}=require('./sic-v2-validation.cjs');
// Candidate projection only. Not an authorization or public endpoint.
function projectV2(snapshot,orderNumber,confirmedAddress){
 validateV2(snapshot,orderNumber);
 const p=snapshot.pedidoCompleto;
 const client=p.cliente||{};
 const scalar=v=>typeof v==='string'||typeof v==='number'?String(v).slice(0,250):null;
 const money=v=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^-?\d+(\.\d+)?$/.test(v)&&Number.isFinite(Number(v))?Number(v):null;
 if(typeof confirmedAddress!=='string'||!confirmedAddress.trim()||confirmedAddress.length>1000)throw Error('Endereco confirmado ausente');
 return {
 company:{name:scalar(p.nomeEmpresa||p.razaoSocialEmpresa),phone:scalar(p.telefoneEmpresa)},
 order:{number:scalar(p.numero),saleType:scalar(p.tipoVenda),date:scalar(p.dataPedido),deliveryDate:scalar(p.dataEntrega),seller:scalar(p.vendedor??p.codigoVendedor),payment:scalar(p.tipoCobranca),deliveryAddress:confirmedAddress,notes:typeof p.observacoes?.texto==='string'?p.observacoes.texto:null},
 client:{name:scalar(client.nome),code:scalar(client.codigo),
  document:scalar(client.cnpj||client.cpf||client.cnpjCpf||p.cnpjCpf),
  phone:scalar(client.telefone||p.telefoneCliente),
  address:scalar([client.endereco,client.numeroEndereco].filter(Boolean).join(', ')||p.endereco),
  city:scalar(client.cidade),state:scalar(client.uf||client.estado),zip:scalar(client.cep)},
 items:snapshot.itens.map(x=>({code:scalar(x.codigoProdutoComercial),description:scalar(x.descricao),unit:scalar(x.unidade),quantity:money(x.quantidade),pieces:money(x.quantidadePecas),weightKg:money(x.pesoLiquidoKg),unitPrice:effectivePiecePrice(x),total:money(x.valorTotalEfetivo)})),
 totals:{subtotal:money(p.valores.subtotal),discount:money(p.valores.desconto),freight:money(p.valores.frete??p.frete),total:money(p.valores.totalEfetivo)},
 installments:p.cobranca.parcelas.map(x=>({number:scalar(x.PARCELA),dueDate:scalar(x.VENC),payment:scalar(x.TIPO_COBRANCA),amount:money(x.VALOR)}))
 };
}
module.exports={projectV2};
