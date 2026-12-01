-- Candidate only. Requires proposta-evidencia-token-v2.sql and financial validator.
CREATE OR REPLACE FUNCTION public.aceite_emitir_token_atomico(p_order_id uuid, p_token_hash text, p_expires_at timestamp with time zone, p_legal_version text, p_legal_sha256 text, p_ciphertext text, p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.aceite_orders%rowtype; t uuid; is_v2 boolean;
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
 or o.order_snapshot->'pedidoCompleto'->>'numero' is distinct from o.sic_order_number::text
 or o.order_snapshot->'pedidoCompleto'->>'empresa' is distinct from o.sic_company_id::text
 then raise exception 'Pedido nao homologado'; end if;
 is_v2:=coalesce(o.order_snapshot->'validacao' ? 'financeiroV2',false) or coalesce(o.order_snapshot->'pedidoCompleto' ? 'enderecoEntregaResolucao',false);
 if is_v2 then
  if o.details->>'acceptanceEnabled' is distinct from 'true'
  or o.details->>'verifiedBy' is distinct from p_owner::text
  or o.created_by is distinct from p_owner
  or public.aceite_validar_financeiro_snapshot(o.order_snapshot) is distinct from true
  or public.aceite_token_confere_espelho_v2(o.order_snapshot,o.order_snapshot,o.details->>'deliveryAddress',o.details->>'deliveryAddress',coalesce(o.details->>'snapshotRevision','1'),coalesce(o.details->>'snapshotRevision','1'),p_legal_sha256,p_legal_sha256) is distinct from true
  then raise exception 'Evidencia V2 invalida'; end if;
 end if;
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
 insert into public.aceite_tokens(order_id,level,token_hash,expires_at,recovery_ciphertext,recovery_owner,v2_snapshot,v2_delivery_address,v2_snapshot_revision,v2_legal_sha256)
 values(p_order_id,1,p_token_hash,p_expires_at,p_ciphertext,p_owner,case when is_v2 then o.order_snapshot end,case when is_v2 then o.details->>'deliveryAddress' end,case when is_v2 then coalesce(o.details->>'snapshotRevision','1') end,case when is_v2 then p_legal_sha256 end) returning id into t;
 return jsonb_build_object('issued',true,'tokenId',t);
end $function$;

revoke all on function public.aceite_emitir_token_atomico(uuid,text,timestamptz,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.aceite_emitir_token_atomico(uuid,text,timestamptz,text,text,text,uuid) to service_role;
