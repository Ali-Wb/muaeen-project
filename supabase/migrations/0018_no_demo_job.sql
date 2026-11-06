-- The demo job kind (a test job for the progress display) is removed: it is not in the requirements.
delete from public.jobs where kind = 'demo';
alter table public.jobs drop constraint if exists jobs_kind_check;
alter table public.jobs add constraint jobs_kind_check check (kind in ('ingest_document', 'transcribe_recording', 'process_workspace', 'plan_workspace'));
