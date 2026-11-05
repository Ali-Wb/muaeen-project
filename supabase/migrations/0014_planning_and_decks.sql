-- Phase 4: plan regeneration, the fit check and glossary flashcards.

-- FR-56, FR-76: regenerating only the study plan is its own background job.
alter table public.jobs drop constraint jobs_kind_check;
alter table public.jobs add constraint jobs_kind_check
  check (kind in ('ingest_document', 'transcribe_recording', 'process_workspace', 'plan_workspace', 'demo'));

-- FR-77: what the plan needed against the time available, and the topics that
-- did not fit (scheduled by priority; the student is warned).
alter table public.study_plans
  add column required_minutes integer not null default 0 check (required_minutes >= 0),
  add column available_minutes integer not null default 0 check (available_minutes >= 0),
  add column unscheduled_topic_ids uuid[] not null default '{}';

-- FR-36: flashcards made from a topic's glossary terms are kept as a quiz of
-- their own ('glossary'); quizzes from the Quiz Generator are 'generated'.
alter table public.quizzes
  add column source text not null default 'generated' check (source in ('generated', 'glossary'));
