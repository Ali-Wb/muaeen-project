-- Arch §5.1 (interface layer: validation · rate limit): how often each student
-- started a costly action in the current one-minute window. Kept in the
-- database, not in a server's memory, so the API stays stateless (NFR-34).
create table public.rate_limits (
  user_id uuid not null references public.users (id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  count integer not null,
  primary key (user_id, bucket)
);

alter table public.rate_limits enable row level security;
create policy rate_limits_owner on public.rate_limits for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
