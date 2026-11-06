import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QuizAttemptResult, QuizDetail, TopicPractice } from '@muaeen/shared';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createApp } from '../src/interface/http/app';
import { createPracticeService } from '../src/services/practice/practiceService';
import { createUserService } from '../src/services/userService';

/** Quizzes and flashcards on a throw-away database (FR-36, FR-72, FR-73, G7, FR-5). */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };
const ar = (text: string) => JSON.stringify([{ type: 'text', lang: 'ar', text }]);
const en = (text: string) => JSON.stringify([{ type: 'text', lang: 'en', text }]);

describe.skipIf(!hasLocalTestDatabase)('practice API (local PostgreSQL)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  const ids: Record<string, string> = {};
  const as = (token: string) => ({
    get: (u: string) => request(app).get(u).set('Authorization', `Bearer ${token}`),
    post: (u: string) => request(app).post(u).set('Authorization', `Bearer ${token}`),
  });
  const one = async (sql: string, params: unknown[]) => (await pool.query<{ id: string }>(sql, params)).rows[0]!.id;
  const question = (quiz: string, pos: number, kind: string, options: string | null, answer: string) =>
    one(
      `insert into public.questions (user_id, workspace_id, quiz_id, position, kind, prompt, options, answer, explanation_ar, explanation_en)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [A.id, ids.ws, quiz, pos, kind, ar(`سؤال ${pos}`), options, answer, ar('شرح'), en('Explanation')],
    );

  beforeAll(async () => {
    db = await createTestDatabase('practice');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    app = createApp({ verifier, users: createUserService(pool), practice: createPracticeService(pool) });
    await as('token-a').get('/api/me');
    await as('token-b').get('/api/me');
    ids.ws = await one(`insert into public.workspaces (user_id, course_title) values ($1, 'Fiqh') returning id`, [A.id]);
    ids.topic = await one(`insert into public.topics (user_id, workspace_id, title) values ($1, $2, 'الحكم التكليفي') returning id`, [A.id, ids.ws]);
    ids.old = await one(`insert into public.quizzes (user_id, workspace_id, topic_id, depth, created_at) values ($1, $2, $3, 'standard', now() - interval '1 day') returning id`, [A.id, ids.ws, ids.topic]);
    await question(ids.old, 0, 'mcq', JSON.stringify([JSON.parse(ar('أ')), JSON.parse(ar('ب')), JSON.parse(ar('ج'))]), JSON.stringify({ index: 2 }));
    await question(ids.old, 1, 'flashcard', null, ar('بطاقة قديمة'));
    ids.quiz = await one(`insert into public.quizzes (user_id, workspace_id, topic_id, depth) values ($1, $2, $3, 'standard') returning id`, [A.id, ids.ws, ids.topic]);
    ids.q1 = await question(ids.quiz, 0, 'mcq', JSON.stringify([JSON.parse(ar('أ')), JSON.parse(ar('ب')), JSON.parse(ar('ج'))]), JSON.stringify({ index: 1 }));
    ids.q2 = await question(ids.quiz, 1, 'mcq', JSON.stringify([JSON.parse(ar('أ')), JSON.parse(ar('ب')), JSON.parse(ar('ج'))]), JSON.stringify({ index: 0 }));
    ids.q3 = await question(ids.quiz, 2, 'short_answer', null, ar('الإجابة النموذجية'));
    ids.card = await question(ids.quiz, 3, 'flashcard', null, ar('ظهر البطاقة'));
    ids.deck = await one(`insert into public.quizzes (user_id, workspace_id, topic_id, depth, source) values ($1, $2, $3, 'standard', 'glossary') returning id`, [A.id, ids.ws, ids.topic]);
    await question(ids.deck, 0, 'flashcard', null, ar('معنى المصطلح'));
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('lists the quizzes newest first and the flashcards of the newest quiz plus the glossary deck (FR-36, FR-72)', async () => {
    const p = (await as('token-a').get(`/api/topics/${ids.topic}/practice`).expect(200)).body as TopicPractice;
    expect(p.quizzes.map((q) => [q.id, q.mcq, q.shortAnswer])).toEqual([
      [ids.quiz, 2, 1],
      [ids.old, 1, 0],
    ]);
    expect(p.flashcards.map((c) => c.source)).toEqual(['glossary', 'quiz']);
    expect(p.flashcards[1]!.back).toEqual(JSON.parse(ar('ظهر البطاقة')));
    await as('token-b').get(`/api/topics/${ids.topic}/practice`).expect(404);
  });

  it('a term the student added with notes is a flashcard right away; one without notes is not (FR-36, FR-37, audit E-3)', async () => {
    await pool.query(
      `insert into public.glossary_terms (user_id, workspace_id, topic_id, term, simplified_arabic, english, is_manual) values ($1, $2, $3, 'المندوب', $4, $5, true), ($1, $2, $3, 'المباح', null, null, true)`,
      [A.id, ids.ws, ids.topic, ar('ما يُثاب فاعله ولا يُعاقب تاركه'), en('Recommended')],
    );
    const p = (await as('token-a').get(`/api/topics/${ids.topic}/practice`).expect(200)).body as TopicPractice;
    const added = p.flashcards.filter((c) => c.front[0]?.type === 'text' && ['المندوب', 'المباح'].includes(c.front[0].text));
    expect(added.map((c) => [c.source, c.front[0]?.type === 'text' && c.front[0].text, c.back.length])).toEqual([['glossary', 'المندوب', 2]]);
    await pool.query(`delete from public.glossary_terms where workspace_id = $1 and is_manual`, [ids.ws]);
  });

  it('a quiz has its questions with answers and explanations in both languages, without flashcards', async () => {
    const q = (await as('token-a').get(`/api/quizzes/${ids.quiz}`).expect(200)).body as QuizDetail;
    expect(q.questions.map((x) => x.kind)).toEqual(['mcq', 'mcq', 'short_answer']);
    expect(q.questions[0]).toMatchObject({ correctIndex: 1, explanationAr: JSON.parse(ar('شرح')), explanationEn: JSON.parse(en('Explanation')) });
    expect(q.questions[2]).toMatchObject({ modelAnswer: JSON.parse(ar('الإجابة النموذجية')) });
    await as('token-b').get(`/api/quizzes/${ids.quiz}`).expect(404);
  });

  it('scores MCQ on the server and short answers by the student mark, and keeps the history (FR-73, G7)', async () => {
    const first = (
      await as('token-a')
        .post(`/api/quizzes/${ids.quiz}/attempts`)
        .send({ answers: [{ questionId: ids.q1, choice: 1 }, { questionId: ids.q2, choice: 2 }, { questionId: ids.q3, selfMark: 'right', text: 'جوابي' }] })
        .expect(201)
    ).body as QuizAttemptResult;
    expect(first).toMatchObject({ correct: 2, total: 3 });
    expect(first.score).toBeCloseTo(2 / 3);
    expect(first.results).toEqual([
      { questionId: ids.q1, correct: true },
      { questionId: ids.q2, correct: false },
      { questionId: ids.q3, correct: true },
    ]);
    await as('token-a')
      .post(`/api/quizzes/${ids.quiz}/attempts`)
      .send({ answers: [{ questionId: ids.q3, selfMark: 'wrong' }, { questionId: ids.q1, choice: 1 }, { questionId: ids.q2, choice: 0 }] })
      .expect(201);
    const history = (await as('token-a').get(`/api/quizzes/${ids.quiz}/attempts`).expect(200)).body;
    expect(history.map((h: { correct: number }) => h.correct)).toEqual([2, 2]);
    expect(history).toHaveLength(2);
    expect(new Date(history[0].submittedAt) >= new Date(history[1].submittedAt)).toBe(true);
    const stored = (await pool.query(`select answers from public.quiz_attempts where id = $1`, [first.id])).rows[0].answers;
    expect(stored[2]).toMatchObject({ text: 'جوابي', selfMark: 'right' });
  });

  it('refuses incomplete, duplicated or impossible answers and other students', async () => {
    const post = (token: string, answers: unknown) => as(token).post(`/api/quizzes/${ids.quiz}/attempts`).send({ answers });
    await post('token-a', [{ questionId: ids.q1, choice: 1 }]).expect(400);
    await post('token-a', [{ questionId: ids.q1, choice: 1 }, { questionId: ids.q1, choice: 1 }, { questionId: ids.q3, selfMark: 'right' }]).expect(400);
    await post('token-a', [{ questionId: ids.q1, choice: 9 }, { questionId: ids.q2, choice: 0 }, { questionId: ids.q3, selfMark: 'right' }]).expect(400);
    await post('token-a', [{ questionId: ids.q1, selfMark: 'right' }, { questionId: ids.q2, choice: 0 }, { questionId: ids.q3, selfMark: 'right' }]).expect(400);
    await post('token-b', [{ questionId: ids.q1, choice: 1 }, { questionId: ids.q2, choice: 0 }, { questionId: ids.q3, selfMark: 'right' }]).expect(404);
    await as('token-a').post(`/api/quizzes/${ids.deck}/attempts`).send({ answers: [{ questionId: ids.q1, choice: 0 }] }).expect(404);
    expect((await pool.query(`select count(*)::int as n from public.quiz_attempts`)).rows[0].n).toBe(2);
  });
});
