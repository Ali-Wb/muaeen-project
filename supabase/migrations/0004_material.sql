-- Material (Arch §6; UML Figure 4: MaterialSource, Document, Recording,
-- TranscriptSegment, Chunk). Original files live unchanged in Storage (FR-19);
-- these rows point to them by storage_path.

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  file_name text not null,
  file_type text not null check (file_type in ('pdf', 'pptx', 'docx', 'image')), -- FR-11
  storage_path text not null unique,
  page_count integer check (page_count is null or page_count >= 0),
  -- no_text: nothing usable could be extracted (FR-17).
  extraction_status text not null default 'pending'
    check (extraction_status in ('pending', 'processing', 'completed', 'no_text', 'failed')),
  extraction_error text,
  uploaded_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index documents_workspace_idx on public.documents (workspace_id);

create table public.recordings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  file_name text not null,
  storage_path text unique, -- set once the audio is stored (a live recording gets it when it stops)
  duration_sec numeric(10, 3) check (duration_sec is null or duration_sec >= 0),
  mode text not null check (mode in ('live', 'uploaded')),
  permission_confirmed boolean not null default false,
  transcription_status text not null default 'pending'
    check (transcription_status in ('pending', 'processing', 'completed', 'failed')),
  transcription_error text,
  created_at timestamptz not null default now(),
  -- FR-21: a live recording cannot exist without the lecturer-permission confirmation.
  check (mode <> 'live' or permission_confirmed),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index recordings_workspace_idx on public.recordings (workspace_id);

-- FR-23..FR-26: timestamped, confidence-scored segments; edited marks a student correction (G9).
create table public.transcript_segments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  recording_id uuid not null references public.recordings (id) on delete cascade,
  position integer not null,
  start_sec numeric(10, 3) not null check (start_sec >= 0),
  end_sec numeric(10, 3) not null,
  text text not null,
  confidence real not null check (confidence between 0 and 1),
  is_low_confidence boolean not null default false, -- FR-26, NFR-12
  edited boolean not null default false,
  check (end_sec >= start_sec),
  unique (recording_id, position),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);

-- FR-14, FR-18: extracted text in chunks, each with its source and location, and an embedding.
create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  document_id uuid references public.documents (id) on delete cascade,
  recording_id uuid references public.recordings (id) on delete cascade,
  topic_id uuid references public.topics (id) on delete set null, -- UML: Chunk 0..* derivedFrom Topic 0..1
  position integer not null default 0,
  content text not null,
  -- {"kind": "page" | "slide" | "paragraph" | "time", "value": ...}
  location jsonb not null check (location ->> 'kind' in ('page', 'slide', 'paragraph', 'time')),
  embedding extensions.vector(1536),
  created_at timestamptz not null default now(),
  -- A chunk comes from exactly one document or one recording (UML: MaterialSource).
  check (num_nonnulls(document_id, recording_id) = 1),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index chunks_workspace_idx on public.chunks (workspace_id, topic_id);
create index chunks_document_idx on public.chunks (document_id);
create index chunks_recording_idx on public.chunks (recording_id);
