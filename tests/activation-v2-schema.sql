-- Synthetic schema for isolated CI only. Never run in production.
create table public.aceite_orders(id uuid primary key, created_by uuid, origin text,status text,details jsonb,order_snapshot jsonb,sic_order_number integer,sic_company_id integer,updated_at timestamptz);
create table public.aceite_audit_events(id uuid default gen_random_uuid(),order_id uuid,actor_type text,actor_id text,action text,metadata jsonb,created_at timestamptz default now());
create table public.aceite_sic_requests(id uuid,requested_by uuid,status text,result jsonb);
create table public.aceite_legal_versions(version text,content_sha256 text,status text);
