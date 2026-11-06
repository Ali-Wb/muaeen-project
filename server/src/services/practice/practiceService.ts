import type { Pool } from 'pg';
import type { Flashcard, QuizAnswer, QuizAttemptResult, QuizAttemptSummary, QuizDetail, QuizQuestion, QuizSummary, RichText, TopicPractice } from '@muaeen/shared';

/**
 * Quizzes and flashcards (Arch §8 /quizzes/:id/attempts; FR-36, FR-72, FR-73,
 * G7). Every query is limited to the student's own rows (FR-5). Scoring is
 * done here, never in the browser: an MCQ answer is right when it is the
 * stored option; a short answer counts as the student marked it.
 */
export class PracticeError extends Error {
  constructor(public readonly code: 'not_found' | 'bad_answers') {
    super(code);
  }
}

interface QuestionRow {
  id: string;
  kind: 'mcq' | 'short_answer' | 'flashcard';
  prompt: RichText;
  options: RichText[] | null;
  answer: RichText | { index: number };
  explanationAr: RichText;
  explanationEn: RichText;
}

const QUESTION_COLUMNS = `q.id, q.kind, q.prompt, q.options, q.answer, q.explanation_ar as "explanationAr", q.explanation_en as "explanationEn"`;

function attemptSummary(r: { id: string; score: number; answers: Array<{ correct: boolean }>; submittedAt: Date | string }): QuizAttemptSummary {
  return {
    id: r.id,
    score: Number(r.score),
    correct: r.answers.filter((a) => a.correct).length,
    total: r.answers.length,
    submittedAt: new Date(r.submittedAt).toISOString(),
  };
}

