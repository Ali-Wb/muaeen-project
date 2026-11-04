-- System (Arch §6): agent jobs and the verified Quran text.

-- FR-57..FR-62: one row per agent per processing run; the student sees each
-- agent's status and can retry a failed agent alone.
create table public.agent_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  run_id uuid not null,
  agent text not null check (agent in (
    'transcriber', 'structure_extractor', 'summariser', 'terminology', 'study_planner',
    'resource_finder', 'quiz_generator', 'writing_coach', 'simplifier', 'tutor'
  )),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (run_id, agent),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index agent_jobs_workspace_idx on public.agent_jobs (workspace_id, created_at);

-- FR-45, FR-46, NFR-9 (DECISIONS.md D2): Tanzil Uthmani text, imported once and
-- never changed by the application. text_normalised (no diacritics or Quranic
-- marks) is used only by the Integrity Guard to detect verse-like text.
create table public.quran_verses (
  surah smallint not null check (surah between 1 and 114),
  ayah smallint not null check (ayah >= 1),
  text_uthmani text not null,
  text_normalised text not null,
  primary key (surah, ayah)
);
