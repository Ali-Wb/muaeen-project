-- Retrieval (FR-30, FR-49, FR-66, FR-71; UML: RetrievalService.findRelevant).
-- HNSW works well from the first row (IVFFlat needs data before it is built)
-- and uses cosine distance, matching normalised OpenAI embeddings.
create index chunks_embedding_hnsw_idx on public.chunks
  using hnsw (embedding extensions.vector_cosine_ops);

-- Returns the chunks of one workspace most similar to a query embedding,
-- optionally limited to one topic. Both workspace and owner are required, so a
-- caller can never search another student's material (FR-5). Runs with the
-- caller's rights, so Row Level Security also applies.
create function public.match_chunks(
  p_workspace_id uuid,
  p_user_id uuid,
  p_query_embedding extensions.vector(1536),
  p_match_count integer,
  p_topic_id uuid default null
)
returns table (
  id uuid,
  document_id uuid,
  recording_id uuid,
  topic_id uuid,
  content text,
  location jsonb,
  similarity double precision
)
language sql
stable
set search_path = public, extensions
as $$
  select
    c.id,
    c.document_id,
    c.recording_id,
    c.topic_id,
    c.content,
    c.location,
    1 - (c.embedding <=> p_query_embedding) as similarity
  from public.chunks c
  where c.workspace_id = p_workspace_id
    and c.user_id = p_user_id
    and c.embedding is not null
    and (p_topic_id is null or c.topic_id = p_topic_id)
  order by c.embedding <=> p_query_embedding
  limit greatest(p_match_count, 0);
$$;
