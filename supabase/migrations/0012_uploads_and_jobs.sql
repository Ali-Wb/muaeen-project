-- Uploads (FR-11..FR-13, FR-19) and visible background jobs (FR-58, NFR-8).

-- What was uploaded, as detected from the file's content; the hash lets
-- ingestion skip a file that was already processed (FR-63, CON-6).
alter table public.documents
  add column size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  add column mime_type text,
  add column content_sha256 text;

alter table public.recordings
  add column size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  add column mime_type text,
  add column content_sha256 text;

-- One row per background job a student can see (ingestion, transcription,
-- course processing). Progress is read from here, so it survives closed tabs
-- and process restarts (NFR-8). pg-boss carries only the job id.
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  kind text not null check (kind in ('ingest_document', 'transcribe_recording', 'process_workspace', 'demo')),
  subject_id uuid, -- the document, recording or run the job works on
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  -- [{"key": "extract", "status": "queued" | "running" | "completed" | "failed"}], in order
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  attempts integer not null default 0 check (attempts >= 0),
  error_code text, -- stable code, translated by the client (NFR-24)
  error_detail text, -- for logs only
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index jobs_workspace_idx on public.jobs (workspace_id, created_at desc);
create index jobs_subject_idx on public.jobs (subject_id, created_at desc);
create index jobs_user_id_idx on public.jobs (user_id);

alter table public.jobs enable row level security;
create policy jobs_owner on public.jobs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
