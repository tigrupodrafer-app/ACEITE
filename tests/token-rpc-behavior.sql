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
