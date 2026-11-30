-- Candidate only. Adds financial defense in depth; retains existing legacy eligibility gates.
-- Requires both financial helpers. Does not enable V2 issuance.
CREATE OR REPLACE FUNCTION public.aceite_ativar_pedido_atomico(p_order_id uuid, p_actor_id uuid, p_legal_version text, p_legal_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.aceite_orders%rowtype; p jsonb; items jsonb; total numeric; sum_items numeric; subtotal numeric; discount numeric; freight numeric; ev public.aceite_audit_events%rowtype; chosen jsonb; normalized text;
begin
 select * into o from public.aceite_orders where id=p_order_id for update;
 p:=o.order_snapshot->'pedidoCompleto'; items:=o.order_snapshot->'itens';
 if not found or o.origin<>'SIC_SUPRASYS' or o.status<>'rascunho'
 or o.details->>'draftOnly' is distinct from 'true'
 or p->>'numero' is distinct from o.sic_order_number::text
 or p->>'empresa' is distinct from o.sic_company_id::text
 or upper(trim(coalesce(p->>'liberado','')))<>'S'
 or o.order_snapshot->'validacao'->>'valido' is distinct from 'true'
 or ((o.order_snapshot->'validacao' ? 'financeiroV2' OR o.order_snapshot->'pedidoCompleto' ? 'enderecoEntregaResolucao') AND public.aceite_validar_financeiro_snapshot(o.order_snapshot) IS DISTINCT FROM true)
 or jsonb_typeof(items) is distinct from 'array'
 or jsonb_array_length(items)=0 or jsonb_array_length(items)>200
 or length(trim(coalesce(p->'cliente'->>'nome','')))<2
 or length(trim(coalesce(p->>'nomeEmpresa',p->>'razaoSocialEmpresa','')))=0
 or length(trim(coalesce(p->>'tipoVenda',p->>'tipoVendaDescricao',p->>'tipoVendaCodigo','')))=0
 
 then raise exception 'Espelho SIC invalido'; end if;

 select * into ev from public.aceite_audit_events
 where order_id=p_order_id and action='sic_delivery_address_reviewed'
 and actor_id=p_actor_id::text order by created_at desc,id desc limit 1;
 if ev.id is null or ev.metadata->>'manualReview' is distinct from 'true'
 or ev.metadata->>'sourceRequestId' is distinct from o.order_snapshot->>'sourceRequestId'
 or ev.metadata->>'snapshotRevision' is distinct from coalesce(o.details->>'snapshotRevision','1')
 or ev.metadata->>'companyId' is distinct from o.sic_company_id::text
 or ev.metadata->>'orderNumber' is distinct from o.sic_order_number::text
 or ev.metadata->>'deliveryAddress' is distinct from trim(coalesce(nullif(p->>'localEntrega',''),p->>'enderecoEntrega',''))
 then raise exception 'Conferencia de entrega ausente ou desatualizada'; end if;
 if ev.metadata->'deliverySelection'->>'origem'='ARQCADEND' then
 select x.value into chosen from jsonb_array_elements(coalesce(o.order_snapshot->'enderecosEntrega','[]'::jsonb)) x
 where x.value->>'origem'='ARQCADEND' and x.value->>'ativo'='true'
 and x.value->>'sequencia'=ev.metadata->'deliverySelection'->>'sequencia' limit 1;
 elsif ev.metadata->'deliverySelection'->>'origem'='ARQCAD'
 and not exists (select 1 from jsonb_array_elements(coalesce(o.order_snapshot->'enderecosEntrega','[]'::jsonb)) x
 where x.value->>'origem'='ARQCADEND' and x.value->>'ativo'='true')
 then chosen:=o.order_snapshot->'enderecoCadastralEntrega';
 else raise exception 'Selecao de entrega invalida'; end if;
 if chosen is null or nullif(trim(coalesce(chosen->>'endereco','')),'') is null
 or nullif(trim(coalesce(chosen->>'cidade','')),'') is null
 then raise exception 'Endereco SIC incompleto'; end if;
 select string_agg(trim(v),', ' order by n) into normalized
 from unnest(array[chosen->>'endereco',chosen->>'numero',chosen->>'bairro',chosen->>'cidade',chosen->>'uf',chosen->>'cep'])
 with ordinality as a(v,n) where nullif(trim(coalesce(v,'')),'') is not null;
 if normalized is distinct from ev.metadata->>'selectedAddress'
 then raise exception 'Endereco confirmado diverge do SIC'; end if;
 p:=jsonb_set(p,'{localEntregaSicOriginal}',to_jsonb(coalesce(nullif(p->>'localEntrega',''),p->>'enderecoEntrega','')),true);
 p:=jsonb_set(p,'{localEntrega}',to_jsonb(normalized),true);
 if not exists(select 1 from public.aceite_legal_versions
 where version=p_legal_version and content_sha256=p_legal_sha256 and status='homologado')
 then raise exception 'Versao juridica nao homologada'; end if;
 if not (coalesce(p->'valores'->>'total','') ~ '^[0-9]+(\.[0-9]+)?$'
 and coalesce(p->'valores'->>'subtotal','') ~ '^[0-9]+(\.[0-9]+)?$'
 and coalesce(p->'valores'->>'desconto','0') ~ '^[0-9]+(\.[0-9]+)?$'
 and coalesce(p->>'frete','0') ~ '^[0-9]+(\.[0-9]+)?$'
 and coalesce(o.order_snapshot->'validacao'->>'somaItens','') ~ '^[0-9]+(\.[0-9]+)?$')
 then raise exception 'Totais invalidos'; end if;
 total:=(p->'valores'->>'total')::numeric;
 sum_items:=(o.order_snapshot->'validacao'->>'somaItens')::numeric;
 subtotal:=(p->'valores'->>'subtotal')::numeric;
 discount:=coalesce((p->'valores'->>'desconto')::numeric,0);
 freight:=coalesce((p->>'frete')::numeric,0);
 if total<=0 or subtotal<0 or discount<0 or freight<0 or discount>subtotal or abs(subtotal-sum_items)>0.02 or abs(total-(subtotal-discount+freight))>0.02 or exists(
 select 1 from jsonb_array_elements(items) as i
 where length(trim(coalesce(i->>'descricao','')))=0
 or coalesce(i->>'valorTotal','') !~ '^-?[0-9]+(\.[0-9]+)?$')
 then raise exception 'Itens ou totais inconsistentes'; end if;
 update public.aceite_orders set status='aguardando_aceite_pedido',
 order_snapshot=jsonb_set(o.order_snapshot,'{pedidoCompleto}',p,true),
 details=o.details||jsonb_build_object('draftOnly',false,'eligibilityApproved',true,
 'legalDocumentApproved',true,'mirrorComplete',true,'legalVersion',p_legal_version,
 'legalSha256',p_legal_sha256,'deliveryAddress',normalized,'verifiedBy',p_actor_id,'verifiedAt',clock_timestamp()),
 updated_at=clock_timestamp() where id=p_order_id;
 insert into public.aceite_audit_events(order_id,actor_type,actor_id,action,metadata)
 values(p_order_id,'usuario',p_actor_id::text,'sic_mirror_verified_for_acceptance',
 jsonb_build_object('legalVersion',p_legal_version,'legalSha256',p_legal_sha256,
 'sourceRequestId',o.order_snapshot->>'sourceRequestId',
 'manualReview',true,'externalERPWrite',false));
 return jsonb_build_object('activated',true,'orderId',p_order_id);
end $function$;


CREATE OR REPLACE FUNCTION public.aceite_atualizar_rascunho_sic(p_order_id uuid, p_request_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare o public.aceite_orders%rowtype; q public.aceite_sic_requests%rowtype; p jsonb; i jsonb; v jsonb; n numeric; total numeric; soma numeric;
begin
 select * into o from public.aceite_orders where id=p_order_id for update;
 if not found or o.origin<>'SIC_SUPRASYS' or o.status<>'rascunho' or o.details->>'draftOnly'<>'true' then raise exception 'Rascunho nao elegivel para atualizacao'; end if;
 if exists(select 1 from public.aceite_tokens where order_id=o.id) or exists(select 1 from public.aceite_acceptances where order_id=o.id) then raise exception 'Pedido possui vinculos de assinatura'; end if;
 select * into q from public.aceite_sic_requests where id=p_request_id and requested_by=p_actor_id and status='completed';
 if not found or q.finished_at is null or q.finished_at < now()-interval '30 minutes' or q.finished_at>now()+interval '1 minute' then raise exception 'Consulta SIC nao autorizada ou expirada'; end if;
 p:=q.result->'pedidoCompleto';i:=q.result->'itens';v:=q.result->'validacao';
 if jsonb_typeof(coalesce(q.result->'enderecosEntrega','[]'::jsonb)) <> 'array' or (q.result ? 'enderecoCadastralEntrega' and jsonb_typeof(q.result->'enderecoCadastralEntrega') not in ('object','null')) then raise exception 'Enderecos SIC invalidos'; end if;
 if p is null or jsonb_typeof(i)<>'array' or jsonb_array_length(i) not between 1 and 200 or
 (p->>'numero')::bigint<>o.sic_order_number or (p->>'empresa')::integer<>o.sic_company_id or q.order_number<>o.sic_order_number or
 upper(trim(p->>'liberado'))<>'S' or v->>'valido'<>'true' or
 nullif(p->'cliente'->>'nome','') is null or nullif(p->'valores'->>'total','') is null or nullif(v->>'somaItens','') is null
 then raise exception 'Consulta SIC inconsistente'; end if;
 total:=(p->'valores'->>'total')::numeric;soma:=(v->>'somaItens')::numeric;
 if total<=0 or (p->'valores'->>'subtotal') is null or (p->'valores'->>'desconto') is null or (p->'valores'->>'subtotal')::numeric<0 or (p->'valores'->>'desconto')::numeric<0 or (p->'valores'->>'desconto')::numeric>(p->'valores'->>'subtotal')::numeric or coalesce((p->>'frete')::numeric,0)<0 or abs((p->'valores'->>'subtotal')::numeric-soma)>0.02 or abs(total-((p->'valores'->>'subtotal')::numeric-(p->'valores'->>'desconto')::numeric+coalesce((p->>'frete')::numeric,0)))>0.02 or exists(select 1 from jsonb_array_elements(i) x where nullif(x->>'descricao','') is null or nullif(x->>'valorTotal','') is null or (x->>'valorTotal')::numeric<0) then raise exception 'Itens ou totais invalidos'; end if;
 if o.order_snapshot->>'sourceRequestId'=q.id::text then return jsonb_build_object('updated',false,'orderId',o.id);end if;
 update public.aceite_orders set order_snapshot=jsonb_build_object('pedidoCompleto',p,'itens',i,'validacao',v,'sourceRequestId',q.id,'enderecosEntrega',coalesce(q.result->'enderecosEntrega','[]'::jsonb),'enderecoCadastralEntrega',coalesce(q.result->'enderecoCadastralEntrega','null'::jsonb),'refreshedAt',now()),
 details=jsonb_set(coalesce(o.details,'{}'::jsonb),'{snapshotRevision}',to_jsonb(coalesce((o.details->>'snapshotRevision')::integer,1)+1),true),
 updated_at=now() where id=o.id;
 return jsonb_build_object('updated',true,'orderId',o.id);
end $function$;


CREATE OR REPLACE FUNCTION public.aceite_confirmar_assinatura(p_token_hash text, p_signer_name text, p_signature_path text, p_signature_sha256 text, p_legal_sha256 text, p_legal_version text, p_checklist jsonb, p_user_agent text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 t public.aceite_tokens%rowtype;
 o public.aceite_orders%rowtype;
 a uuid;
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
 select * into t from public.aceite_tokens where token_hash=p_token_hash for update;
 if not found or t.level<>1 or t.used_at is not null or t.revoked_at is not null
 or t.expires_at<=accepted then raise exception 'Token invalido'; end if;
 if p_signature_path <> 'signatures/'||t.order_id::text||'/'||t.id::text||'.png'
 then raise exception 'Caminho da assinatura invalido'; end if;
 select * into o from public.aceite_orders where id=t.order_id for update;
 if not found or o.origin<>'SIC_SUPRASYS' or o.status<>'aguardando_aceite_pedido'
 or o.details->>'legalDocumentApproved' is distinct from 'true'
 or o.details->>'eligibilityApproved' is distinct from 'true'
 or o.details->>'mirrorComplete' is distinct from 'true'
 or o.order_snapshot->'validacao'->>'valido' is distinct from 'true'
 or ((o.order_snapshot->'validacao' ? 'financeiroV2' OR o.order_snapshot->'pedidoCompleto' ? 'enderecoEntregaResolucao') AND public.aceite_validar_financeiro_snapshot(o.order_snapshot) IS DISTINCT FROM true)
 or o.order_snapshot->'pedidoCompleto'->>'numero' is distinct from o.sic_order_number::text
 or o.order_snapshot->'pedidoCompleto'->>'empresa' is distinct from o.sic_company_id::text
 or jsonb_typeof(o.order_snapshot->'itens') is distinct from 'array'
 or jsonb_array_length(o.order_snapshot->'itens')=0
 then raise exception 'Pedido nao homologado'; end if;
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
 update public.aceite_orders set updated_at=accepted
 where id=o.id;
 insert into public.aceite_audit_events(order_id,actor_type,action,metadata,user_agent)
 values(o.id,'cliente_publico','acceptance_signed',
 jsonb_build_object('acceptanceId',a,'legalVersion',p_legal_version,
 'legalSha256',p_legal_sha256,'signatureSha256',p_signature_sha256),
 left(p_user_agent,500));
 return jsonb_build_object('acceptance_id',a,'accepted_at',accepted);
end $function$;


CREATE OR REPLACE FUNCTION public.aceite_emitir_token_atomico(p_order_id uuid, p_token_hash text, p_expires_at timestamp with time zone, p_legal_version text, p_legal_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.aceite_orders%rowtype; t uuid;
begin
 if p_token_hash !~ '^[a-f0-9]{64}$' or p_expires_at<=clock_timestamp()
 or p_expires_at>clock_timestamp()+interval '49 hours'
 then raise exception 'Token invalido'; end if;
 select * into o from public.aceite_orders where id=p_order_id for update;
 if not found or o.origin<>'SIC_SUPRASYS' or o.status<>'aguardando_aceite_pedido'
 or o.details->>'draftOnly' is distinct from 'false'
 or o.details->>'legalDocumentApproved' is distinct from 'true'
 or o.details->>'eligibilityApproved' is distinct from 'true'
 or o.details->>'mirrorComplete' is distinct from 'true'
 or o.details->>'legalVersion' is distinct from p_legal_version
 or o.details->>'legalSha256' is distinct from p_legal_sha256
 or o.order_snapshot->'validacao'->>'valido' is distinct from 'true'
 or ((o.order_snapshot->'validacao' ? 'financeiroV2' OR o.order_snapshot->'pedidoCompleto' ? 'enderecoEntregaResolucao') AND public.aceite_validar_financeiro_snapshot(o.order_snapshot) IS DISTINCT FROM true)
 or o.order_snapshot->'pedidoCompleto'->>'numero' is distinct from o.sic_order_number::text
 or o.order_snapshot->'pedidoCompleto'->>'empresa' is distinct from o.sic_company_id::text
 then raise exception 'Pedido nao homologado'; end if;
 if not exists(select 1 from public.aceite_legal_versions
 where version=p_legal_version and content_sha256=p_legal_sha256 and status='homologado')
 then raise exception 'Versao juridica nao homologada'; end if;
 if exists(select 1 from public.aceite_acceptances where order_id=p_order_id and level=1)
 then raise exception 'Pedido ja assinado'; end if;
 -- Expired tokens are revoked while holding the order lock.
 update public.aceite_tokens set revoked_at=clock_timestamp()
 where order_id=p_order_id and level=1 and used_at is null and revoked_at is null
 and expires_at<=clock_timestamp();
 if exists(select 1 from public.aceite_tokens where order_id=p_order_id
 and level=1 and used_at is null and revoked_at is null)
 then raise exception 'Ja existe link ativo'; end if;
 insert into public.aceite_tokens(order_id,level,token_hash,expires_at)
 values(p_order_id,1,p_token_hash,p_expires_at) returning id into t;
 return jsonb_build_object('issued',true,'tokenId',t);
end $function$;


CREATE OR REPLACE FUNCTION public.aceite_emitir_token_atomico(p_order_id uuid, p_token_hash text, p_expires_at timestamp with time zone, p_legal_version text, p_legal_sha256 text, p_ciphertext text, p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.aceite_orders%rowtype; t uuid;
begin
 if p_token_hash !~ '^[a-f0-9]{64}$' or p_expires_at<=clock_timestamp()
 or p_expires_at>clock_timestamp()+interval '49 hours'
 then raise exception 'Token invalido'; end if;
 select * into o from public.aceite_orders where id=p_order_id for update;
 if not found or o.origin<>'SIC_SUPRASYS' or o.status<>'aguardando_aceite_pedido'
 or o.details->>'draftOnly' is distinct from 'false'
 or o.details->>'legalDocumentApproved' is distinct from 'true'
 or o.details->>'eligibilityApproved' is distinct from 'true'
 or o.details->>'mirrorComplete' is distinct from 'true'
 or o.details->>'legalVersion' is distinct from p_legal_version
 or o.details->>'legalSha256' is distinct from p_legal_sha256
 or o.order_snapshot->'validacao'->>'valido' is distinct from 'true'
 or ((o.order_snapshot->'validacao' ? 'financeiroV2' OR o.order_snapshot->'pedidoCompleto' ? 'enderecoEntregaResolucao') AND public.aceite_validar_financeiro_snapshot(o.order_snapshot) IS DISTINCT FROM true)
 or o.order_snapshot->'pedidoCompleto'->>'numero' is distinct from o.sic_order_number::text
 or o.order_snapshot->'pedidoCompleto'->>'empresa' is distinct from o.sic_company_id::text
 then raise exception 'Pedido nao homologado'; end if;
 if not exists(select 1 from public.aceite_legal_versions
 where version=p_legal_version and content_sha256=p_legal_sha256 and status='homologado')
 then raise exception 'Versao juridica nao homologada'; end if;
 if exists(select 1 from public.aceite_acceptances where order_id=p_order_id and level=1)
 then raise exception 'Pedido ja assinado'; end if;
 -- Expired tokens are revoked while holding the order lock.
 update public.aceite_tokens set revoked_at=clock_timestamp()
 where order_id=p_order_id and level=1 and used_at is null and revoked_at is null
 and expires_at<=clock_timestamp();
 if exists(select 1 from public.aceite_tokens where order_id=p_order_id
 and level=1 and used_at is null and revoked_at is null)
 then raise exception 'Ja existe link ativo'; end if;
 insert into public.aceite_tokens(order_id,level,token_hash,expires_at,recovery_ciphertext,recovery_owner)
 values(p_order_id,1,p_token_hash,p_expires_at,p_ciphertext,p_owner) returning id into t;
 return jsonb_build_object('issued',true,'tokenId',t);
end $function$;
