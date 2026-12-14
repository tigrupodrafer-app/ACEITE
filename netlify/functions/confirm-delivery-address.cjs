'use strict';
// Registro de conferencia de entrega: nao ativa pedido, nao emite link.
// A ativacao so podera consumir esta evidencia apos validacao atomica na RPC.
const {createHash}=require('node:crypto');
const {validateV2}=require('./_lib/sic-v2-validation.cjs');
const {respond,requireStaff,supabaseFetch,onlyMethod,handleError}=require('./_lib/backend.cjs');
const {resolveSicDelivery,resolvePrincipalDelivery,formatDeliveryAddress}=require('../../src/lib/sicLinkedDelivery.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid=(message,statusCode=422)=>Object.assign(new Error(message),{statusCode});
const canonical=value=>JSON.stringify(value);
exports.handler=async event=>{
 try{
  onlyMethod(event,'POST');
  const {authUser}=await requireStaff(event,{allowedRoles:['admin','vendedor','aprovador']});
  if(typeof event.body!=='string'||event.body.length>1024)throw invalid('Requisicao invalida',400);
  let input;try{input=JSON.parse(event.body)}catch{throw invalid('JSON invalido',400)}
  if(typeof input?.orderId!=='string'||!UUID.test(input.orderId)||input.confirmed!==true)
   throw invalid('Identificador e confirmacao obrigatorios');
  const rows=await supabaseFetch('/rest/v1/aceite_orders?id=eq.'+input.orderId+
   '&select=id,status,origin,sic_order_number,sic_company_id,order_snapshot,details&limit=1');
  const o=rows?.[0];
  if(!o||o.status!=='rascunho'||o.origin!=='SIC_SUPRASYS'||o.details?.draftOnly!==true)
   throw invalid('Pedido nao elegivel para conferencia',409);
  const p=o.order_snapshot?.pedidoCompleto;
  if(!p||String(p.numero)!==String(o.sic_order_number)||
    Number(p.empresa)!==Number(o.sic_company_id))throw invalid('Espelho SIC inconsistente',409);
  const isV2=o.order_snapshot?.validacao?.financeiroV2!==undefined||p.enderecoEntregaResolucao!==undefined;
  if(isV2)validateV2(o.order_snapshot,o.sic_order_number);
  // O navegador envia apenas a referencia. As opcoes DEVEM vir do snapshot
  // confiavel produzido pela ponte SIC, nunca de dados fornecidos pelo cliente.
  const selected=input.selection;
  if(!selected||(!isV2&&!['ARQCADEND','ARQCAD'].includes(selected.origem)))
   throw invalid('Selecione explicitamente o endereco de entrega',422);
  const automatic=selected.automatic===true;
  if(automatic&&!isV2)
   throw invalid('Endereco automatico sem vinculo inequivoco no SIC',409);
  const registered=Array.isArray(o.order_snapshot?.enderecosEntrega)
    ?o.order_snapshot.enderecosEntrega:[];
  const cadastral=o.order_snapshot?.enderecoCadastralEntrega;
  let trusted=null;
  if(isV2){
   const candidates=p.enderecoEntregaResolucao?.candidatos;
   if(selected.origem!=='V2'||typeof selected.requestId!=='string'||selected.requestId!==o.order_snapshot.sourceRequestId||!Number.isSafeInteger(selected.candidateIndex)||selected.candidateIndex<0||
      !Array.isArray(candidates)||selected.candidateIndex>=candidates.length)
    throw invalid('Selecione um candidato de entrega V2',422);
   const candidate=candidates[selected.candidateIndex];
   const d=candidate?.dados;
   if(!d||typeof d.logradouro!=='string'||!d.logradouro.trim()||
      typeof d.cidade!=='string'||!d.cidade.trim()||typeof d.uf!=='string'||!d.uf.trim())
    throw invalid('Candidato de entrega incompleto',409);
   const linked=resolveSicDelivery(p.enderecoEntregaResolucao);
   const expected=linked||resolvePrincipalDelivery(p.enderecoEntregaResolucao);
   if(!expected)throw invalid('O SIC não confirmou o endereço de entrega cadastrado no pedido',409);
   if(formatDeliveryAddress(d)!==formatDeliveryAddress(expected.address))
    throw invalid('Endereço divergente do cadastrado no pedido',409);
   if(!linked&&expected.candidateIndex!==selected.candidateIndex)
    throw invalid('Endereço divergente do cadastrado no pedido',409);
   if(!linked&&selected.principalConfirmed!==true)
    throw invalid('Confirme no SIC o endereço principal do cliente',409);
   if(automatic&&linked?.candidateIndex!==selected.candidateIndex)
    throw invalid('Endereco automatico sem vinculo inequivoco no SIC',409);
   trusted={endereco:d.logradouro,numero:d.numero,bairro:d.bairro,cidade:d.cidade,uf:d.uf,cep:d.cep,complemento:d.complemento};
  }else if(selected.origem==='ARQCADEND'){
   const seq=Number(selected.sequencia);
   if(!Number.isSafeInteger(seq)||seq<=0)throw invalid('Sequencia de entrega invalida',422);
   trusted=registered.find(item=>item?.origem==='ARQCADEND'&&item.ativo===true&&
     Number(item.sequencia)===seq);
  }else if(registered.some(item=>item?.origem==='ARQCADEND'&&item.ativo===true)){
   throw invalid('Selecione um dos locais de entrega ativos',409);
  }else if(cadastral?.endereco&&cadastral?.cidade&&selected.sequencia==null){
   trusted=cadastral;
  }
  if(!trusted)throw invalid('Endereco nao validado no snapshot SIC. Atualize a ponte antes de prosseguir',409);
  // Conferencia exige endereco completo; a ativacao ainda exige revisao
  // atomica e associacao do endereco ao documento juridico.
  const normalized=[trusted.endereco,trusted.numero,trusted.bairro,trusted.cidade,
    trusted.uf,trusted.cep,...(isV2?[trusted.complemento]:[])].map(v=>String(v??'').trim()).filter(Boolean).join(', ');
  if((isV2&&(!trusted.endereco||!trusted.cidade||!trusted.uf))||!normalized||normalized.length>1000)throw invalid('Endereco de entrega incompleto',409);
  const address=String(p.localEntrega||p.enderecoEntrega||'').trim();
  if(address.length>1000)throw invalid('Local de entrega ausente no espelho SIC',409);
  const sourceRequestId=o.order_snapshot?.sourceRequestId;
  if(!UUID.test(sourceRequestId||''))throw invalid('Consulta SIC sem origem verificavel',409);
  const snapshotHash=createHash('sha256').update(canonical(o.order_snapshot)).digest('hex');
  const metadata={sourceRequestId,snapshotSha256:snapshotHash,
   deliverySelection:isV2?{origem:'V2',candidateIndex:selected.candidateIndex}:{origem:selected.origem,sequencia:selected.origem==='ARQCADEND'?Number(selected.sequencia):null},
   selectedAddress:normalized,
   snapshotRevision:o.details?.snapshotRevision??1,
   deliveryAddress:address,companyId:o.sic_company_id,orderNumber:o.sic_order_number,
   reviewedAt:new Date().toISOString(),manualReview:!automatic,deliveryConfirmation:automatic?'SIC_VINCULADO':'MANUAL',externalERPWrite:false,
   ...(isV2?{financialV2:true,acceptanceEnabled:false}:{})};
  await supabaseFetch('/rest/v1/aceite_audit_events',{
   method:'POST',headers:{Prefer:'return=minimal'},
   body:{order_id:o.id,actor_type:'usuario',actor_id:authUser.id,
    action:'sic_delivery_address_reviewed',metadata}
  });
  return respond(200,{recorded:true,orderId:o.id,snapshotSha256:snapshotHash,
   message:'Conferencia registrada. A ativacao permanece bloqueada ate validacao atomica.'});
 }catch(error){return handleError(error)}
};
