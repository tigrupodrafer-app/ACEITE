'use strict';
// Registro de conferencia de observacoes: nao ativa pedido, nao emite link.
// A ativacao so podera consumir esta evidencia apos validacao atomica na RPC.
const {createHash}=require('node:crypto');
const {validateV2}=require('./_lib/sic-v2-validation.cjs');
const {respond,requireStaff,supabaseFetch,onlyMethod,handleError}=require('./_lib/backend.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid=(message,statusCode=422)=>Object.assign(new Error(message),{statusCode});
const canonical=value=>JSON.stringify(value);
exports.handler=async event=>{
 try{
  onlyMethod(event,'POST');
  const {authUser}=await requireStaff(event,{allowedRoles:['admin','vendedor','aprovador']});
  if(typeof event.body!=='string'||event.body.length>1024)throw invalid('Requisicao invalida',400);
  let input;try{input=JSON.parse(event.body)}catch{throw invalid('JSON invalido',400)}
  if(!UUID.test(input.orderId||'')||input.confirmed!==true)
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
  if(!isV2)throw invalid('Conferencia exclusiva do SIC V2',409);
  const obs=p.observacoes;
  if(!obs||typeof obs!=='object'||Array.isArray(obs)||typeof obs.status!=='string')
   throw invalid('Observacoes SIC indisponiveis',409);
  if(typeof obs.texto!=='string'&&obs.texto!==null)
   throw invalid('Formato de observacoes invalido',409);
  if(!obs.texto?.trim()&&!['SEM_REGISTRO_NA_CHAVE','SEM_TEXTO_NA_CHAVE'].includes(obs.status))
   throw invalid('Ausencia de texto nao confirmada pelo SIC',409);
  const sourceRequestId=o.order_snapshot?.sourceRequestId;
  if(!UUID.test(sourceRequestId||''))throw invalid('Consulta SIC sem origem verificavel',409);
  const snapshotHash=createHash('sha256').update(canonical(o.order_snapshot)).digest('hex');
  const metadata={sourceRequestId,snapshotSha256:snapshotHash,
   snapshotRevision:o.details?.snapshotRevision??1,
   companyId:o.sic_company_id,orderNumber:o.sic_order_number,
   observationStatus:obs.status,observationTextPresent:!!obs.texto?.trim(),
   reviewedAt:new Date().toISOString(),manualReview:true,externalERPWrite:false,
   financialV2:true,acceptanceEnabled:false};
  await supabaseFetch('/rest/v1/aceite_audit_events',{
   method:'POST',headers:{Prefer:'return=minimal'},
   body:{order_id:o.id,actor_type:'usuario',actor_id:authUser.id,
    action:'sic_observations_reviewed',metadata}
  });
  return respond(200,{recorded:true,orderId:o.id,snapshotSha256:snapshotHash,
   message:'Conferencia de observacoes registrada. A assinatura permanece bloqueada.'});
 }catch(error){return handleError(error)}
};
