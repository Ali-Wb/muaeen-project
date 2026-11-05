/** Tables of student data. Each has a user_id column and an owner-only RLS policy (NFR-15, G13). */
export const STUDENT_TABLES = [
  'workspaces',
  'study_configs',
  'topics',
  'documents',
  'recordings',
  'transcript_segments',
  'chunks',
  'explanations',
  'glossary_terms',
  'resources',
  'quizzes',
  'questions',
  'writing_questions',
  'quiz_attempts',
  'writing_attempts',
  'study_plans',
  'study_sessions',
  'session_topics',
  'chat_messages',
  'agent_jobs',
  'jobs',
  'topic_generation',
] as const;

/** Every table in the public schema created by supabase/migrations (Arch §6 "Main data groups"). */
export const EXPECTED_TABLES = ['users', ...STUDENT_TABLES, 'quran_verses'] as const;

/** The private Storage bucket for uploads and audio (NFR-16). */
export const STORAGE_BUCKET = 'materials';
