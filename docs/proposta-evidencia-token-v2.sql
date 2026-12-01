-- Candidate migration: not applied to production.
-- Store the exact JSONB snapshot rather than relying on cross-runtime JSON serialization.
alter table public.aceite_tokens
 add column if not exists v2_snapshot jsonb,
 add column if not exists v2_delivery_address text,
 add column if not exists v2_snapshot_revision text,
 add column if not exists v2_legal_sha256 text;
create or replace function public.aceite_token_confere_espelho_v2(
 token_snapshot jsonb, current_snapshot jsonb,
 token_address text, current_address text,
 token_revision text, current_revision text,
 token_legal_hash text, current_legal_hash text
) returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(
 jsonb_typeof(token_snapshot)='object'
 and token_snapshot=current_snapshot
 and token_snapshot->'validacao'->>'financeiroV2'='true'
 and length(trim(token_address)) between 1 and 1000
 and token_address=current_address
 and token_revision ~ '^[1-9][0-9]*$'
 and token_revision=current_revision
 and token_legal_hash ~ '^[a-f0-9]{64}$'
 and token_legal_hash=current_legal_hash,false);
$$;
revoke all on function public.aceite_token_confere_espelho_v2(jsonb,jsonb,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.aceite_token_confere_espelho_v2(jsonb,jsonb,text,text,text,text,text,text) to service_role;
