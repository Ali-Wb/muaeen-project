-- LOCAL TESTING ONLY. Never run against Supabase.
-- A minimal stand-in for the parts of a Supabase project that the migrations
-- rely on (the API roles, auth.users, auth.uid(), storage.buckets), so the
-- migrations and the Row Level Security policies can be tested on a plain
-- local PostgreSQL with pgvector.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end
$$;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb not null default '{}'
);

-- Supabase's auth.uid() reads the user id from the request's JWT claims.
create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
                         current_setting('request.jwt.claims', true)::jsonb ->> 'sub'), '')::uuid
$$;

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint
);

grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
-- Supabase grants table privileges in public to the API roles by default.
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;
