-- Private bucket for uploaded material and lecture audio (FR-19, NFR-16).
-- Only id and name are set: the other columns (public, file_size_limit) belong
-- to the Storage service's own schema version, and `public` defaults to false.
-- No storage policies are created, so only the server (secret key) can read or
-- write; students receive time-limited signed links from the server. The 50 MB
-- upload limit (G10, MAX_UPLOAD_MB) is enforced by the server.
insert into storage.buckets (id, name)
values ('materials', 'materials')
on conflict (id) do nothing;
