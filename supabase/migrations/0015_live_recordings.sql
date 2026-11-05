-- Live lecture transcription (Arch §9.2, FR-20, NFR-26). Each ~1-second audio chunk
-- the browser sends is kept here, by sequence number, until the student stops the
-- recording; then the chunks are joined into the recording's audio file in Storage
-- and deleted. Kept in the database (not in a server's memory) so a dropped
-- connection can resume on any API instance (NFR-34).
create table public.live_chunks (
  recording_id uuid not null references public.recordings (id) on delete cascade,
  seq integer not null check (seq >= 0),
  user_id uuid not null,
  workspace_id uuid not null,
  data bytea not null,
  received_at timestamptz not null default now(),
  primary key (recording_id, seq),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index live_chunks_user_id_idx on public.live_chunks (user_id);

alter table public.live_chunks enable row level security;
create policy live_chunks_owner on public.live_chunks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The browser's audio format for a live recording (WebM/Opus in Chrome, MP4/AAC in Safari).
alter table public.recordings add column live_mime_type text;
