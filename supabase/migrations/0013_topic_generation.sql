-- Incremental processing (G5, FR-63, NFR-28): which content of a topic each
-- per-topic agent last generated its results from. A topic needs an agent again
-- only when it has no row here or its content_hash changed. Lets a run resume
-- after a crash and a retry redo only what is missing.
create table public.topic_generation (
  topic_id uuid not null references public.topics (id) on delete cascade,
  agent text not null check (agent in ('summariser', 'terminology', 'resource_finder', 'quiz_generator', 'writing_coach')),
  user_id uuid not null,
  workspace_id uuid not null,
  content_hash text not null,
  run_id uuid,
  generated_at timestamptz not null default now(),
  primary key (topic_id, agent),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index topic_generation_user_id_idx on public.topic_generation (user_id);

alter table public.topic_generation enable row level security;
create policy topic_generation_owner on public.topic_generation for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- What a processing run was asked to do and what each agent stored (for the student's view and for retries).
alter table public.agent_jobs add column detail jsonb not null default '{}'::jsonb;
