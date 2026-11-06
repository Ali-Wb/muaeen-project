import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { ContentIntegrityGuard } from '../src/guard/contentIntegrityGuard';
import { MemoryQuranRepository } from './helpers/memoryQuranRepository';
import { loadSourceVerses } from '../src/guard/quran/tanzil';
import { createJobStore } from '../src/jobs/jobStore';
import { runJob } from '../src/jobs/runner';
import { RUN_AGENTS } from '../src/services/orchestrator/orchestrator';
import { QuotaExceededError } from '../src/adapters/errors';
import type { LLMAdapter } from '../src/adapters/openrouter';
import type { SearchAdapter } from '../src/adapters/search';
import { JOBS } from '../src/jobs/definitions';
import { createAgents, createOrchestrator, createPlanHandler, createProcessingHandler, runAgentRetry } from '../src/services/orchestrator/processing';
import { createProcessingService } from '../src/services/orchestrator/processingService';

/**
 * A processing run end to end on a throw-away local database with the stub
 * agents (FR-57..FR-63, G5, NFR-6): the full flow, an agent that always fails
 * and its retry, an incremental re-run that keeps topic ids, and the
 * sequential setting. The queue is replaced by direct calls to the worker code.
 */
const TODAY = new Date().toISOString().slice(0, 10);
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
// A different technical word at the start of each chunk, so each chunk gives its own glossary term.
const WORDS = ['الطهارة', 'الوضوء', 'التيمم', 'الغسل', 'النجاسة', 'الحيض', 'الأذان', 'الإقامة', 'القبلة', 'الخشوع', 'السجود', 'الركوع', 'التشهد', 'القنوت'];
let wordIndex = 0;
const MODELS = {
  structureExtractor: 'stub',
  summariser: 'stub',
  terminology: 'stub',
  studyPlanner: 'stub',
  resourceFinder: 'stub',
  quizGenerator: 'stub',
  writingCoach: 'stub',
  simplifier: 'stub',
  tutor: 'stub',
  rulingClassifier: 'stub',
  ocr: 'stub',
  embedding: 'stub',
};

