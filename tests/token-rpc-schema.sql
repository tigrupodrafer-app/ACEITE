-- Isolated CI only.
alter table public.aceite_tokens alter column id set default gen_random_uuid(),
 add column order_id uuid, add column level integer, add column token_hash text unique,
 add column expires_at timestamptz, add column used_at timestamptz, add column revoked_at timestamptz,
 add column recovery_ciphertext text, add column recovery_owner uuid;
alter table public.aceite_audit_events add column user_agent text;
create table public.aceite_acceptances(id uuid primary key default gen_random_uuid(),order_id uuid,level integer,signer_name text,signature_storage_path text,signature_sha256 text,legal_text_sha256 text,accepted_at timestamptz,ip inet,user_agent text,checklist jsonb,unique(order_id,level));
