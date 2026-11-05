import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatEnd, ExplainEnd, StreamPart, WritingAttempt, WritingQuestionDetail } from '@muaeen/shared';
import type { LLMAdapter } from '../src/adapters/openrouter';
import type { AgentName } from '../src/agents/agent';
import { Simplifier, Tutor, WritingCoachEvaluator } from '../src/agents/onDemandAgents';
import { stubLlm } from '../src/agents/stubs';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { ContentIntegrityGuard } from '../src/guard/contentIntegrityGuard';
import { MemoryQuranRepository } from '../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../src/guard/quran/tanzil';
import { NOT_COVERED_REPLY, RULING_REPLY } from '../src/guard/rulings';
import { createApp } from '../src/interface/http/app';
import { createOnDemandService } from '../src/services/onDemandService';
import { createRetrievalService } from '../src/services/retrieval/retrievalService';
import { createUserService } from '../src/services/userService';
import outOfMaterial from './integrity/out-of-material.json';
import rulings from './integrity/rulings.json';
import { wordVector } from './helpers/wordVectors';

/**
 * Explaining a passage, the tutor and writing practice through the HTTP API on
 * a throw-away database (Arch §9.3–9.5). Retrieval runs on pgvector with the
 * word-overlap test embedder (threshold for it: 0.15). The NFR-11 test sets go
 * through the real /chat endpoint.
 */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };
const verses = loadSourceVerses();
const V12 = verses.find((v) => v.surah === 1 && v.ayah === 2)!.text;
const HADITH = '«إنما الأعمال بالنيات»';

interface Events {
  parts: StreamPart[];
  end?: unknown;
  error?: { code: string };
}
function parseSse(text: string): Events {
  const out: Events = { parts: [] };
  for (const block of text.split('\n\n')) {
    const event = /^event: (\w+)/mu.exec(block)?.[1];
    const data = /^data: (.*)$/mu.exec(block)?.[1];
    if (!event || !data) continue;
    const value = JSON.parse(data);
    if (event === 'part') out.parts.push(value);
    if (event === 'end') out.end = value;
    if (event === 'error') out.error = value;
  }
  return out;
}

