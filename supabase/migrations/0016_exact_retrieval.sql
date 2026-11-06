-- Audit B-4 (FR-49, FR-66, FR-68): retrieval must find a student's own chunks
-- whatever other students store. An HNSW index is approximate and is filtered
-- AFTER the scan: with many students' chunks near a query, a student's search
-- could come back short or empty (and the tutor wrongly say "not covered").
-- A search is always limited to one workspace of one student (a few thousand
-- chunks at most), so an exact scan through this index is fast and complete.
drop index if exists public.chunks_embedding_hnsw_idx;
create index if not exists chunks_owner_search_idx on public.chunks (workspace_id, user_id, topic_id);
