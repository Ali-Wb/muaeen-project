-- Row Level Security (NFR-15, G13). Every table of student data restricts each
-- row to its owner. This is the second line of defence: the server also filters
-- every query by the authenticated user id (FR-5).

alter table public.users enable row level security;
create policy users_own_row on public.users
  for all to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

do $$
declare
  t text;
begin
  foreach t in array array[
    'workspaces', 'study_configs', 'topics', 'documents', 'recordings', 'transcript_segments', 'chunks',
    'explanations', 'glossary_terms', 'resources', 'quizzes', 'questions', 'writing_questions',
    'quiz_attempts', 'writing_attempts', 'study_plans', 'study_sessions', 'session_topics',
    'chat_messages', 'agent_jobs'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      t || '_owner', t
    );
    execute format('create index if not exists %I on public.%I (user_id)', t || '_user_id_idx', t);
  end loop;
end
$$;

-- The verified Quran text is read-only for everyone: readable, never writable
-- through the API roles (the import uses the database owner).
alter table public.quran_verses enable row level security;
create policy quran_verses_read on public.quran_verses
  for select to anon, authenticated
  using (true);
revoke insert, update, delete, truncate on public.quran_verses from anon, authenticated;
