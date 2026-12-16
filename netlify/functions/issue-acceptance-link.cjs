'use strict';
const {tokenMirrorV2}=require('./_lib/token-mirror-v2.cjs');
const {resolveSicDelivery,resolvePrincipalDelivery,formatDeliveryAddress}=require('../../src/lib/sicLinkedDelivery.cjs');
const {projectV2}=require('./_lib/public-mirror-v2.cjs');
// Issue a one-time customer link only after all gates have been approved.
// This endpoint never approves a legal version or marks an SIC draft as eligible.
const {randomBytes,createCipheriv,createDecipheriv} = require('node:crypto');
const {legalForOrder}=require('./_lib/legal-version.cjs');
const {respond,requireStaff,supabaseFetch,sha256,onlyMethod,handleError} = require('./_lib/backend.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid=(message,statusCode=409)=>Object.assign(new Error(message),{statusCode});
exports.handler=async(event)=>{
 try {
  onlyMethod(event,'POST');
  const {authUser}=await requireStaff(event,{allowedRoles:['admin','vendedor','aprovador']});
  if(typeof event.body!=='string'||event.body.length>512) throw invalid('Requisicao invalida',400);
  let body;try{body=JSON.parse(event.body)}catch{throw invalid('JSON invalido',400)}
  if(typeof body?.orderId!=='string'||!UUID.test(body.orderId))throw invalid('Pedido invalido',400);
  const rows=await supabaseFetch('/rest/v1/aceite_orders?id=eq.'+body.orderId+
    '&select=id,created_by,origin,status,order_snapshot,details,sic_order_number,sic_company_id&limit=1');
  const o=rows?.[0],s=o?.order_snapshot,p=s?.pedidoCompleto;
  const legalVersion=legalForOrder(o?.details);
  if(!legalVersion)throw invalid('Versão do termo indisponível para este pedido',409);
  const {legal,legalHash}=legalVersion;
  const isV2=s?.validacao?.financeiroV2!==undefined||p?.enderecoEntregaResolucao!==undefined;
  if(isV2 && !(process.env.ACCEPTANCE_V2_ENABLED === 'true')) throw invalid('Espelho V2 em homologacao. Operacao nao liberada.',409);
  if(!o||o.origin!=='SIC_SUPRASYS'||o.status!=='aguardando_aceite_pedido'||
    o.details?.draftOnly===true||o.details?.legalDocumentApproved!==true||
    o.details?.eligibilityApproved!==true||o.details?.mirrorComplete!==true||
    s?.validacao?.valido!==true||String(p?.numero)!==String(o.sic_order_number)||
    Number(p?.empresa)!==Number(o.sic_company_id)||
    String(p?.liberado||'').toUpperCase()!=='S'||
    !Array.isArray(s.itens)||!s.itens.length) throw invalid('Pedido nao habilitado para link');
  if(isV2){
   if(o.details.acceptanceEnabled!==true || o.details.verifiedBy!==authUser.id ||
      o.created_by!==authUser.id) throw invalid('Emissao V2 indisponivel para este usuario',403);
   projectV2(s,o.sic_order_number,o.details.deliveryAddress);
  }
  const approved=await supabaseFetch('/rest/v1/aceite_legal_versions?version=eq.'+
    encodeURIComponent(legal.version)+'&content_sha256=eq.'+legalHash+
    '&status=eq.homologado&select=id&limit=1');
  if(approved?.length!==1)throw invalid('Versao juridica nao homologada');
  const raw=randomBytes(32).toString('hex');
  const key=Buffer.from(process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY||'','base64');
  if(key.length!==32)throw invalid('Criptografia de links não configurada',503);
  const active=await supabaseFetch('/rest/v1/aceite_tokens?order_id=eq.'+o.id+'&level=eq.1&used_at=is.null&revoked_at=is.null&expires_at=gt.'+encodeURIComponent(new Date().toISOString())+'&select=token_hash,expires_at,recovery_ciphertext,recovery_owner'+(isV2?',v2_snapshot,v2_delivery_address,v2_snapshot_revision,v2_legal_sha256':'')+'&limit=2');
  if(active?.length){
   if(active.length!==1||typeof active[0].recovery_ciphertext!=='string')throw invalid('Link ativo indisponível para recuperação nesta sessão.');
   const t=active[0];let recovered;
   if(isV2 && (t.recovery_owner!==authUser.id || !tokenMirrorV2(t,o,legalHash)))
    throw invalid('Evidencia do link V2 divergente');
   try{
    const parts=t.recovery_ciphertext.split('.');
    if(parts.length!==3)throw Error('ciphertext');
    const [iv,tag,data]=parts.map(x=>Buffer.from(x,'base64'));
    const decipher=createDecipheriv('aes-256-gcm',key,iv);
    decipher.setAAD(Buffer.from(o.id+':'+t.token_hash));decipher.setAuthTag(tag);
    recovered=Buffer.concat([decipher.update(data),decipher.final()]).toString('utf8');
    if(!/^[a-f0-9]{64}$/.test(recovered)||sha256(recovered)!==t.token_hash)throw Error('hash');
   }catch{throw invalid('Não foi possível recuperar o link ativo.',409);}
   if(!Number.isFinite(Date.parse(t.expires_at))||Date.parse(t.expires_at)<=Date.now())throw invalid('Link expirado.',409);
   await supabaseFetch('/rest/v1/aceite_audit_events',{
    method:'POST',headers:{Prefer:'return=minimal'},
    body:{order_id:o.id,actor_type:'usuario',actor_id:authUser.id,action:'acceptance_link_recovered',
     metadata:{originalIssuer:t.recovery_owner,expiresAt:t.expires_at,sharedRecovery:t.recovery_owner!==authUser.id}}
   });
   return respond(200,{token:recovered,expiresAt:t.expires_at,relativeUrl:'/AssinarAceite?token='+recovered,recovered:true});
  }
  const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(o.id+':'+sha256(raw)));
  const encrypted=Buffer.concat([cipher.update(raw,'utf8'),cipher.final()]);
  const ciphertext=[iv,cipher.getAuthTag(),encrypted].map(b=>b.toString('base64')).join('.');
  const expiresAt=new Date(Date.now()+48*60*60*1000).toISOString();
  if(isV2){
   const linked=resolveSicDelivery(p.enderecoEntregaResolucao)||resolvePrincipalDelivery(p.enderecoEntregaResolucao);
   if(!linked)throw invalid('O SIC não confirmou o endereço de entrega cadastrado no pedido',409);
   if(o.details.deliveryAddress!==formatDeliveryAddress(linked.address))
    throw invalid('Endereço divergente do cadastrado no pedido',409);
  }
  const issued=await supabaseFetch('/rest/v1/rpc/aceite_emitir_token_atomico',{
    method:'POST',body:{p_order_id:o.id,p_token_hash:sha256(raw),
      p_expires_at:expiresAt,p_legal_version:legal.version,p_legal_sha256:legalHash,p_ciphertext:ciphertext,p_owner:authUser.id}});
  if(!issued?.issued)throw invalid('Link nao registrado');
  return respond(201,{token:raw,expiresAt,relativeUrl:'/AssinarAceite?token='+raw,
    message:'Link pessoal: compartilhe somente com o cliente correto.'});
 }catch(error){return handleError(error)}
};
