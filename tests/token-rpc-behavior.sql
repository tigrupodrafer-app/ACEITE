begin;
do $$
declare
 oid uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); tid uuid;
 h text:=repeat('a',64); tok text:=repeat('b',64); sig text:=repeat('c',64);
 result jsonb; checklist jsonb:='{"conferenciaPedido":true,"condicoesFornecimentoGarantia":true,"concordanciaAutorizacao":true}';
begin
 insert into public.aceite_legal_versions values('test',h,'homologado');
 insert into public.aceite_orders(id,origin,status,details,order_snapshot,sic_order_number,sic_company_id)
 values(oid,'SIC_SUPRASYS','aguardando_aceite_pedido',jsonb_build_object('draftOnly',false,'legalDocumentApproved',true,'eligibilityApproved',true,'mirrorComplete',true,'legalVersion','test','legalSha256',h),
 '{"validacao":{"valido":true},"pedidoCompleto":{"numero":123,"empresa":1},"itens":[{}]}',123,1);
 result:=public.aceite_emitir_token_atomico(oid,tok,now()+interval '48 hours','test',h,'test-ciphertext',actor);
 if result->>'issued' is distinct from 'true' then raise exception 'issuance failed'; end if;
 tid:=(result->>'tokenId')::uuid;
 begin
 perform public.aceite_emitir_token_atomico(oid,repeat('d',64),now()+interval '48 hours','test',h,'test-ciphertext',actor);
 raise exception 'duplicate accepted';
 exception when raise_exception then if sqlerrm<>'Ja existe link ativo' then raise; end if; end;
 result:=public.aceite_confirmar_assinatura(tok,'Cliente Teste','signatures/'||oid||'/'||tid||'.png',sig,h,'test',checklist,'test');
 if result->>'acceptance_id' is null then raise exception 'signature failed'; end if;
 if not exists(select 1 from public.aceite_tokens where id=tid and used_at is not null) then raise exception 'token not consumed'; end if;
 begin
 perform public.aceite_confirmar_assinatura(tok,'Cliente Teste','signatures/'||oid||'/'||tid||'.png',sig,h,'test',checklist,'test');
 raise exception 'reuse accepted';
 exception when raise_exception then if sqlerrm<>'Token invalido' then raise; end if; end;
 if (select count(*) from public.aceite_acceptances where order_id=oid)<>1 then raise exception 'duplicate signature'; end if;
end $$;
rollback;

begin;
do $$
declare
 oid uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 tid uuid; aid uuid; result jsonb; snapshot jsonb;
 h text:=repeat('a',64); tok text:=repeat('b',64); sig text:=repeat('c',64);
 address text:='Rua Teste, 10, Panorama, SP';
 approvals jsonb:='{"conferenciaPedido":true,"condicoesFornecimentoGarantia":true,"concordanciaAutorizacao":true}';
 review jsonb;
begin
 snapshot:='{"pedidoCompleto":{"numero":350980,"empresa":6,"liberado":"S","nomeEmpresa":"Drafer","tipoVenda":"Venda","cliente":{"nome":"Cliente Teste"},"valores":{"total":551.41,"totalEfetivo":551.41},"itens":[{"item":1,"descricao":"Telha","valorTotalEfetivo":551.41}],"cobranca":{"parcelas":[{"VALOR":551.41}]},"enderecoEntregaResolucao":{"candidatos":[{"dados":{"logradouro":"Rua Teste","numero":"10","cidade":"Panorama","uf":"SP"}}]},"observacoes":{"status":"revisar"}},"itens":[{"item":1,"descricao":"Telha","valorTotalEfetivo":551.41}],"validacao":{"valido":true,"financeiroV2":true,"identidadeConferida":true,"itensConferem":true,"parcelasConferem":true},"enderecosEntrega":[],"enderecoCadastralEntrega":null}'::jsonb || jsonb_build_object('sourceRequestId',sid);
 insert into public.aceite_legal_versions values('test',h,'homologado');
 insert into public.aceite_sic_requests values(sid,actor,'completed',snapshot);
 insert into public.aceite_orders(id,created_by,origin,status,details,order_snapshot,sic_order_number,sic_company_id)
 values(oid,actor,'SIC_SUPRASYS','rascunho','{"draftOnly":true}',snapshot,350980,6);
 review:=jsonb_build_object('manualReview',true,'sourceRequestId',sid,'snapshotRevision',1,
  'companyId',6,'orderNumber',350980,'snapshotSha256',h);
 insert into public.aceite_audit_events(order_id,actor_type,actor_id,action,metadata)
 values(oid,'usuario',actor::text,'sic_delivery_address_reviewed',review||jsonb_build_object(
  'deliveryAddress','','selectedAddress',address,'deliverySelection',jsonb_build_object('origem','V2','candidateIndex',0)));
 begin
  perform public.aceite_ativar_pedido_atomico(oid,actor,'test',h);
  raise exception 'activation without observations succeeded';
 exception when raise_exception then if sqlerrm<>'Conferencias V2 ausentes ou divergentes' then raise; end if; end;
 insert into public.aceite_audit_events(order_id,actor_type,actor_id,action,metadata)
 values(oid,'usuario',actor::text,'sic_observations_reviewed',review||jsonb_build_object('observationStatus','revisar'));
 result:=public.aceite_ativar_pedido_atomico(oid,actor,'test',h);
 if result->>'acceptanceEnabled' is distinct from 'true' then raise exception 'V2 activation failed'; end if;
 result:=public.aceite_emitir_token_atomico(oid,tok,now()+interval '48 hours','test',h,'test-ciphertext',actor);
 tid:=(result->>'tokenId')::uuid;
 if tid is null then raise exception 'V2 issuance failed'; end if;
 update public.aceite_orders set details=details||'{"snapshotRevision":2}' where id=oid;
 begin
  perform public.aceite_confirmar_assinatura(tok,'Cliente Teste','signatures/'||oid||'/'||tid||'.png',sig,h,'test',approvals,'test');
  raise exception 'changed revision accepted';
 exception when raise_exception then if sqlerrm<>'Evidencia do token V2 divergente' then raise; end if; end;
 update public.aceite_orders set details=details-'snapshotRevision' where id=oid;
 result:=public.aceite_confirmar_assinatura_com_ip(tok,'Cliente Teste','signatures/'||oid||'/'||tid||'.png',sig,h,'test',approvals,'test','192.0.2.10'::inet);
 aid:=(result->>'acceptance_id')::uuid;
 if aid is null or not exists(select 1 from public.aceite_acceptances where id=aid and ip='192.0.2.10'::inet) or not exists(select 1 from public.aceite_orders where id=oid and order_snapshot=snapshot
  and details->'signedV2Evidence' @> jsonb_build_object('acceptanceId',aid,'snapshot',snapshot,'deliveryAddress',address))
  or not exists(select 1 from public.aceite_tokens where id=tid and used_at is not null)
 then raise exception 'V2 evidence not bound to acceptance'; end if;
 if has_function_privilege('anon','public.aceite_confirmar_assinatura(text,text,text,text,text,text,jsonb,text)','EXECUTE')
  or not has_function_privilege('service_role','public.aceite_confirmar_assinatura(text,text,text,text,text,text,jsonb,text)','EXECUTE')
 then raise exception 'incorrect V2 signing grants'; end if;
end $$;
rollback;
