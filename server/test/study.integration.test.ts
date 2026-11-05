import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normaliseArabic, type StudyEnvironment, type TopicDetail } from '@muaeen/shared';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { MemoryQuranRepository } from '../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../src/guard/quran/tanzil';
import { createApp } from '../src/interface/http/app';
import { createStudyService } from '../src/services/studyService';
import { createUserService } from '../src/services/userService';

/**
 * The study environment's API on a throw-away database (Arch §4.2): the tree
 * with completion marks and progress (FR-59, FR-75), a topic's content with the
 * verses of its source located (FR-16, FR-50), completion (FR-74), manual
 * glossary terms (FR-37, G8) and another student's 404 (FR-5).
 */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };
const verses = loadSourceVerses();
const V12 = verses.find((v) => v.surah === 1 && v.ayah === 2)!.text;
const V16 = verses.find((v) => v.surah === 1 && v.ayah === 6)!.text;
const V17 = verses.find((v) => v.surah === 1 && v.ayah === 7)!.text;

describe.skipIf(!hasLocalTestDatabase)('Study environment API (local PostgreSQL)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  const ids: Record<string, string> = {};
  const as = (token: string) => ({
    get: (u: string) => request(app).get(u).set('Authorization', `Bearer ${token}`).set('X-Time-Zone', 'UTC'),
    post: (u: string) => request(app).post(u).set('Authorization', `Bearer ${token}`),
    patch: (u: string) => request(app).patch(u).set('Authorization', `Bearer ${token}`),
  });
  const one = async <T extends object>(sql: string, params: unknown[]) => (await pool.query<T>(sql, params)).rows[0]!;

  beforeAll(async () => {
    db = await createTestDatabase('study');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    app = createApp({ verifier, users: createUserService(pool), study: createStudyService(pool, new MemoryQuranRepository(verses)) });
    // Make sure the users rows exist (created on first sign-in by the auth middleware).
    await as('token-a').get('/api/me');
    await as('token-b').get('/api/me');

    ids.ws = (await one<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'Tafsir') returning id`, [A.id])).id;
    ids.doc = (await one<{ id: string }>(
      `insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path, extraction_status) values ($1, $2, 'lecture.pdf', 'pdf', 'x/y.pdf', 'completed') returning id`,
      [A.id, ids.ws],
    )).id;
    ids.chapter = (await one<{ id: string }>(`insert into public.topics (user_id, workspace_id, title, position) values ($1, $2, 'الفاتحة', 0) returning id`, [A.id, ids.ws])).id;
    ids.topic = (await one<{ id: string }>(
      `insert into public.topics (user_id, workspace_id, title, position, parent_id, content_hash, estimated_minutes, summary_simplified_ar, summary_en, key_concepts)
       values ($1, $2, 'تفسير الحمد', 1, $3, 'h1', 30, $4, $5, $6) returning id`,
      [
        A.id,
        ids.ws,
        ids.chapter,
        JSON.stringify([{ type: 'text', lang: 'ar', text: 'ملخص.' }, { type: 'verse', surah: 1, ayahFrom: 2, ayahTo: 2, text: V12 }]),
        JSON.stringify([{ type: 'text', lang: 'en', text: 'Summary.' }]),
        JSON.stringify([{ term: 'الحمد', simplifiedAr: [{ type: 'text', lang: 'ar', text: 'الثناء.' }], en: [{ type: 'text', lang: 'en', text: 'Praise.' }] }]),
      ],
    )).id;
    ids.other = (await one<{ id: string }>(
      `insert into public.topics (user_id, workspace_id, title, position, parent_id, content_hash) values ($1, $2, 'معنى الرحمن', 2, $3, 'h2') returning id`,
      [A.id, ids.ws, ids.chapter],
    )).id;
    // The material quotes two consecutive verses in ordinary spelling, without the Uthmani marks.
    const content = `قال تعالى: ﴿اهدنا الصراط المستقيم صراط الذين أنعمت عليهم غير المغضوب عليهم ولا الضالين﴾ والهداية هي الدلالة والإرشاد.`;
    ids.chunk = (await one<{ id: string }>(
      `insert into public.chunks (user_id, workspace_id, document_id, topic_id, position, content, location) values ($1, $2, $3, $4, 0, $5, '{"kind":"page","value":3}') returning id`,
      [A.id, ids.ws, ids.doc, ids.topic, content],
    )).id;
    await pool.query(`insert into public.chunks (user_id, workspace_id, document_id, topic_id, position, content, location) values ($1, $2, $3, $4, 1, 'الرحمن اسم من أسماء الله.', '{"kind":"page","value":4}')`, [
      A.id,
      ids.ws,
      ids.doc,
      ids.other,
    ]);
    await pool.query(
      `insert into public.glossary_terms (user_id, workspace_id, topic_id, term, simplified_arabic, english, source_location) values ($1, $2, $3, 'الحَمْد', $4, $5, $6)`,
      [A.id, ids.ws, ids.topic, JSON.stringify([{ type: 'text', lang: 'ar', text: 'الثناء' }]), JSON.stringify([{ type: 'text', lang: 'en', text: 'Praise' }]), JSON.stringify({ documentId: ids.doc, recordingId: null, kind: 'page', value: 3 })],
    );
    await pool.query(
      `insert into public.resources (user_id, workspace_id, topic_id, kind, title, url, language, relevance, provider) values
       ($1, $2, $3, 'video', 'شرح', 'https://www.youtube.com/watch?v=abc', 'ar', 0.6, 'youtube'),
       ($1, $2, $3, 'article', 'Tafsir', 'https://example.org/t', 'en', 0.9, 'tavily')`,
      [A.id, ids.ws, ids.topic],
    );
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('returns the tree, the glossary with places and the progress (FR-34, FR-59, FR-75)', async () => {
    const res = await as('token-a').get(`/api/workspaces/${ids.ws}/study`);
    expect(res.status).toBe(200);
    const env = res.body as StudyEnvironment;
    expect(env.topics.map((t) => [t.title, t.parentId === ids.chapter, t.hasContent])).toEqual([
      ['الفاتحة', false, false],
      ['تفسير الحمد', true, true],
      ['معنى الرحمن', true, true],
    ]);
    expect(env.glossary[0]).toMatchObject({ term: 'الحَمْد', isManual: false, location: { fileName: 'lecture.pdf', kind: 'page', value: 3 } });
    expect(env.progress).toEqual({ completedTopics: 0, totalTopics: 2, schedule: 'none', missedSessions: 0 });
  });

  it("returns a topic's source grouped by file, with the quoted verses located in it (FR-16, FR-50)", async () => {
    const res = await as('token-a').get(`/api/topics/${ids.topic}`);
    expect(res.status).toBe(200);
    const t = res.body as TopicDetail;
    expect(t.sources).toHaveLength(1);
    expect(t.sources[0]).toMatchObject({ fileName: 'lecture.pdf', documentId: ids.doc });
    const chunk = t.sources[0]!.chunks[0]!;
    expect(chunk.location).toEqual({ documentId: ids.doc, recordingId: null, fileName: 'lecture.pdf', kind: 'page', value: 3 });
    expect(chunk.verses).toHaveLength(1);
    expect(chunk.verses[0]).toMatchObject({ surah: 1, ayahFrom: 6, ayahTo: 7 });
    // The span covers the verses in the material's own words, which are left unchanged.
    const span = chunk.content.slice(chunk.verses[0]!.start, chunk.verses[0]!.end);
    expect(normaliseArabic(span)).toBe(normaliseArabic(`${V16} ${V17}`));
    expect(t.summaryAr![1]).toMatchObject({ type: 'verse', text: V12 });
    expect(t.resources.map((r) => r.relevance)).toEqual([0.9, 0.6]); // FR-65: by relevance
    expect(t.practice).toEqual({ quizzes: 0, questions: 0, flashcards: 0, writingQuestions: 0 });
  });

  it('marks a topic studied and undoes it (FR-74), and the progress follows', async () => {
    expect((await as('token-a').patch(`/api/topics/${ids.topic}`).send({ completed: true })).status).toBe(200);
    expect(((await as('token-a').get(`/api/workspaces/${ids.ws}/study`)).body as StudyEnvironment).progress.completedTopics).toBe(1);
    await as('token-a').patch(`/api/topics/${ids.topic}`).send({ completed: false });
    expect(((await as('token-a').get(`/api/workspaces/${ids.ws}/study`)).body as StudyEnvironment).progress.completedTopics).toBe(0);
    expect((await as('token-a').patch(`/api/topics/${ids.topic}`).send({ completed: 'yes' })).status).toBe(400);
  });

  it('adds a manual term with optional notes, refusing duplicates whatever their tashkeel (FR-37, G8)', async () => {
    const added = await as('token-a').post(`/api/workspaces/${ids.ws}/glossary`).send({ term: ' التفسير ', topicId: ids.topic, notesAr: 'بيان معاني القرآن' });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ term: 'التفسير', isManual: true, topicId: ids.topic, simplifiedAr: [{ type: 'text', lang: 'ar', text: 'بيان معاني القرآن' }], english: null });
    expect((await as('token-a').post(`/api/workspaces/${ids.ws}/glossary`).send({ term: 'الحمد' })).status).toBe(409);
    expect((await as('token-a').post(`/api/workspaces/${ids.ws}/glossary`).send({ term: '' })).status).toBe(400);
    expect((await as('token-a').post(`/api/workspaces/${ids.ws}/glossary`).send({ term: 'x', owner: B.id })).status).toBe(400);
  });

  it("another student gets 404 for everything (FR-5)", async () => {
    expect((await as('token-b').get(`/api/workspaces/${ids.ws}/study`)).status).toBe(404);
    expect((await as('token-b').get(`/api/topics/${ids.topic}`)).status).toBe(404);
    expect((await as('token-b').patch(`/api/topics/${ids.topic}`).send({ completed: true })).status).toBe(404);
    expect((await as('token-b').post(`/api/workspaces/${ids.ws}/glossary`).send({ term: 'x' })).status).toBe(404);
    // B's own workspace cannot take A's topic.
    const bws = (await one<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'B') returning id`, [B.id])).id;
    expect((await as('token-b').post(`/api/workspaces/${bws}/glossary`).send({ term: 'y', topicId: ids.topic })).status).toBe(404);
    expect((await one<{ c: boolean }>(`select completed_at is null as c from public.topics where id = $1`, [ids.topic])).c).toBe(true);
  });
});
