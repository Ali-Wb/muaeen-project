-- Private bucket for uploaded material and lecture audio (FR-19, NFR-16).
-- No storage policies are created, so only the server (secret key) can read or
-- write; students receive time-limited signed links from the server.
-- file_size_limit matches MAX_UPLOAD_MB = 50 (G10).
insert into storage.buckets (id, name, public, file_size_limit)
values ('materials', 'materials', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
