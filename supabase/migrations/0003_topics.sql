-- Topic tree (UML Figure 5: Topic; FR-59). Created before the material tables
-- because chunks link to the topic they were assigned to.
-- G1: a workspace has 0..* topics (none before processing).
-- G2: summaries and key concepts live on the topic (FR-29, FR-63).
-- G4: all AI-generated text is RichText JSON (an array of blocks).
-- G5: content_hash lets reprocessing keep a topic's id and regenerate only
--     topics whose source content changed.
create table public.topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  parent_id uuid references public.topics (id) on delete cascade,
  title text not null,
  position integer not null default 0,
  estimated_minutes integer check (estimated_minutes is null or estimated_minutes >= 0),
  priority text not null default 'normal' check (priority in ('normal', 'high', 'excluded')),
  completed_at timestamptz, -- FR-74
  summary_simplified_ar jsonb,
  summary_en jsonb,
  key_concepts jsonb,
  content_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index topics_workspace_idx on public.topics (workspace_id, parent_id, position);
