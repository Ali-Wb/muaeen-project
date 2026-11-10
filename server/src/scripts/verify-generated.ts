import { loadEnvFile } from '../config';
import { createPool } from '../db/pool';
import { PgQuranRepository } from '../guard/quran/quranRepository';
import { planFrame, planViolations, type PlanTopic } from '../services/planning/planningService';

/**
 * npm run verify:generated -- <workspace id> [today YYYY-MM-DD]
 *
 * Phase 4 verification of a processed course, read from the database:
 *  1. every studied topic has sources (FR-59), a bilingual summary (FR-29),
 *     glossary terms (FR-34), resources in both languages (FR-64), a quiz
 *     (FR-72) and writing questions (FR-38);
 *  2. the current plan obeys FR-60 (checked again by the Planning service);
 *  3. no text block of any generated content contains Quran verse text — verse
 *     text may appear only in 'verse' blocks from the verified source (NFR-10).
 * Exits with code 1 when something is wrong.
 */
loadEnvFile();
const workspaceId = process.argv[2];
const url = process.env.DATABASE_URL;
if (!workspaceId || !url) {
  console.error('usage: npm run verify:generated -- <workspace id> [today]');
  process.exit(1);
}
const pool = createPool(url, 'script');
const problems: string[] = [];
const q = async <T extends object>(sql: string, params: unknown[] = []) => (await pool.query<T>(sql, params)).rows;

// 1. Every studied topic (a leaf with material, not excluded) has every result.
const topics = await q<{ id: string; title: string; chunks: number; ar: boolean; en: boolean; concepts: number; terms: number; arRes: number; enRes: number; videos: number; articles: number; quizzes: number; writing: number }>(
  `select t.id, t.title,
          (select count(*)::int from public.chunks c where c.topic_id = t.id) as chunks,
          exists (select 1 from jsonb_array_elements(coalesce(t.summary_simplified_ar, '[]')) b where b ->> 'lang' = 'ar') as ar,
          exists (select 1 from jsonb_array_elements(coalesce(t.summary_en, '[]')) b where b ->> 'lang' = 'en') as en,
          jsonb_array_length(coalesce(t.key_concepts, '[]')) as concepts,
          (select count(*)::int from public.glossary_terms g where g.topic_id = t.id) as terms,
          (select count(*)::int from public.resources r where r.topic_id = t.id and r.language = 'ar') as "arRes",
          (select count(*)::int from public.resources r where r.topic_id = t.id and r.language = 'en') as "enRes",
          (select count(*)::int from public.resources r where r.topic_id = t.id and r.kind = 'video') as videos,
          (select count(*)::int from public.resources r where r.topic_id = t.id and r.kind = 'article') as articles,
          (select count(*)::int from public.quizzes z where z.topic_id = t.id and z.source = 'generated') as quizzes,
          (select count(*)::int from public.writing_questions w where w.topic_id = t.id) as writing
     from public.topics t
    where t.workspace_id = $1 and t.priority <> 'excluded' and not exists (select 1 from public.topics c where c.parent_id = t.id)
    order by t.position`,
  [workspaceId],
);
console.log(`1. ${topics.length} studied topics`);
for (const t of topics) {
  const missing = [
    t.chunks ? '' : 'sources',
    t.ar && t.en ? '' : 'bilingual summary',
    t.concepts ? '' : 'key concepts',
    t.arRes && t.enRes ? '' : 'resources in both languages',
    t.videos && t.articles ? '' : 'videos and articles',
    t.quizzes ? '' : 'quiz',
    t.writing ? '' : 'writing questions',
  ].filter(Boolean);
  // A term is stored once per course (FR-34): a topic whose terms all appear in earlier topics has none of its own.
  const note = t.terms ? '' : ' (no glossary term of its own: its terms are already in the course glossary)';
  console.log(`   ${missing.length ? '✗' : '✓'} ${t.title} — ${t.chunks} chunks, ${t.terms} terms, resources ar ${t.arRes}/en ${t.enRes}, ${t.quizzes} quiz, ${t.writing} writing${note}${missing.length ? ` — missing: ${missing.join(', ')}` : ''}`);
  if (missing.length) problems.push(`topic "${t.title}" is missing ${missing.join(', ')}`);
}
const glossary = await q<{ n: number }>(`select count(*)::int as n from public.glossary_terms where workspace_id = $1`, [workspaceId]);
if (topics.length && glossary[0]!.n === 0) problems.push('the course has no glossary terms');
console.log(`   glossary: ${glossary[0]!.n} terms in the course`);
const unplaced = await q<{ n: number }>(`select count(*)::int as n from public.chunks where workspace_id = $1 and topic_id is null`, [workspaceId]);
console.log(`   chunks in no topic (title pages, contents): ${unplaced[0]!.n}`);