export function createPracticeService(pool: Pool) {
  async function attemptsOf(userId: string, quizIds: string[]): Promise<Map<string, QuizAttemptSummary[]>> {
    const r = await pool.query<{ quizId: string; id: string; score: number; answers: Array<{ correct: boolean }>; submittedAt: Date }>(
      `select quiz_id as "quizId", id, score, answers, submitted_at as "submittedAt" from public.quiz_attempts
        where user_id = $1 and quiz_id = any($2::uuid[]) order by submitted_at desc`,
      [userId, quizIds],
    );
    const m = new Map<string, QuizAttemptSummary[]>();
    for (const row of r.rows) m.set(row.quizId, [...(m.get(row.quizId) ?? []), attemptSummary(row)]);
    return m;
  }

  async function summaries(userId: string, where: string, params: unknown[]): Promise<Array<QuizSummary & { topicId: string }>> {
    const r = await pool.query<{ id: string; topicId: string; depth: QuizSummary['depth']; createdAt: Date; mcq: number; shortAnswer: number }>(
      `select z.id, z.topic_id as "topicId", z.depth, z.created_at as "createdAt",
              (select count(*)::int from public.questions q where q.quiz_id = z.id and q.kind = 'mcq') as mcq,
              (select count(*)::int from public.questions q where q.quiz_id = z.id and q.kind = 'short_answer') as "shortAnswer"
         from public.quizzes z where z.user_id = $1 and z.source = 'generated' and ${where}
        order by z.created_at desc`,
      [userId, ...params],
    );
    const attempts = await attemptsOf(userId, r.rows.map((x) => x.id));
    return r.rows
      .filter((x) => x.mcq + x.shortAnswer > 0)
      .map((x) => ({ ...x, createdAt: new Date(x.createdAt).toISOString(), attempts: attempts.get(x.id) ?? [] }));
  }

  return {
    /** The Practice tab of a topic: its quizzes with their history, and its flashcards (FR-36, FR-72, FR-73). */
    async topicPractice(userId: string, topicId: string): Promise<TopicPractice | null> {
      const t = await pool.query(`select 1 from public.topics where id = $1 and user_id = $2`, [topicId, userId]);
      if (!t.rowCount) return null;
      const quizzes = (await summaries(userId, 'z.topic_id = $2', [topicId])).map(({ topicId: _t, ...q }) => q);
      // The newest generated deck and the glossary deck; older generated quizzes repeat their cards.
      const cards = await pool.query<QuestionRow & { source: 'generated' | 'glossary'; quizId: string }>(
        `select ${QUESTION_COLUMNS}, z.source, z.id as "quizId" from public.questions q join public.quizzes z on z.id = q.quiz_id
          where z.topic_id = $1 and z.user_id = $2 and q.kind = 'flashcard'
            and (z.source = 'glossary' or z.id = (select z2.id from public.quizzes z2 where z2.topic_id = $1 and z2.user_id = $2 and z2.source = 'generated'
                                                   and exists (select 1 from public.questions q2 where q2.quiz_id = z2.id and q2.kind = 'flashcard')
                                                   order by z2.created_at desc limit 1))
          order by z.source desc, z.created_at desc, q.position`,
        [topicId, userId],
      );
      const flashcards: Flashcard[] = cards.rows.map((c) => ({
        id: c.id,
        source: c.source === 'glossary' ? 'glossary' : 'quiz',
        front: c.prompt,
        back: Array.isArray(c.answer) ? c.answer : [],
        explanationAr: c.explanationAr,
        explanationEn: c.explanationEn,
      }));
      // FR-36, FR-37: a term the student added with notes is a flashcard too, without waiting for a rebuild.
      const manual = await pool.query<{ id: string; term: string; ar: RichText | null; en: RichText | null }>(
        `select id, term, simplified_arabic as ar, english as en from public.glossary_terms
          where topic_id = $1 and user_id = $2 and is_manual and (simplified_arabic is not null or english is not null)
          order by created_at`,
        [topicId, userId],
      );
      for (const m of manual.rows) {
        flashcards.push({ id: m.id, source: 'glossary', front: [{ type: 'text', lang: 'ar', text: m.term }], back: [...(m.ar ?? []), ...(m.en ?? [])], explanationAr: m.ar ?? [], explanationEn: m.en ?? [] });
      }
      return { quizzes, flashcards };
    },

    async quiz(userId: string, quizId: string): Promise<QuizDetail | null> {
      const [summary] = await summaries(userId, 'z.id = $2', [quizId]);
      if (!summary) return null;
      const q = await pool.query<QuestionRow>(
        `select ${QUESTION_COLUMNS} from public.questions q where q.quiz_id = $1 and q.user_id = $2 and q.kind <> 'flashcard' order by q.position`,
        [quizId, userId],
      );
      const questions: QuizQuestion[] = q.rows.map((x) =>
        x.kind === 'mcq'
          ? { id: x.id, kind: 'mcq', prompt: x.prompt, options: x.options ?? [], correctIndex: (x.answer as { index: number }).index, explanationAr: x.explanationAr, explanationEn: x.explanationEn }
          : { id: x.id, kind: 'short_answer', prompt: x.prompt, modelAnswer: x.answer as RichText, explanationAr: x.explanationAr, explanationEn: x.explanationEn },
      );
      return { ...summary, questions };
    },

    async attempts(userId: string, quizId: string): Promise<QuizAttemptSummary[] | null> {
      const z = await pool.query(`select 1 from public.quizzes where id = $1 and user_id = $2`, [quizId, userId]);
      if (!z.rowCount) return null;
      return (await attemptsOf(userId, [quizId])).get(quizId) ?? [];
    },

    /**
     * FR-73: scores an attempt and keeps it. Every question of the quiz must be
     * answered exactly once: MCQ with an option inside the list, a short answer
     * with the student's own mark (G7).
     */
    async submit(userId: string, quizId: string, answers: QuizAnswer[]): Promise<QuizAttemptResult> {
      const quiz = await pool.query<{ workspaceId: string }>(`select workspace_id as "workspaceId" from public.quizzes where id = $1 and user_id = $2 and source = 'generated'`, [
        quizId,
        userId,
      ]);
      if (!quiz.rows[0]) throw new PracticeError('not_found');
      const q = await pool.query<QuestionRow>(
        `select ${QUESTION_COLUMNS} from public.questions q where q.quiz_id = $1 and q.user_id = $2 and q.kind <> 'flashcard' order by q.position`,
        [quizId, userId],
      );
      const byId = new Map(answers.map((a) => [a.questionId, a]));
      if (byId.size !== answers.length || answers.length !== q.rows.length) throw new PracticeError('bad_answers');
      const stored = q.rows.map((question) => {
        const a = byId.get(question.id);
        if (!a) throw new PracticeError('bad_answers');
        if (question.kind === 'mcq') {
          if (!('choice' in a) || a.choice >= (question.options?.length ?? 0)) throw new PracticeError('bad_answers');
          return { questionId: question.id, kind: 'mcq', choice: a.choice, correct: a.choice === (question.answer as { index: number }).index };
        }
        if (!('selfMark' in a)) throw new PracticeError('bad_answers');
        return { questionId: question.id, kind: 'short_answer', text: a.text ?? null, selfMark: a.selfMark, correct: a.selfMark === 'right' };
      });
      const correct = stored.filter((s) => s.correct).length;
      const score = stored.length ? correct / stored.length : 0;
      const r = await pool.query<{ id: string; submittedAt: Date }>(
        `insert into public.quiz_attempts (user_id, workspace_id, quiz_id, score, answers) values ($1, $2, $3, $4, $5) returning id, submitted_at as "submittedAt"`,
        [userId, quiz.rows[0].workspaceId, quizId, score, JSON.stringify(stored)],
      );
      return {
        ...attemptSummary({ id: r.rows[0]!.id, score, answers: stored, submittedAt: r.rows[0]!.submittedAt }),
        results: stored.map((s) => ({ questionId: s.questionId, correct: s.correct })),
      };
    },
  };
}

export type PracticeService = ReturnType<typeof createPracticeService>;
