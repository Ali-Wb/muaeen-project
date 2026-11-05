import type { Pool } from 'pg';
import type {
  AddTermRequest,
  GlossaryEntry,
  KeyConcept,
  RichText,
  SourceChunk,
  StudyEnvironment,
  StudyProgress,
  TopicDetail,
  TopicNode,
  TopicResource,
  TopicSource,
  VerseSpan,
} from '@muaeen/shared';
import { normaliseArabic } from '../guard/arabicNormalise';
import type { QuranRepository } from '../guard/quran/quranRepository';

/**
 * The study environment's data (Arch §4.2): the topic tree with completion
 * marks, the course glossary and progress for one course; the content of one
 * topic. Every query filters by the signed-in student (FR-5). Results are read
 * from the database only: nothing is generated or searched on view (FR-63, FR-65).
 */
export function createStudyService(pool: Pool, quran: QuranRepository) {
  const LOCATION = `json_build_object('documentId', c.document_id, 'recordingId', c.recording_id, 'fileName', coalesce(d.file_name, r.file_name),
                     'kind', c.location ->> 'kind', 'value', (c.location ->> 'value')::numeric, 'to', (c.location ->> 'to')::numeric)`;

  /** Verses quoted in the material's own text, located so they can be shown in the sacred-text style (FR-50). */
  async function versesIn(text: string): Promise<VerseSpan[]> {
    const matches = (await quran.findSimilar(text)).sort((a, b) => a.passageStart - b.passageStart);
    const spans: VerseSpan[] = [];
    for (const m of matches) {
      const last = spans.at(-1);
      // Consecutive ayahs of one surah quoted together become one span.
      if (last && last.surah === m.surah && m.ayah === last.ayahTo + 1 && m.passageStart <= last.end + 3) {
        last.ayahTo = m.ayah;
        last.end = Math.max(last.end, m.passageEnd);
      } else if (!last || m.passageStart >= last.end) {
        spans.push({ start: m.passageStart, end: m.passageEnd, surah: m.surah, ayahFrom: m.ayah, ayahTo: m.ayah });
      }
    }
    return spans;
  }

  async function ownsWorkspace(userId: string, workspaceId: string): Promise<boolean> {
    return (await pool.query(`select 1 from public.workspaces where id = $1 and user_id = $2`, [workspaceId, userId])).rowCount === 1;
  }

  async function progress(userId: string, workspaceId: string, today: string): Promise<StudyProgress> {
    const t = await pool.query<{ completed: number; total: number }>(
      `select count(*) filter (where t.completed_at is not null)::int as completed, count(*)::int as total
         from public.topics t
        where t.workspace_id = $1 and t.user_id = $2 and t.priority <> 'excluded' and t.content_hash is not null
          and not exists (select 1 from public.topics c where c.parent_id = t.id)`,
      [workspaceId, userId],
    );
    const s = await pool.query<{ missed: number; ahead: number }>(
      `select count(*) filter (where s.scheduled_date < $3::date and s.completed_at is null)::int as missed,
              count(*) filter (where s.scheduled_date > $3::date and s.completed_at is not null)::int as ahead
         from public.study_plans p join public.study_sessions s on s.plan_id = p.id
        where p.workspace_id = $1 and p.user_id = $2 and p.is_current`,
      [workspaceId, userId, today],
    );
    const row = s.rows[0];
    const hasPlan = (await pool.query(`select 1 from public.study_plans where workspace_id = $1 and user_id = $2 and is_current`, [workspaceId, userId])).rowCount === 1;
    const schedule: StudyProgress['schedule'] = !hasPlan ? 'none' : (row?.missed ?? 0) > 0 ? 'behind' : (row?.ahead ?? 0) > 0 ? 'ahead' : 'on';
    return { completedTopics: t.rows[0]!.completed, totalTopics: t.rows[0]!.total, schedule, missedSessions: row?.missed ?? 0 };
  }

  return {
    ownsWorkspace,

    /** GET /workspaces/:id/study — null when the workspace is not the student's. */
    async environment(userId: string, workspaceId: string, today: string): Promise<StudyEnvironment | null> {
      if (!(await ownsWorkspace(userId, workspaceId))) return null;
      const topics = await pool.query<TopicNode>(
        `select t.id, t.parent_id as "parentId", t.title, t.priority, t.completed_at is not null as completed,
                t.estimated_minutes as "estimatedMinutes", t.content_hash is not null as "hasContent"
           from public.topics t where t.workspace_id = $1 and t.user_id = $2 order by t.position, t.created_at`,
        [workspaceId, userId],
      );
      const glossary = await pool.query<GlossaryEntry>(
        `select g.id, g.topic_id as "topicId", g.term, g.simplified_arabic as "simplifiedAr", g.english, g.is_manual as "isManual",
                case when g.source_location is null or g.source_location = 'null'::jsonb then null
                     else g.source_location || jsonb_build_object('fileName', coalesce(d.file_name, r.file_name)) end as location
           from public.glossary_terms g
           left join public.documents d on d.id = (g.source_location ->> 'documentId')::uuid and d.user_id = g.user_id
           left join public.recordings r on r.id = (g.source_location ->> 'recordingId')::uuid and r.user_id = g.user_id
          where g.workspace_id = $1 and g.user_id = $2 order by g.term`,
        [workspaceId, userId],
      );
      return { topics: topics.rows, glossary: glossary.rows, progress: await progress(userId, workspaceId, today) };
    },

    /** GET /topics/:id — null when the topic is not the student's. */
    async topic(userId: string, topicId: string): Promise<TopicDetail | null> {
      const t = await pool.query<{
        id: string;
        workspaceId: string;
        parentId: string | null;
        title: string;
        priority: TopicDetail['priority'];
        completed: boolean;
        estimatedMinutes: number | null;
        summaryAr: RichText | null;
        summaryEn: RichText | null;
        keyConcepts: KeyConcept[] | null;
      }>(
        `select id, workspace_id as "workspaceId", parent_id as "parentId", title, priority, completed_at is not null as completed,
                estimated_minutes as "estimatedMinutes", summary_simplified_ar as "summaryAr", summary_en as "summaryEn", key_concepts as "keyConcepts"
           from public.topics where id = $1 and user_id = $2`,
        [topicId, userId],
      );
      const row = t.rows[0];
      if (!row) return null;
      const chunks = await pool.query<{ id: string; content: string; location: SourceChunk['location']; source: string }>(
        `select c.id, c.content, ${LOCATION} as location, coalesce(c.document_id, c.recording_id)::text as source
           from public.chunks c
           left join public.documents d on d.id = c.document_id
           left join public.recordings r on r.id = c.recording_id
          where c.topic_id = $1 and c.user_id = $2
          order by coalesce(d.uploaded_at, r.created_at), c.document_id, c.recording_id, c.position`,
        [topicId, userId],
      );
      const sources: TopicSource[] = [];
      for (const c of chunks.rows) {
        let group = sources.at(-1);
        if (!group || (group.documentId ?? group.recordingId) !== c.source) {
          group = { documentId: c.location.documentId, recordingId: c.location.recordingId, fileName: c.location.fileName ?? '', chunks: [] };
          sources.push(group);
        }
        const location = { ...c.location, value: Number(c.location.value) };
        if (location.to === null || location.to === undefined) delete location.to;
        else location.to = Number(location.to);
        group.chunks.push({ id: c.id, location, content: c.content, verses: await versesIn(c.content) });
      }
      const resources = await pool.query<TopicResource>(
        `select id, kind, title, url, language, relevance, provider from public.resources where topic_id = $1 and user_id = $2 order by relevance desc, created_at`,
        [topicId, userId],
      );
      const practice = await pool.query<TopicDetail['practice']>(
        `select (select count(*)::int from public.quizzes z where z.topic_id = $1 and z.user_id = $2 and z.source = 'generated') as quizzes,
                (select count(*)::int from public.questions q join public.quizzes z on z.id = q.quiz_id
                  where z.topic_id = $1 and z.user_id = $2 and z.source = 'generated' and q.kind <> 'flashcard') as questions,
                (select count(*)::int from public.questions q join public.quizzes z on z.id = q.quiz_id where z.topic_id = $1 and z.user_id = $2 and q.kind = 'flashcard') as flashcards,
                (select count(*)::int from public.writing_questions w where w.topic_id = $1 and w.user_id = $2) as "writingQuestions"`,
        [topicId, userId],
      );
      return {
        ...row,
        keyConcepts: row.keyConcepts ?? [],
        sources,
        resources: resources.rows.map((r) => ({ ...r, relevance: Number(r.relevance) })),
        practice: practice.rows[0]!,
      };
    },

    /** FR-74: mark a topic studied, or undo it. False when the topic is not the student's. */
    async setCompleted(userId: string, topicId: string, completed: boolean): Promise<boolean> {
      const r = await pool.query(
        `update public.topics set completed_at = case when $3 then coalesce(completed_at, now()) else null end, updated_at = now() where id = $1 and user_id = $2`,
        [topicId, userId, completed],
      );
      return r.rowCount === 1;
    },

    /** FR-37, G8: a term the student adds, with optional notes in simplified Arabic and English. */
    async addTerm(userId: string, workspaceId: string, input: AddTermRequest): Promise<GlossaryEntry | 'not_found' | 'duplicate'> {
      if (!(await ownsWorkspace(userId, workspaceId))) return 'not_found';
      if (input.topicId) {
        const t = await pool.query(`select 1 from public.topics where id = $1 and workspace_id = $2 and user_id = $3`, [input.topicId, workspaceId, userId]);
        if (t.rowCount !== 1) return 'not_found';
      }
      const term = input.term.trim();
      const existing = await pool.query<{ term: string }>(`select term from public.glossary_terms where workspace_id = $1 and user_id = $2`, [workspaceId, userId]);
      const key = normaliseArabic(term) || term.toLowerCase();
      if (existing.rows.some((r) => (normaliseArabic(r.term) || r.term.toLowerCase()) === key)) return 'duplicate';
      const note = (lang: 'ar' | 'en', text?: string) => (text?.trim() ? JSON.stringify([{ type: 'text', lang, text: text.trim() }]) : null);
      const r = await pool.query<GlossaryEntry>(
        `insert into public.glossary_terms (user_id, workspace_id, topic_id, term, simplified_arabic, english, is_manual)
         values ($1, $2, $3, $4, $5, $6, true)
         returning id, topic_id as "topicId", term, simplified_arabic as "simplifiedAr", english, is_manual as "isManual", null::jsonb as location`,
        [userId, workspaceId, input.topicId ?? null, term, note('ar', input.notesAr), note('en', input.notesEn)],
      );
      return r.rows[0]!;
    },
  };
}

export type StudyService = ReturnType<typeof createStudyService>;
