-- Candidate only; Bind V2 evidence in the same transaction as consumption.
CREATE OR REPLACE FUNCTION public.aceite_confirmar_assinatura(p_token_hash text, p_signer_name text, p_signature_path text, p_signature_sha256 text, p_legal_sha256 text, p_legal_version text, p_checklist jsonb, p_user_agent text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 t public.aceite_tokens%rowtype;
 o public.aceite_orders%rowtype;
 a uuid;
 target_order uuid;
 is_v2 boolean;
 accepted timestamptz := clock_timestamp();
begin
 if p_token_hash !~ '^[a-f0-9]{64}$' or p_signature_sha256 !~ '^[a-f0-9]{64}$'
 or p_legal_sha256 !~ '^[a-f0-9]{64}$'
 or length(trim(coalesce(p_signer_name,''))) not between 5 and 160
 or p_checklist is null or jsonb_typeof(p_checklist)<>'object'
 or p_checklist->'conferenciaPedido' is distinct from 'true'::jsonb
 or p_checklist->'condicoesFornecimentoGarantia' is distinct from 'true'::jsonb
 or p_checklist->'concordanciaAutorizacao' is distinct from 'true'::jsonb
 then raise exception 'Assinatura invalida'; end if;
 select order_id into target_order from public.aceite_tokens where token_hash=p_token_hash;
 if not found then raise exception 'Token invalido'; end if;
 select * into o from public.aceite_orders where id=target_order for update;
 if not found then raise exception 'Pedido inexistente'; end if;
 select * into t from public.aceite_tokens where token_hash=p_token_hash and order_id=target_order for update;
 accepted:=clock_timestamp();
 if not found or t.level<>1 or t.used_at is not null or t.revoked_at is not null
 or t.expires_at<=accepted then raise exception 'Token invalido'; end if;
 if p_signature_path <> 'signatures/'||t.order_id::text||'/'||t.id::text||'.png'
 then raise exception 'Caminho da assinatura invalido'; end if;
 if o.origin<>'SIC_SUPRASYS' or o.status<>'aguardando_aceite_pedido'
 or o.details->>'legalDocumentApproved' is distinct from 'true'
 or o.details->>'eligibilityApproved' is distinct from 'true'
 or o.details->>'mirrorComplete' is distinct from 'true'
 or o.order_snapshot->'validacao'->>'valido' is distinct from 'true'
 or o.order_snapshot->'pedidoCompleto'->>'numero' is distinct from o.sic_order_number::text
 or o.order_snapshot->'pedidoCompleto'->>'empresa' is distinct from o.sic_company_id::text
 or jsonb_typeof(o.order_snapshot->'itens') is distinct from 'array'
 or jsonb_array_length(o.order_snapshot->'itens')=0
 then raise exception 'Pedido nao homologado'; end if;
 if o.details->>'legalVersion' is distinct from p_legal_version or o.details->>'legalSha256' is distinct from p_legal_sha256 then raise exception 'Versao juridica divergente'; end if;
 is_v2:=coalesce(o.order_snapshot->'validacao' ? 'financeiroV2',false) or coalesce(o.order_snapshot->'pedidoCompleto' ? 'enderecoEntregaResolucao',false);
 if is_v2 then
  if o.details->>'acceptanceEnabled' is distinct from 'true'
  or public.aceite_validar_financeiro_snapshot(o.order_snapshot) is distinct from true
  or public.aceite_token_confere_espelho_v2(t.v2_snapshot,o.order_snapshot,t.v2_delivery_address,o.details->>'deliveryAddress',t.v2_snapshot_revision,coalesce(o.details->>'snapshotRevision','1'),t.v2_legal_sha256,p_legal_sha256) is distinct from true
  then raise exception 'Evidencia do token V2 divergente'; end if;
 end if;
 if not exists (select 1 from public.aceite_legal_versions
 where version=p_legal_version and content_sha256=p_legal_sha256 and status='homologado')
 then raise exception 'Termo nao homologado'; end if;
 insert into public.aceite_acceptances (
 order_id,level,signer_name,signature_storage_path,signature_sha256,
 legal_text_sha256,accepted_at,user_agent,checklist
 ) values (
 o.id,1,trim(p_signer_name),p_signature_path,p_signature_sha256,
 p_legal_sha256,accepted,left(p_user_agent,500),p_checklist
 ) returning id into a;
 update public.aceite_tokens set used_at=accepted where id=t.id;
 -- Keep the order out of manufacturing until the seller verifies the evidence.
 update public.aceite_orders set updated_at=accepted,
 details=case when is_v2 then o.details || jsonb_build_object('signedV2Evidence',
  jsonb_build_object('acceptanceId',a,'snapshot',t.v2_snapshot,'deliveryAddress',t.v2_delivery_address,
   'snapshotRevision',t.v2_snapshot_revision,'legalSha256',t.v2_legal_sha256)) else o.details end
 where id=o.id;
 insert into public.aceite_audit_events(order_id,actor_type,action,metadata,user_agent)
 values(o.id,'cliente_publico','acceptance_signed',
 jsonb_build_object('acceptanceId',a,'legalVersion',p_legal_version,
 'legalSha256',p_legal_sha256,'signatureSha256',p_signature_sha256),
 left(p_user_agent,500));
 return jsonb_build_object('acceptance_id',a,'accepted_at',accepted);
end $function$;

revoke all on function public.aceite_confirmar_assinatura(text,text,text,text,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.aceite_confirmar_assinatura(text,text,text,text,text,text,jsonb,text) to service_role;
