-- Optional proxy evidence. Keep the existing signature RPC compatible.
create or replace function public.aceite_confirmar_assinatura_com_ip(
 p_token_hash text, p_signer_name text, p_signature_path text,
 p_signature_sha256 text, p_legal_sha256 text, p_legal_version text,
 p_checklist jsonb, p_user_agent text, p_ip inet
) returns jsonb language plpgsql set search_path to '' as $$
declare result jsonb;
begin
 if p_ip is null then raise exception 'IP ausente'; end if;
 result := public.aceite_confirmar_assinatura(p_token_hash,p_signer_name,
  p_signature_path,p_signature_sha256,p_legal_sha256,p_legal_version,p_checklist,p_user_agent);
 update public.aceite_acceptances set ip=p_ip where id=(result->>'acceptance_id')::uuid;
 if not found then raise exception 'Evidencia de IP sem aceite'; end if;
 return result;
end $$;
revoke all on function public.aceite_confirmar_assinatura_com_ip(text,text,text,text,text,text,jsonb,text,inet) from public,anon,authenticated;
grant execute on function public.aceite_confirmar_assinatura_com_ip(text,text,text,text,text,text,jsonb,text,inet) to service_role;