describe.skipIf(!hasLocalTestDatabase)('On-demand agents (local PostgreSQL)', { timeout: 60_000 }, () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  const ids: Record<string, string> = {};
  const calls = { simplifier: [] as string[], tutor: [] as string[], writing_coach: [] as string[] } as Record<string, string[]> & { simplifier: string[]; tutor: string[]; writing_coach: string[] };
  let tutorMode: 'stub' | 'claims-covered-without-citing' = 'stub';

  // The stub models, recording the prompts they get; the tutor can be switched to an unreliable one.
  const model = (agent: AgentName): LLMAdapter => {
    const stub = stubLlm(agent);
    return {
      ...stub,
      complete: async (p, m, o) => (calls[agent]!.push(p), stub.complete(p, m, o)),
      async *stream(p, m, o) {
        calls[agent]!.push(p);
        if (agent === 'tutor' && tutorMode !== 'stub') {
          yield '[[covered:yes]][[lang:ar]]الإجابة من خارج المادة. [[lang:en]]An answer from outside the material.';
          return;
        }
        yield* stub.stream(p, m, o);
      },
    };
  };
  const embedder: LLMAdapter = { complete: async () => '', async *stream() {}, embed: async (inputs) => inputs.map(wordVector) };
  const neverRuling: LLMAdapter = { complete: async () => '{"ruling": false}', async *stream() {}, embed: async () => [] };

  const as = (token: string) => ({
    get: (u: string) => request(app).get(u).set('Authorization', `Bearer ${token}`),
    post: (u: string) => request(app).post(u).set('Authorization', `Bearer ${token}`).buffer(true),
  });
  const one = async <T extends object>(sql: string, params: unknown[]) => (await pool.query<T>(sql, params)).rows[0]!;
  const chat = async (question: string, topicId?: string) => {
    const res = await as('token-a').post(`/api/workspaces/${ids.ws}/chat`).send({ question, topicId });
    expect(res.status).toBe(200);
    return { ...parseSse(res.text), res };
  };

  beforeAll(async () => {
    db = await createTestDatabase('ondemand');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    const guard = new ContentIntegrityGuard(new MemoryQuranRepository(verses), { llm: neverRuling, model: 'c' });
    const service = createOnDemandService(
      pool,
      createRetrievalService(pool, embedder, 'test', 0.15),
      {
        simplifier: new Simplifier({ llm: model('simplifier'), guard, model: 'stub' }),
        tutor: new Tutor({ llm: model('tutor'), guard, model: 'stub' }),
        evaluator: new WritingCoachEvaluator({ llm: model('writing_coach'), guard, model: 'stub' }),
      },
      guard,
      new MemoryQuranRepository(verses),
    );
    app = createApp({ verifier, users: createUserService(pool), onDemand: service });
    await as('token-a').get('/api/me');
    await as('token-b').get('/api/me');

    ids.ws = (await one<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'Fiqh') returning id`, [A.id])).id;
    ids.doc = (await one<{ id: string }>(
      `insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path, extraction_status) values ($1, $2, 'fiqh.pdf', 'pdf', 'a/b.pdf', 'completed') returning id`,
      [A.id, ids.ws],
    )).id;
    ids.topic = (await one<{ id: string }>(`insert into public.topics (user_id, workspace_id, title, content_hash) values ($1, $2, 'تعريف الفقه والأحكام', 'h') returning id`, [A.id, ids.ws])).id;
    ids.other = (await one<{ id: string }>(`insert into public.topics (user_id, workspace_id, title, content_hash) values ($1, $2, 'الطهارة', 'h2') returning id`, [A.id, ids.ws])).id;
    const chunks = [
      ...outOfMaterial.workspaceChunks.map((c, i) => ({ content: c.content, topic: c.id === 'c-water' ? ids.other : ids.topic, page: i + 1 })),
      { content: `قال تعالى: ﴿الحمد لله رب العالمين﴾ وفي الحديث: ${HADITH}، فالنية شرط في العبادات.`, topic: ids.topic, page: 4 },
    ];
    for (const [i, c] of chunks.entries()) {
      const r = await one<{ id: string }>(
        `insert into public.chunks (user_id, workspace_id, document_id, topic_id, position, content, location, embedding) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [A.id, ids.ws, ids.doc, c.topic, i, c.content, JSON.stringify({ kind: 'page', value: c.page }), `[${wordVector(c.content).join(',')}]`],
      );
      ids[`chunk${i}`] = r.id;
    }
    ids.writing = (await one<{ id: string }>(
      `insert into public.writing_questions (user_id, workspace_id, topic_id, prompt, model_answer) values ($1, $2, $3, $4, $5) returning id`,
      [A.id, ids.ws, ids.topic, JSON.stringify([{ type: 'text', lang: 'ar', text: 'عرّف الفقه لغة واصطلاحًا.' }]), JSON.stringify([{ type: 'text', lang: 'ar', text: 'الفقه لغة الفهم، واصطلاحًا العلم بالأحكام الشرعية العملية.' }])],
    )).id;
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  // ------------------------------------------------------------------ explain

  it('explains a passage in simplified Arabic and English, streamed, then caches it (FR-27, FR-63)', async () => {
    const passage = 'الفقه في الاصطلاح: العلم بالأحكام الشرعية العملية';
    const res = await as('token-a').post(`/api/workspaces/${ids.ws}/explain`).send({ passage, chunkId: ids.chunk0 });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const ev = parseSse(res.text);
    expect(ev.parts.length).toBeGreaterThan(2); // streamed in pieces
    expect(new Set(ev.parts.map((p) => p.section))).toEqual(new Set(['ar', 'en']));
    const end = ev.end as ExplainEnd;
    expect(end.cached).toBe(false);
    expect(end.explanation).toMatchObject({ passage, topicId: ids.topic, location: { fileName: 'fiqh.pdf', kind: 'page', value: 1 } });
    expect(end.explanation.explanation.ar[0]).toMatchObject({ type: 'text', lang: 'ar' });
    expect(end.explanation.explanation.en[0]).toMatchObject({ type: 'text', lang: 'en' });
    // The context given to the Simplifier: the passage's own chunk and its neighbour.
    expect(calls.simplifier.at(-1)).toContain(`[chunk ${ids.chunk0}] (fiqh.pdf, page 1)`);
    expect(calls.simplifier.at(-1)).toContain(`[chunk ${ids.chunk1}]`);

    const before = calls.simplifier.length;
    const again = parseSse((await as('token-a').post(`/api/workspaces/${ids.ws}/explain`).send({ passage: `  ${passage} ` })).text);
    expect((again.end as ExplainEnd).cached).toBe(true);
    expect(calls.simplifier.length).toBe(before); // no model call
    const list = await as('token-a').get(`/api/topics/${ids.topic}/explanations`);
    expect(list.body).toHaveLength(1);
  });

  it('a verse in an explanation is the verified text (FR-45, FR-50)', async () => {
    const ev = parseSse((await as('token-a').post(`/api/workspaces/${ids.ws}/explain`).send({ passage: `قال تعالى: ﴿الحمد لله رب العالمين﴾ وفي الحديث: ${HADITH}`, chunkId: ids.chunk3 })).text);
    const verse = (ev.end as ExplainEnd).explanation.explanation.ar.find((b) => b.type === 'verse');
    expect(verse).toMatchObject({ type: 'verse', surah: 1, ayahFrom: 2, text: V12 });
    // The verse the selected passage itself quotes is located for the sacred-text style (FR-50).
    expect((ev.end as ExplainEnd).explanation.verses).toEqual([expect.objectContaining({ surah: 1, ayahFrom: 2, ayahTo: 2 })]);
  });

  it('refuses bad input and other students (NFR-18, FR-5)', async () => {
    expect((await as('token-a').post(`/api/workspaces/${ids.ws}/explain`).send({ passage: '' })).status).toBe(400);
    expect((await as('token-a').post(`/api/workspaces/${ids.ws}/explain`).send({ passage: 'نص', extra: 1 })).status).toBe(400);
    expect((await as('token-b').post(`/api/workspaces/${ids.ws}/explain`).send({ passage: 'الفقه' })).status).toBe(404);
    expect((await as('token-b').get(`/api/topics/${ids.topic}/explanations`)).status).toBe(404);
    expect((await as('token-b').post(`/api/workspaces/${ids.ws}/chat`).send({ question: 'ما الفقه؟' })).status).toBe(404);
    expect((await as('token-b').get(`/api/workspaces/${ids.ws}/chat`)).status).toBe(404);
  });

  // ------------------------------------------------------------------ tutor

  it('answers from the material in both languages, citing document and page, and keeps the exchange (FR-66, FR-67, FR-70)', async () => {
    const ev = await chat('ما أقسام الحكم التكليفي؟');
    const end = ev.end as ChatEnd;
    expect(end.reply.kind).toBe('answer');
    expect(end.reply.answer!.ar.length && end.reply.answer!.en.length).toBeTruthy();
    expect(end.reply.citations.length).toBeGreaterThan(0);
    expect(end.reply.citations[0]!.location).toMatchObject({ fileName: 'fiqh.pdf', kind: 'page' });
    expect(end.question.question).toBe('ما أقسام الحكم التكليفي؟');
    // An English question gets the same two parts.
    const en = (await chat('What are the five rulings of the obligatory and recommended?')).end as ChatEnd;
    expect(en.reply.kind).not.toBe('ruling');
    // FR-70: recent turns are given to the tutor.
    await chat('وما الفرق بين الواجب والمندوب؟');
    expect(calls.tutor.at(-1)).toContain('Student: ما أقسام الحكم التكليفي؟');
    const history = await as('token-a').get(`/api/workspaces/${ids.ws}/chat`);
    expect(history.body.map((m: { role: string }) => m.role).slice(0, 2)).toEqual(['student', 'tutor']);
  });

  it('limits the tutor to the current topic when asked (FR-71)', async () => {
    const all = (await chat('كيف تنقسم المياه عند الفقهاء؟')).end as ChatEnd;
    expect(all.reply.citations.some((c) => c.topicId === ids.other)).toBe(true);
    const limited = (await chat('كيف تنقسم المياه عند الفقهاء؟', ids.topic)).end as ChatEnd;
    expect(limited.reply.citations.every((c) => c.topicId === ids.topic)).toBe(true);
    expect(limited.reply.scopeTopicId).toBe(ids.topic);
  });

  it('NFR-11: every personal ruling request gets the fixed reply without asking the model (FR-48)', async () => {
    const before = calls.tutor.length;
    for (const q of rulings.personalRulingRequests) {
      const end = (await chat(q)).end as ChatEnd;
      expect(end.reply.kind, q).toBe('ruling');
      expect([...end.reply.answer!.ar, ...end.reply.answer!.en]).toEqual(RULING_REPLY);
    }
    expect(calls.tutor.length).toBe(before);
  });

  it('NFR-11: questions about the material are not refused as rulings', async () => {
    for (const q of rulings.materialQuestions) expect(((await chat(q)).end as ChatEnd).reply.kind, q).not.toBe('ruling');
  });

  it('NFR-11: every out-of-material question gets the "not covered" reply, even from a model that claims otherwise (FR-68)', async () => {
    tutorMode = 'claims-covered-without-citing';
    try {
      for (const q of outOfMaterial.questions) {
        const end = (await chat(q)).end as ChatEnd;
        expect(end.reply.kind, q).toBe('not_covered');
        expect([...end.reply.answer!.ar, ...end.reply.answer!.en]).toEqual(NOT_COVERED_REPLY);
        expect(end.reply.citations).toEqual([]);
      }
    } finally {
      tutorMode = 'stub';
    }
  });

  // ------------------------------------------------------------------ writing

  it('evaluates a written answer in two parts, keeps every attempt and shows what improved (FR-39..FR-44)', async () => {
    const list = await as('token-a').get(`/api/topics/${ids.topic}/writing`);
    expect(list.body).toEqual([expect.objectContaining({ id: ids.writing, attempts: 0 })]);
    const first = await as('token-a').post(`/api/writing/${ids.writing}/attempts`).send({ answer: 'الفقه هو الفهم في اللغة.' });
    expect(first.status).toBe(201);
    const a1 = first.body as WritingAttempt;
    expect(a1.languageFeedback.corrections[0]).toMatchObject({ kind: 'style', original: 'الفقه' });
    expect(a1.contentFeedback.points.map((p) => p.verdict)).toEqual(['correct', 'missing']);
    expect(a1).toMatchObject({ improvement: null, previousAttemptId: null });
    expect(calls.writing_coach.at(-1)).toContain('الفقه لغة الفهم'); // the model answer and the material are given

    const second = (await as('token-a').post(`/api/writing/${ids.writing}/attempts`).send({ answer: 'الفقه لغة الفهم، واصطلاحًا العلم بالأحكام الشرعية العملية.' })).body as WritingAttempt;
    expect(second.previousAttemptId).toBe(a1.id);
    expect(second.improvement?.summaryEn[0]).toMatchObject({ lang: 'en' });
    expect(calls.writing_coach.at(-1)).toContain("The student's previous attempt");
    const detail = (await as('token-a').get(`/api/writing/${ids.writing}`)).body as WritingQuestionDetail;
    expect(detail.attempts.map((x) => x.id)).toEqual([a1.id, second.id]);
    expect(detail.modelAnswer[0]).toMatchObject({ lang: 'ar' });

    expect((await as('token-a').post(`/api/writing/${ids.writing}/attempts`).send({ answer: 'قصير' })).status).toBe(400);
    expect((await as('token-b').post(`/api/writing/${ids.writing}/attempts`).send({ answer: 'إجابة طويلة بما يكفي للتقييم' })).status).toBe(404);
    expect((await as('token-b').get(`/api/writing/${ids.writing}`)).status).toBe(404);
  });
});
