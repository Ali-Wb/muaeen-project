-- Generated content (Arch §6; UML Figure 5). Every AI-generated text column is
-- RichText JSON (G4): verse references and source quotes are blocks inside it,
-- never sacred text written by the AI (FR-45..FR-47, NFR-10).

-- FR-27, FR-28: explanation of a selected passage, cached by passage hash (FR-63).
create table public.explanations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  topic_id uuid references public.topics (id) on delete set null,
  document_id uuid references public.documents (id) on delete cascade,
  recording_id uuid references public.recordings (id) on delete cascade,
  chunk_id uuid references public.chunks (id) on delete set null,
  location jsonb, -- where the passage was selected
  passage text not null, -- the original text, always shown beside the explanation (FR-31)
  passage_hash text not null,
  rich_text jsonb not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, passage_hash),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);

-- FR-32..FR-37. simplified_arabic / english are RichText; for a manual term (G8)
-- they hold the student's own optional notes.
create table public.glossary_terms (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  topic_id uuid references public.topics (id) on delete cascade,
  term text not null check (length(btrim(term)) > 0),
  simplified_arabic jsonb,
  english jsonb,
  source_location jsonb, -- FR-34: {document_id | recording_id, location}
  is_manual boolean not null default false, -- FR-37
  created_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index glossary_terms_workspace_idx on public.glossary_terms (workspace_id, topic_id);

-- FR-64, FR-65: ranked, language-labelled recommendations, stored once per topic.
create table public.resources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  topic_id uuid not null references public.topics (id) on delete cascade,
  kind text not null check (kind in ('video', 'article')),
  title text not null,
  url text not null,
  language text not null check (language in ('ar', 'en')),
  relevance real not null default 0,
  provider text not null check (provider in ('youtube', 'tavily')),
  created_at timestamptz not null default now(),
  unique (topic_id, url),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);

-- FR-72: quizzes per topic.
create table public.quizzes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  topic_id uuid not null references public.topics (id) on delete cascade,
  depth text not null check (depth in ('quick_review', 'standard', 'deep')),
  question_count integer not null default 0 check (question_count >= 0),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);

-- prompt, options, answer and explanations are RichText (G4). For mcq, answer
-- holds the correct option index (auto-scored, G7); for short_answer the model
-- answer (self-marked, G7); for flashcard the back of the card.
create table public.questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  position integer not null default 0,
  kind text not null check (kind in ('mcq', 'short_answer', 'flashcard')),
  prompt jsonb not null,
  options jsonb, -- mcq only
  answer jsonb not null,
  explanation_ar jsonb not null,
  explanation_en jsonb not null,
  check (kind <> 'mcq' or jsonb_typeof(options) = 'array'),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index questions_quiz_idx on public.questions (quiz_id, position);

-- FR-38, FR-42: exam-style questions with a model answer in academic Arabic.
create table public.writing_questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  topic_id uuid not null references public.topics (id) on delete cascade,
  prompt jsonb not null,
  model_answer jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
