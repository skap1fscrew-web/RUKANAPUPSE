-- Отдельная база AllPlugs. Проект Zakupki сюда не входит.
create schema if not exists app_private;
create table if not exists public.products (id uuid primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.jobs (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.droprise_products (id uuid primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.droprise_jobs (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.droprise_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.allowed_emails (email text primary key);
create table if not exists public.telegram_blogger_requests (id uuid primary key, actor text not null, result jsonb not null, created_at timestamptz not null default now());
create table if not exists app_private.users (
 id uuid primary key, email text not null unique, password_hash text not null,
 disabled boolean not null default false, created_at timestamptz not null default now()
);
create table if not exists app_private.sessions (
 token_hash text primary key, user_id uuid not null references app_private.users(id) on delete cascade,
 csrf text not null, expires_at timestamptz not null, created_at timestamptz not null default now()
);
create index if not exists sessions_expiry on app_private.sessions(expires_at);
create table if not exists app_private.password_resets (
 token_hash text primary key, user_id uuid not null references app_private.users(id) on delete cascade,
 expires_at timestamptz not null
);
create table if not exists app_private.rate_limits (
 key text primary key, attempts integer not null, expires_at timestamptz not null
);
create table if not exists app_private.events (
 seq bigserial primary key, table_name text not null, row_key text not null, event_type text not null,
 created_at timestamptz not null default now()
);
create table if not exists app_private.audit (
 id bigserial primary key, actor text not null, table_name text not null, row_key text not null,
 operation text not null, old_value jsonb, new_value jsonb, created_at timestamptz not null default now()
);
create or replace function app_private.track_change() returns trigger language plpgsql as $$
declare before_row jsonb; after_row jsonb; k text;
begin
 before_row = case when TG_OP='INSERT' then null else to_jsonb(old) end;
 after_row = case when TG_OP='DELETE' then null else to_jsonb(new) end;
 if TG_OP='UPDATE' and (before_row-'updated_at')=(after_row-'updated_at') then return new; end if;
 k=coalesce(after_row->>'id',after_row->>'key',before_row->>'id',before_row->>'key');
 perform pg_advisory_xact_lock(74380912);
 insert into app_private.events(table_name,row_key,event_type) values(TG_TABLE_NAME,k,TG_OP);
 insert into app_private.audit(actor,table_name,row_key,operation,old_value,new_value)
 values(coalesce(nullif(current_setting('app.actor',true),''),'migration'),TG_TABLE_NAME,k,TG_OP,before_row,after_row);
 if TG_OP='DELETE' then return old; end if;
 return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['products','jobs','settings','droprise_products','droprise_jobs','droprise_settings'] loop
  execute format('drop trigger if exists allplugs_change on public.%I',t);
  execute format('create trigger allplugs_change after insert or update or delete on public.%I for each row execute function app_private.track_change()',t);
 end loop;
end $$;
revoke all on schema app_private from public;
revoke all on all tables in schema app_private from public;
revoke all on all tables in schema public from public;