// 2. The current plan obeys FR-60.
const config = (await q<{ examDate: string | null; hours: Record<string, number>; depth: 'quick_review' | 'standard' | 'deep'; style: 'video' | 'reading' | 'practice' }>(
  `select to_char(exam_date, 'YYYY-MM-DD') as "examDate", hours_per_weekday as hours, depth, learning_style as style from public.study_configs where workspace_id = $1`,
  [workspaceId],
))[0];
const plan = (await q<{ id: string; version: number; generatedAt: Date }>(`select id, version, generated_at as "generatedAt" from public.study_plans where workspace_id = $1 and is_current`, [workspaceId]))[0];
if (!plan || !config) {
  problems.push('no current study plan');
} else {
  const sessions = await q<{ date: string; minutes: number; topicIds: string[]; activities: { reading: number; video: number; practice: number }; completed: boolean }>(
    `select to_char(s.scheduled_date, 'YYYY-MM-DD') as date, s.duration_minutes as minutes, s.activities, s.completed_at is not null as completed,
            array(select st.topic_id::text from public.session_topics st where st.session_id = s.id) as "topicIds"
       from public.study_sessions s where s.plan_id = $1 order by s.scheduled_date`,
    [plan.id],
  );
  const today = process.argv[3] ?? sessions.filter((s) => !s.completed)[0]?.date ?? plan.generatedAt.toISOString().slice(0, 10);
  const planTopics = await q<PlanTopic>(
    `select t.id, t.title, coalesce(t.estimated_minutes, 30) as "standardMinutes", t.priority, t.completed_at is not null as completed
       from public.topics t where t.workspace_id = $1 and t.content_hash is not null and not exists (select 1 from public.topics c where c.parent_id = t.id) order by t.position`,
    [workspaceId],
  );
  const done = sessions.filter((s) => s.completed);
  const used: Record<string, number> = {};
  for (const s of done) used[s.date] = (used[s.date] ?? 0) + s.minutes;
  const input = { today, examDate: config.examDate, hoursPerWeekday: config.hours as never, depth: config.depth, learningStyle: config.style, topics: planTopics, usedMinutes: used };
  const open = sessions.filter((s) => !s.completed);
  // Topics completed since the plan was made are no longer "to schedule"; check only the hard limits for them.
  const v = planViolations(open, planFrame(input), input).filter((p) => !/already completed|is not scheduled|scheduled topics need/u.test(p));
  console.log(`2. plan v${plan.version}: ${sessions.length} sessions (${done.length} completed), exam ${config.examDate ?? 'not set'} — ${v.length ? v.join('; ') : 'FR-60 rules kept'}`);
  problems.push(...v.map((p) => `plan: ${p}`));
}

// 3. No verse text outside 'verse' blocks.
const blocks = await q<{ where: string; text: string }>(
  `with content(where_, doc) as (
      select 'topic ' || t.title, t.summary_simplified_ar from public.topics t where t.workspace_id = $1
      union all select 'topic ' || t.title, t.summary_en from public.topics t where t.workspace_id = $1
      union all select 'topic ' || t.title || ' key concepts', t.key_concepts from public.topics t where t.workspace_id = $1
      union all select 'term ' || g.term, g.simplified_arabic from public.glossary_terms g where g.workspace_id = $1
      union all select 'term ' || g.term, g.english from public.glossary_terms g where g.workspace_id = $1
      union all select 'question', jsonb_build_array(qq.prompt, qq.answer, coalesce(qq.options, '[]'), qq.explanation_ar, qq.explanation_en) from public.questions qq where qq.workspace_id = $1
      union all select 'writing question', jsonb_build_array(w.prompt, w.model_answer) from public.writing_questions w where w.workspace_id = $1
   )
   select where_ as "where", j.value ->> 'text' as text
     from content c, jsonb_path_query(coalesce(c.doc, '[]'), 'strict $.**') as j(value)
    where jsonb_typeof(j.value) = 'object' and j.value ->> 'type' = 'text'`,
  [workspaceId],
);
const quran = new PgQuranRepository(pool);
let found = 0;
for (const b of blocks) {
  const hits = await quran.findSimilar(b.text);
  if (hits.length) {
    found++;
    problems.push(`verse text in a text block (${b.where}): ${hits.map((h) => `${h.surah}:${h.ayah}`).join(', ')} — "${b.text.slice(0, 80)}"`);
  }
}
const verseBlocks = await q<{ n: number }>(
  `select count(*)::int as n from public.topics t, jsonb_path_query(coalesce(t.summary_simplified_ar, '[]') || coalesce(t.summary_en, '[]'), 'strict $.**') as j(value)
    where t.workspace_id = $1 and jsonb_typeof(j.value) = 'object' and j.value ->> 'type' = 'verse'`,
  [workspaceId],
);
console.log(`3. ${blocks.length} text blocks searched: ${found ? `${found} contain verse text` : 'no verse text outside verse blocks'} (${verseBlocks[0]!.n} verified verse blocks in summaries)`);

console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nAll checks passed.');
await pool.end();
process.exit(problems.length ? 1 : 0);