describe.skipIf(!hasLocalTestDatabase)('AgentOrchestrator (local PostgreSQL, stub agents)', { timeout: 60_000 }, () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  const guard = new ContentIntegrityGuard(new MemoryQuranRepository(loadSourceVerses()));
  const jobs = () => createJobStore(pool);
  const retries: string[] = [];
  const runs: string[] = [];

  function service() {
    return createProcessingService(pool, jobs(), {
      async enqueueRun(input, withJob) {
        const id = await jobs().create({ ...input, subjectId: null, steps: JOBS[input.kind].steps });
        await withJob(id);
        runs.push(id);
        return id;
      },
      async enqueueAgentRetry(id) {
        retries.push(id);
      },
    });
  }

  // Stand-in search services: two results per search, labelled with the language searched.
  const fakeSearch = (kind: 'video' | 'article'): SearchAdapter => ({
    async search(query, language) {
      return [1, 2].map((n) => ({
        kind,
        title: `${language === 'ar' ? 'شرح' : 'Lesson'} ${n}`,
        url: `https://example.org/${kind}/${language}/${encodeURIComponent(query)}/${n}`,
        snippet: '',
        language,
        provider: kind === 'video' ? ('youtube' as const) : ('tavily' as const),
      }));
    },
  });
  const search = { youtube: fakeSearch('video'), web: fakeSearch('article') };
  const noModel = {} as LLMAdapter; // stub agents never call the real model

  function orchestrator(failing: string[] = [], sequential = false, extra: { youtube?: SearchAdapter; structureBatchChunks?: number } = {}) {
    return createOrchestrator(pool, createAgents(guard, MODELS, noModel, { ...search, youtube: extra.youtube ?? search.youtube }, { failing }), {
      sequential,
      topicConcurrency: 3,
      materialWaitMs: 5_000,
      structureBatchChunks: extra.structureBatchChunks,
    });
  }

  async function newWorkspace(chunks: number): Promise<string> {
    const w = await pool.query<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'Fiqh 101') returning id`, [A.id]);
    const ws = w.rows[0]!.id;
    // FR-51: the plan runs up to the exam; the test course's exam is four weeks away.
    await pool.query(`insert into public.study_configs (workspace_id, user_id, hours_per_weekday, exam_date) values ($1, $2, $3, current_date + 27)`, [
      ws,
      A.id,
      JSON.stringify({ mon: 2, tue: 2, wed: 2, thu: 2, fri: 1, sat: 1, sun: 2 }),
    ]);
    await addDocument(ws, 'lecture-1.pdf', chunks);
    return ws;
  }

  async function addDocument(ws: string, name: string, chunks: number): Promise<void> {
    const d = await pool.query<{ id: string }>(
      `insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path, extraction_status) values ($1, $2, $3, 'pdf', $4, 'completed') returning id`,
      [A.id, ws, name, `${A.id}/${ws}/${name}-${Math.random()}`],
    );
    for (let i = 0; i < chunks; i++) {
      await pool.query(`insert into public.chunks (user_id, workspace_id, document_id, position, content, location) values ($1, $2, $3, $4, $5, $6)`, [
        A.id,
        ws,
        d.rows[0]!.id,
        i,
        `${WORDS[wordIndex++ % WORDS.length]} ${name} part ${i + 1}: شرط لصحة الصلاة، وهي رفع الحدث وزوال الخبث.`,
        JSON.stringify({ kind: 'page', value: i + 1 }),
      ]);
    }
  }

  async function run(ws: string, failing: string[] = [], sequential = false, extra: Parameters<typeof orchestrator>[2] = {}): Promise<string> {
    const r = await service().requestProcessing(A.id, ws, TODAY);
    if (r.status !== 'queued') throw new Error(r.status);
    await runJob(jobs(), 'process_workspace', createProcessingHandler(pool, orchestrator(failing, sequential, extra)), r.jobId, 0);
    return r.jobId;
  }

  async function plan(ws: string): Promise<string> {
    const r = await service().requestPlan(A.id, ws, TODAY);
    if (r.status !== 'queued') throw new Error(r.status);
    await runJob(jobs(), 'plan_workspace', createPlanHandler(orchestrator()), r.jobId, 0);
    return r.jobId;
  }

  const agentStatus = async (runId: string) =>
    Object.fromEntries((await pool.query<{ agent: string; status: string }>(`select agent, status from public.agent_jobs where run_id = $1`, [runId])).rows.map((r) => [r.agent, r.status]));
  const workspaceStatus = async (ws: string) => (await pool.query<{ status: string }>(`select status from public.workspaces where id = $1`, [ws])).rows[0]!.status;
  // Quizzes from the Quiz Generator; glossary flashcard decks are counted separately as 'decks'.
  const count = async (table: string, ws: string) =>
    (
      await pool.query<{ n: number }>(
        table === 'quizzes' || table === 'decks'
          ? `select count(*)::int as n from public.quizzes where workspace_id = $1 and source = '${table === 'quizzes' ? 'generated' : 'glossary'}'`
          : `select count(*)::int as n from public.${table} where workspace_id = $1`,
        [ws],
      )
    ).rows[0]!.n;

  beforeAll(async () => {
    db = await createTestDatabase('orchestrator');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url, max: 8 });
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('runs the full flow: structure first, then all six agents, results stored, workspace ready', async () => {
    const ws = await newWorkspace(4);
    const runId = await run(ws);
    expect(await agentStatus(runId)).toEqual(Object.fromEntries(RUN_AGENTS.map((a) => [a, 'completed'])));
    const job = await jobs().getForUser(A.id, runId);
    expect(job?.status).toBe('completed');
    expect(job?.agents?.map((a) => a.agent)).toEqual([...RUN_AGENTS]); // FR-58: in pipeline order
    expect(await workspaceStatus(ws)).toBe('ready');
    // NFR-33: the prompt version and model are stored with each agent's job.
    const detail = await pool.query<{ detail: { promptVersion: string; model: string } }>(`select detail from public.agent_jobs where run_id = $1 and agent = 'summariser'`, [runId]);
    expect(detail.rows[0]!.detail).toMatchObject({ promptVersion: 'summariser/v2', model: 'stub' });
    // 1 chapter + 2 topics (two chunks each); every chunk attached to a topic (FR-59).
    expect(await count('topics', ws)).toBe(3);
    expect((await pool.query(`select 1 from public.chunks where workspace_id = $1 and topic_id is null`, [ws])).rowCount).toBe(0);
    const topic = await pool.query<{ summary: Array<{ type: string; text?: string }> }>(
      `select summary_simplified_ar as summary from public.topics where workspace_id = $1 and parent_id is not null limit 1`,
      [ws],
    );
    // The stub's verse reference was resolved by the Guard to the verified text (FR-45).
    expect(topic.rows[0]!.summary.find((b) => b.type === 'verse')?.text).toContain('ٱلْحَمْدُ');
    expect(await count('glossary_terms', ws)).toBeGreaterThanOrEqual(4); // every chunk gives at least one term
    expect((await pool.query(`select term from public.glossary_terms where workspace_id = $1 group by term having count(*) > 1`, [ws])).rowCount).toBe(0); // none twice
    expect(await count('decks', ws)).toBe(2); // FR-36: one flashcard deck per topic
    expect(await count('resources', ws)).toBeGreaterThan(0);
    expect(await count('quizzes', ws)).toBe(2);
    expect(await count('writing_questions', ws)).toBe(2);
    expect(await count('study_plans', ws)).toBe(1);
    expect(await count('study_sessions', ws)).toBeGreaterThan(0);
  });

  it('keeps the other agents when one always fails, and retries only that agent (FR-61, FR-62)', async () => {
    const ws = await newWorkspace(2);
    const runId = await run(ws, ['quiz_generator']);
    const status = await agentStatus(runId);
    expect(status.quiz_generator).toBe('failed');
    expect(Object.values(status).filter((s) => s === 'completed')).toHaveLength(6);
    expect(await count('quizzes', ws)).toBe(0);
    const termsBefore = await count('glossary_terms', ws);
    expect(termsBefore).toBeGreaterThanOrEqual(2);
    expect(await workspaceStatus(ws)).toBe('ready');

    const quizJob = (await pool.query<{ id: string; attempts: number }>(`select id, attempts from public.agent_jobs where run_id = $1 and agent = 'quiz_generator'`, [runId])).rows[0]!;
    // Only the owner can retry; only a failed agent can be retried.
    expect((await service().retryAgent(B.id, quizJob.id)).status).toBe('not_found');
    const summariserJob = (await pool.query<{ id: string }>(`select id from public.agent_jobs where run_id = $1 and agent = 'summariser'`, [runId])).rows[0]!;
    expect((await service().retryAgent(A.id, summariserJob.id)).status).toBe('not_retryable');

    const summaryBefore = (await pool.query(`select summary_en, updated_at from public.topics where workspace_id = $1 order by position`, [ws])).rows;
    expect(await service().retryAgent(A.id, quizJob.id)).toEqual({ status: 'queued', jobId: runId });
    expect((await jobs().getForUser(A.id, runId))?.status).toBe('running');
    expect(retries).toContain(quizJob.id);
    // The worker picks up the retry with the agent fixed.
    await runAgentRetry(pool, jobs(), orchestrator(), quizJob.id);
    expect((await agentStatus(runId)).quiz_generator).toBe('completed');
    expect(await count('quizzes', ws)).toBe(1);
    expect((await jobs().getForUser(A.id, runId))?.status).toBe('completed');
    // Nothing else was regenerated.
    expect((await pool.query(`select summary_en, updated_at from public.topics where workspace_id = $1 order by position`, [ws])).rows).toEqual(summaryBefore);
    expect(await count('glossary_terms', ws)).toBe(termsBefore); // the retry did not touch the glossary
    const attempts = (await pool.query<{ attempts: number }>(`select attempts from public.agent_jobs where id = $1`, [quizJob.id])).rows[0]!.attempts;
    expect(attempts).toBe(quizJob.attempts + 1);
  });

  it('settles the run when a retry stops on an unexpected error, so the agent can be retried again (audit B-10)', async () => {
    const ws = await newWorkspace(1);
    const runId = await run(ws, ['quiz_generator']);
    const quizJob = (await pool.query<{ id: string }>(`select id from public.agent_jobs where run_id = $1 and agent = 'quiz_generator'`, [runId])).rows[0]!;
    expect((await service().retryAgent(A.id, quizJob.id)).status).toBe('queued');
    const broken = Object.assign(Object.create(orchestrator()), { retry: async () => Promise.reject(new Error('connection terminated')) });
    await runAgentRetry(pool, jobs(), broken, quizJob.id);
    expect((await agentStatus(runId)).quiz_generator).toBe('failed');
    expect((await jobs().getForUser(A.id, runId))?.status).toBe('completed');
    expect(await workspaceStatus(ws)).toBe('ready');
    expect((await service().retryAgent(A.id, quizJob.id)).status).toBe('queued');
  });

  it('stops after a failed Structure Extractor and the workspace is failed; retrying it runs the rest', async () => {
    const ws = await newWorkspace(2);
    const runId = await run(ws, ['structure_extractor']);
    const status = await agentStatus(runId);
    expect(status.structure_extractor).toBe('failed');
    expect(Object.entries(status).filter(([a]) => a !== 'structure_extractor').every(([, s]) => s === 'failed')).toBe(true);
    expect((await jobs().getForUser(A.id, runId))?.errorCode).toBe('structure_failed');
    expect(await workspaceStatus(ws)).toBe('failed');
    expect(await count('topics', ws)).toBe(0);
    // Agents that never started cannot be retried on their own.
    const summariser = (await pool.query<{ id: string }>(`select id from public.agent_jobs where run_id = $1 and agent = 'summariser'`, [runId])).rows[0]!;
    expect((await service().retryAgent(A.id, summariser.id)).status).toBe('not_retryable');

    const structure = (await pool.query<{ id: string }>(`select id from public.agent_jobs where run_id = $1 and agent = 'structure_extractor'`, [runId])).rows[0]!;
    expect((await service().retryAgent(A.id, structure.id)).status).toBe('queued');
    expect((await agentStatus(runId)).summariser).toBe('queued');
    await runAgentRetry(pool, jobs(), orchestrator(), structure.id);
    expect(Object.values(await agentStatus(runId)).every((s) => s === 'completed')).toBe(true);
    expect(await workspaceStatus(ws)).toBe('ready');
    expect((await jobs().getForUser(A.id, runId))?.status).toBe('completed');
  });

  it('re-runs incrementally: topics keep their ids, only new topics are generated, old quizzes and completion stay (G5)', async () => {
    const ws = await newWorkspace(2);
    await run(ws);
    const before = (await pool.query<{ id: string; title: string }>(`select id, title from public.topics where workspace_id = $1`, [ws])).rows;
    const lesson = before.find((t) => t.title.includes('—'))!;
    await pool.query(`update public.topics set completed_at = now() where id = $1`, [lesson.id]);
    const quizzesBefore = await count('quizzes', ws);

    await addDocument(ws, 'lecture-2.pdf', 2);
    const second = await run(ws);
    expect(Object.values(await agentStatus(second)).every((s) => s === 'completed')).toBe(true);
    const after = (await pool.query<{ id: string; title: string; completed: boolean }>(
      `select id, title, completed_at is not null as completed from public.topics where workspace_id = $1`,
      [ws],
    )).rows;
    for (const t of before) expect(after.find((a) => a.id === t.id)?.title).toBe(t.title);
    expect(after.find((a) => a.id === lesson.id)?.completed).toBe(true);
    expect(after).toHaveLength(before.length + 2);
    // One new lesson topic → exactly one new quiz; the earlier quiz is kept.
    expect(await count('quizzes', ws)).toBe(quizzesBefore + 1);
    expect(await count('study_plans', ws)).toBe(2);
    expect((await pool.query(`select 1 from public.study_plans where workspace_id = $1 and is_current`, [ws])).rowCount).toBe(1);

    // A third run with no new material regenerates nothing per topic.
    await run(ws);
    expect(await count('quizzes', ws)).toBe(quizzesBefore + 1);
  });

  it('reuses a run that is still queued and refuses courses with no material', async () => {
    const ws = await newWorkspace(1);
    const first = await service().requestProcessing(A.id, ws);
    const second = await service().requestProcessing(A.id, ws);
    expect(second).toEqual(first);
    expect(await workspaceStatus(ws)).toBe('processing');
    const empty = (await pool.query<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'Empty') returning id`, [A.id])).rows[0]!.id;
    expect((await service().requestProcessing(A.id, empty)).status).toBe('no_material');
    expect((await service().requestProcessing(B.id, ws)).status).toBe('not_found');
  });

  it('gives the same results with the sequential setting (NFR-6)', async () => {
    const ws = await newWorkspace(4);
    const runId = await run(ws, [], true);
    expect(Object.values(await agentStatus(runId)).every((s) => s === 'completed')).toBe(true);
    expect(await count('quizzes', ws)).toBe(2);
  });

  it('stores resources in both languages, glossary terms with their place and flashcards, no term twice (FR-34, FR-36, FR-64)', async () => {
    const ws = await newWorkspace(4);
    // The two topics' second chunks start with the same term as their first: each term is stored once in the course.
    await pool.query(`update public.chunks set content = 'الطهارة ' || content where workspace_id = $1`, [ws]);
    await run(ws);
    const res = await pool.query<{ kind: string; language: string; provider: string }>(`select kind, language, provider from public.resources where workspace_id = $1`, [ws]);
    for (const kind of ['video', 'article']) for (const language of ['ar', 'en']) expect(res.rows.some((r) => r.kind === kind && r.language === language)).toBe(true);
    const terms = await pool.query<{ term: string; location: { kind: string; documentId: string } }>(`select term, source_location as location from public.glossary_terms where workspace_id = $1`, [ws]);
    expect(terms.rows.filter((t) => t.term === 'الطهارة')).toHaveLength(1);
    expect(terms.rows.every((t) => t.location.kind === 'page' && t.location.documentId)).toBe(true);
    const cards = await pool.query<{ n: number }>(
      `select count(*)::int as n from public.questions q join public.quizzes z on z.id = q.quiz_id where z.workspace_id = $1 and z.source = 'glossary' and q.kind = 'flashcard'`,
      [ws],
    );
    expect(cards.rows[0]!.n).toBe(terms.rowCount);
  });

  it('builds the topic tree of a large course in batches; every chunk is placed (FR-59, NFR-6)', async () => {
    const ws = await newWorkspace(8);
    await addDocument(ws, 'lecture-2.pdf', 5);
    const runId = await run(ws, [], false, { structureBatchChunks: 3 });
    expect((await agentStatus(runId)).structure_extractor).toBe('completed');
    expect((await pool.query(`select 1 from public.chunks where workspace_id = $1 and topic_id is null`, [ws])).rowCount).toBe(0);
    const chapters = await pool.query<{ title: string }>(`select title from public.topics where workspace_id = $1 and parent_id is null order by position`, [ws]);
    expect(chapters.rows.map((r) => r.title)).toEqual(['lecture-1.pdf', 'lecture-2.pdf']);
    // Topics are in teaching order and a chapter's time is the sum of its topics.
    const t = await pool.query<{ ok: boolean }>(
      `select c.estimated_minutes = (select sum(k.estimated_minutes) from public.topics k where k.parent_id = c.id) as ok from public.topics c where c.workspace_id = $1 and c.parent_id is null`,
      [ws],
    );
    expect(t.rows.every((r) => r.ok)).toBe(true);
  });

  it('a used-up YouTube quota fails only the Resource Finder, with a clear code (CON-6, NFR-27)', async () => {
    const ws = await newWorkspace(2);
    const quota: SearchAdapter = { search: async () => Promise.reject(new QuotaExceededError('youtube', 'the daily search quota is used up')) };
    const runId = await run(ws, [], false, { youtube: quota });
    const rows = await pool.query<{ agent: string; status: string; error: string | null }>(`select agent, status, error from public.agent_jobs where run_id = $1`, [runId]);
    expect(rows.rows.find((r) => r.agent === 'resource_finder')).toMatchObject({ status: 'failed', error: 'quota_exceeded' });
    expect(rows.rows.filter((r) => r.status === 'completed')).toHaveLength(6);
    expect(await count('resources', ws)).toBe(0);
    expect(await workspaceStatus(ws)).toBe('ready');
  });

  it('regenerates the plan as a new version: keeps completed sessions, leaves out excluded topics, reports what does not fit (FR-55, FR-56, FR-77)', async () => {
    const ws = await newWorkspace(6);
    await run(ws);
    const first = await service().currentPlan(A.id, ws, TODAY);
    expect(first).toMatchObject({ version: 1, unscheduledTopics: [] });
    expect(first!.requiredMinutes).toBeLessThanOrEqual(first!.availableMinutes);
    // The student completes the first session and excludes one topic.
    const s1 = (await pool.query<{ id: string }>(
      `select s.id from public.study_sessions s join public.study_plans p on p.id = s.plan_id where p.workspace_id = $1 and p.is_current order by s.scheduled_date limit 1`,
      [ws],
    )).rows[0]!.id;
    await pool.query(`update public.study_sessions set completed_at = now() where id = $1`, [s1]);
    const leaves = (await pool.query<{ id: string }>(`select id from public.topics where workspace_id = $1 and parent_id is not null order by position`, [ws])).rows;
    await pool.query(`update public.topics set priority = 'excluded' where id = $1`, [leaves[2]!.id]);
    // Only 15 minutes a day for four days (today is used up by the completed session): the material no longer fits.
    await pool.query(`update public.study_configs set exam_date = $2::date + 3, hours_per_weekday = $3 where workspace_id = $1`, [
      ws,
      TODAY,
      JSON.stringify({ mon: 0.25, tue: 0.25, wed: 0.25, thu: 0.25, fri: 0.25, sat: 0.25, sun: 0.25 }),
    ]);
    const jobId = await plan(ws);
    expect((await jobs().getForUser(A.id, jobId))?.status).toBe('completed');
    const second = await service().currentPlan(A.id, ws, TODAY);
    expect(second!.version).toBe(2);
    expect(second!.requiredMinutes).toBeGreaterThan(second!.availableMinutes);
    expect(second!.unscheduledTopics.length).toBeGreaterThan(0);
    expect(second!.unscheduledTopics.map((t) => t.id)).not.toContain(leaves[2]!.id); // excluded, not "did not fit"
    expect(second).toMatchObject({ settingsChanged: false, missedSessions: 0 });
    const sessions = await pool.query<{ date: string; minutes: number; completed: boolean; topics: string[] }>(
      `select to_char(s.scheduled_date, 'YYYY-MM-DD') as date, s.duration_minutes as minutes, s.completed_at is not null as completed,
              array(select st.topic_id::text from public.session_topics st where st.session_id = s.id) as topics
         from public.study_sessions s join public.study_plans p on p.id = s.plan_id where p.workspace_id = $1 and p.is_current`,
      [ws],
    );
    expect(sessions.rows.filter((r) => r.completed)).toHaveLength(1); // carried over (FR-56)
    expect(sessions.rows.some((r) => r.topics.includes(leaves[2]!.id) && !r.completed)).toBe(false);
    const perDay = new Map<string, number>();
    for (const r of sessions.rows) if (!r.completed) perDay.set(r.date, (perDay.get(r.date) ?? 0) + r.minutes);
    for (const m of perDay.values()) expect(m).toBeLessThanOrEqual(15);
    expect(sessions.rows.every((r) => r.date <= new Date(Date.parse(`${TODAY}T00:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10))).toBe(true);
    // Earlier versions are kept.
    expect(await count('study_plans', ws)).toBe(2);
    // The excluded topic stays in the tree after another build, still marked (FR-55).
    await addDocument(ws, 'lecture-2.pdf', 2);
    await run(ws);
    expect((await pool.query<{ priority: string }>(`select priority from public.topics where id = $1`, [leaves[2]!.id])).rows[0]!.priority).toBe('excluded');
  });

  it('needs a topic tree before a plan can be regenerated', async () => {
    const ws = await newWorkspace(1);
    expect((await service().requestPlan(A.id, ws)).status).toBe('no_topics');
    expect((await service().requestPlan(B.id, ws)).status).toBe('not_found');
  });
});
