-- Student activity (Arch §6; UML Figures 4 and 5).

-- FR-73: scored quiz attempts and their history.
create table public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  score real not null check (score between 0 and 1),
  answers jsonb not null,
  submitted_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index quiz_attempts_quiz_idx on public.quiz_attempts (quiz_id, submitted_at);

-- FR-39..FR-44: the student's Arabic answer and the two separate feedback parts.
create table public.writing_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  writing_question_id uuid not null references public.writing_questions (id) on delete cascade,
  previous_attempt_id uuid references public.writing_attempts (id) on delete set null, -- FR-44
  answer text not null,
  language_feedback jsonb not null, -- FR-40
  content_feedback jsonb not null,  -- FR-40
  improvement jsonb, -- FR-44: what improved compared with previous_attempt_id
  submitted_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index writing_attempts_question_idx on public.writing_attempts (writing_question_id, submitted_at);

-- FR-56, FR-60, FR-76: plans are versioned; one is current per workspace.
create table public.study_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  version integer not null check (version >= 1),
  generated_at timestamptz not null default now(),
  total_minutes integer not null default 0 check (total_minutes >= 0),
  is_current boolean not null default false,
  unique (workspace_id, version),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create unique index study_plans_one_current_idx on public.study_plans (workspace_id) where is_current;

-- G3: activities holds minutes per reading / video / practice (FR-54).
create table public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  plan_id uuid not null references public.study_plans (id) on delete cascade,
  scheduled_date date not null,
  duration_minutes integer not null check (duration_minutes > 0),
  activities jsonb not null default '{"reading":0,"video":0,"practice":0}'
    check (jsonb_typeof(activities) = 'object'),
  completed_at timestamptz, -- FR-74
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index study_sessions_plan_idx on public.study_sessions (plan_id, scheduled_date);

-- G3: which topics a session covers (UML: StudySession covers 1..* Topic).
create table public.session_topics (
  session_id uuid not null references public.study_sessions (id) on delete cascade,
  topic_id uuid not null references public.topics (id) on delete cascade,
  user_id uuid not null,
  workspace_id uuid not null,
  primary key (session_id, topic_id),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);

-- FR-66..FR-71: tutor conversation per workspace; content is RichText (G4).
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  workspace_id uuid not null,
  role text not null check (role in ('student', 'tutor')),
  content jsonb not null,
  citations jsonb not null default '[]' check (jsonb_typeof(citations) = 'array'), -- FR-66
  scope_topic_id uuid references public.topics (id) on delete set null, -- FR-71
  created_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
create index chat_messages_workspace_idx on public.chat_messages (workspace_id, created_at);
