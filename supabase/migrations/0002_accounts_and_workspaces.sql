-- Account & course (Arch §6; UML Figure 4: User, Workspace, StudyConfig).

-- One row per student. The id is the Supabase Auth user id; passwords live only
-- in Supabase Auth (NFR-14). Deleting the auth user deletes this row and, through
-- the cascades below, everything the student owns (FR-6).
create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text,
  interface_lang text not null default 'en' check (interface_lang in ('en', 'ar')), -- FR-7
  created_at timestamptz not null default now()
);

-- Create the users row when a student registers (email/password or Google, FR-1, FR-2).
create function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.users (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- One workspace per course (FR-8..FR-10). A student may hold several (FR-9).
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  course_title text not null check (length(btrim(course_title)) > 0),
  faculty text,
  course_code text,
  status text not null default 'draft' check (status in ('draft', 'processing', 'ready', 'failed')),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Lets child tables reference (workspace_id, user_id), so a row can never
  -- belong to one student's workspace while carrying another student's id.
  unique (id, user_id)
);
create index workspaces_user_id_idx on public.workspaces (user_id);

-- Study settings, exactly one per workspace (FR-51..FR-56).
create table public.study_configs (
  workspace_id uuid primary key,
  user_id uuid not null,
  exam_date date, -- FR-51; "not in the past" is checked by the server against the student's today
  -- FR-52: minutes are derived from hours; keys mon..sun, values are hours (0..24).
  hours_per_weekday jsonb not null default '{"mon":0,"tue":0,"wed":0,"thu":0,"fri":0,"sat":0,"sun":0}'
    check (jsonb_typeof(hours_per_weekday) = 'object'),
  depth text not null default 'standard' check (depth in ('quick_review', 'standard', 'deep')), -- FR-53
  learning_style text not null default 'reading' check (learning_style in ('video', 'reading', 'practice')), -- FR-54
  priority_topic_ids uuid[] not null default '{}', -- FR-55
  excluded_topic_ids uuid[] not null default '{}', -- FR-55
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.workspaces (id, user_id) on delete cascade
);
