import type { StreamEnd } from '../guard/guardStream';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import {
  appendBlocks,
  richTextToPlain,
  type BilingualText,
  type ChatEnd,
  type ChatMessage,
  type Citation,
  type ExplainEnd,
  type ExplainRequest,
  type MaterialLocation,
  type PassageExplanation,
  type RichBlock,
  type RichText,
  type Section,
  type WritingAttempt,
  type WritingQuestionDetail,
  type WritingQuestionSummary,
} from '@muaeen/shared';
import type { Agent, AgentResult } from '../agents/agent';
import { AgentFailed, type BaseAgent } from '../agents/agent';
import type { ContextChunk, Evaluation, EvaluationInput, SimplifierInput, TutorInput } from '../agents/onDemandAgents';
import type { ContentIntegrityGuard } from '../guard/contentIntegrityGuard';
import { NOT_COVERED_REPLY, RULING_REPLY } from '../guard/rulings';
import type { QuranRepository } from '../guard/quran/quranRepository';
import { locateVerses } from '../guard/quran/verseSpans';
import { chunkLabel, type RetrievalService, type RetrievedChunk, type Scope } from './retrieval/retrievalService';

/**
 * The on-demand features (Arch §9.3–9.5): explaining a passage, the tutor and
 * writing practice. Every query is scoped to the signed-in student (FR-5).
 * Streamed answers are sent through `send` as they pass the Guard's streaming
 * mode; nothing reaches the student unchecked (Arch §9.4).
 */
export type Send = (event: 'part' | 'end' | 'error', data: unknown) => void;

export interface OnDemandAgents {
  simplifier: Pick<BaseAgent<SimplifierInput, unknown>, 'runStreamParts'>;
  tutor: Pick<BaseAgent<TutorInput, unknown>, 'runStreamParts'>;
  evaluator: Agent<EvaluationInput, Evaluation>;
}

/** FR-70: recent turns given to the tutor. */
export const HISTORY_TURNS = 6;
/** Chunks given to the tutor and to the Simplifier as related material. */
export const TUTOR_CHUNKS = 6;

const split = (r: RichText): BilingualText => ({ ar: r.filter((b) => b.type !== 'text' || b.lang === 'ar'), en: r.filter((b) => b.type === 'text' && b.lang === 'en') });
const passageHash = (p: string) => createHash('sha256').update(p.replace(/\s+/gu, ' ').trim()).digest('hex');
const toContext = (c: RetrievedChunk): ContextChunk => ({ id: c.id, label: chunkLabel(c), content: c.content });
const locationOf = (c: RetrievedChunk): MaterialLocation => ({ documentId: c.documentId, recordingId: c.recordingId, fileName: c.fileName, ...(c.location as Omit<MaterialLocation, 'documentId' | 'recordingId' | 'fileName'>) });

export class OnDemandError extends Error {
  constructor(
    public readonly code: 'not_found' | 'not_explained' | 'service_unavailable' | 'internal',
    message: string,
  ) {
    super(message);
  }
}

export function createOnDemandService(pool: Pool, retrieval: RetrievalService, agents: OnDemandAgents, guard: ContentIntegrityGuard, quran: QuranRepository) {
  /** FR-50: verses the selected passage quotes, for the sacred-text style. */
  const withVerses = async (e: PassageExplanation): Promise<PassageExplanation> => ({ ...e, verses: await locateVerses(quran, e.passage) });
  async function ownsWorkspace(userId: string, workspaceId: string): Promise<boolean> {
    return (await pool.query(`select 1 from public.workspaces where id = $1 and user_id = $2`, [workspaceId, userId])).rowCount === 1;
  }
  async function topicOf(userId: string, workspaceId: string, topicId: string | null | undefined): Promise<string | null> {
    if (!topicId) return null;
    const r = await pool.query(`select 1 from public.topics where id = $1 and workspace_id = $2 and user_id = $3`, [topicId, workspaceId, userId]);
    if (r.rowCount !== 1) throw new OnDemandError('not_found', 'topic not found');
    return topicId;
  }
  /** Streams one bilingual answer, collecting it; returns what was shown and how the stream ended. */
  async function relay(stream: AsyncGenerator<{ parts: Array<{ section: Section; blocks: RichBlock[] }> } | { end: unknown }>, send: Send) {
    const answer: BilingualText = { ar: [], en: [] };
    let end: unknown = null;
    for await (const ev of stream) {
      if ('parts' in ev) {
        for (const part of ev.parts) {
          answer[part.section] = appendBlocks(answer[part.section], part.blocks);
          send('part', part);
        }
      } else end = ev.end;
    }
    return { answer, end };
  }
  const explanationRow = `id, topic_id as "topicId", location, passage, rich_text as explanation, created_at as "createdAt"`;

  return {
    ownsWorkspace,

    // ------------------------------------------------------------ Explain a passage (Arch §9.3; FR-27, FR-28, FR-30, FR-31, FR-63)

    async explain(userId: string, workspaceId: string, req: ExplainRequest, send: Send, signal?: AbortSignal): Promise<void> {
      if (!(await ownsWorkspace(userId, workspaceId))) throw new OnDemandError('not_found', 'workspace not found');
      const passage = req.passage.trim();
      const hash = passageHash(passage);
      // FR-63: the same passage is explained once.
      const cached = await pool.query<PassageExplanation>(`select ${explanationRow} from public.explanations where workspace_id = $1 and user_id = $2 and passage_hash = $3`, [
        workspaceId,
        userId,
        hash,
      ]);
      if (cached.rows[0]) {
        const end: ExplainEnd = { explanation: await withVerses(cached.rows[0]), cached: true };
        send('end', end);
        return;
      }
      const scope: Scope = { userId, workspaceId, topicId: null };
      // The passage's surroundings: its own chunk and neighbours, then related material elsewhere in the course.
      const around = req.chunkId ? await retrieval.around(scope, req.chunkId, 1) : [];
      const home = around.find((c) => c.id === req.chunkId) ?? null;
      const topicId = (await topicOf(userId, workspaceId, req.topicId)) ?? home?.topicId ?? null;
      const related = await retrieval.findRelevant(scope, passage, { limit: TUTOR_CHUNKS });
      const chunks = [...around, ...related.filter((r) => !around.some((a) => a.id === r.id))].slice(0, TUTOR_CHUNKS + 2);
      const location = home ? locationOf(home) : null;

      const { answer, end } = await relay(
        agents.simplifier.runStreamParts({
          data: { passage, place: home ? chunkLabel(home) : '', context: chunks.map(toContext) },
          context: { chunks },
          signal,
        }),
        send,
      );
      if (signal?.aborted) return;
      // Not covered, or an explanation that cites none of the material (Guard check 4b, FR-30): nothing is stored.
      const e = end && typeof end === 'object' ? (end as StreamEnd) : null;
      const ok = !!e && e.covered && !e.ungrounded && answer.ar.length > 0 && answer.en.length > 0;
      if (!ok) {
        send('error', { code: 'not_explained' });
        return;
      }
      const saved = await pool.query<PassageExplanation>(
        `insert into public.explanations (user_id, workspace_id, topic_id, document_id, recording_id, chunk_id, location, passage, passage_hash, rich_text)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (workspace_id, passage_hash) do update set rich_text = excluded.rich_text
         returning ${explanationRow}`,
        [userId, workspaceId, topicId, home?.documentId ?? null, home?.recordingId ?? null, home?.id ?? null, location ? JSON.stringify(location) : null, passage, hash, JSON.stringify(answer)],
      );
      const result: ExplainEnd = { explanation: await withVerses(saved.rows[0]!), cached: false };
      send('end', result);
    },

    /** The explanations made for a topic, newest first. */
    async explanations(userId: string, topicId: string): Promise<PassageExplanation[] | null> {
      const t = await pool.query(`select 1 from public.topics where id = $1 and user_id = $2`, [topicId, userId]);
      if (t.rowCount !== 1) return null;
      const rows = (await pool.query<PassageExplanation>(`select ${explanationRow} from public.explanations where topic_id = $1 and user_id = $2 order by created_at desc`, [topicId, userId])).rows;
      return Promise.all(rows.map(withVerses));
    },

    // ------------------------------------------------------------ The tutor (UML Figure 3, Arch §9.4; FR-48, FR-66..FR-71)

    async chat(userId: string, workspaceId: string, req: { question: string; topicId?: string | null }, send: Send, signal?: AbortSignal): Promise<void> {
      if (!(await ownsWorkspace(userId, workspaceId))) throw new OnDemandError('not_found', 'workspace not found');
      const question = req.question.trim();
      const topicId = await topicOf(userId, workspaceId, req.topicId);
      let answer: BilingualText;
      let kind: ChatMessage['kind'];
      let citations: Citation[] = [];

      const fixed = (reply: RichText) => {
        const b = split(reply);
        send('part', { section: 'ar', blocks: b.ar });
        send('part', { section: 'en', blocks: b.en });
        return b;
      };

      if (await guard.isRulingRequest(question)) {
        // 2: a personal ruling request gets the fixed reply; the model is not asked (FR-48, G16).
        answer = fixed(RULING_REPLY);
        kind = 'ruling';
      } else {
        // 3: the student's own chunks most like the question, optionally in one topic (FR-71).
        const chunks = await retrieval.findRelevant({ userId, workspaceId, topicId }, question, { limit: TUTOR_CHUNKS });
        if (!chunks.length) {
          // 4: nothing relevant — say so rather than answer from elsewhere (FR-68).
          answer = fixed(NOT_COVERED_REPLY);
          kind = 'not_covered';
        } else {
          const history = await this.recentTurns(userId, workspaceId);
          // 5–8: the tutor answers from the chunks; every streamed segment is checked by the Guard.
          const streamed = await relay(agents.tutor.runStreamParts({ data: { question, chunks: chunks.map(toContext), history }, context: { chunks }, signal }), send);
          if (signal?.aborted) return;
          const end = streamed.end && typeof streamed.end === 'object' ? (streamed.end as StreamEnd) : null;
          if (!end || !end.covered || end.ungrounded || !streamed.answer.ar.length) {
            // Not covered, or an answer that cites none of the material (Guard check 4b): the fixed reply replaces it.
            answer = split(NOT_COVERED_REPLY);
            kind = 'not_covered';
          } else {
            answer = streamed.answer;
            kind = 'answer';
            const byId = new Map(chunks.map((c) => [c.id, c]));
            citations = end.citations.flatMap((id) => {
              const c = byId.get(id);
              return c ? [{ chunkId: c.id, topicId: c.topicId, location: locationOf(c) }] : [];
            });
          }
        }
      }

      // 9: the exchange is kept (FR-70).
      const client = await pool.connect();
      try {
        await client.query('begin');
        const q = await client.query<ChatMessage>(
          `insert into public.chat_messages (user_id, workspace_id, role, content, scope_topic_id) values ($1, $2, 'student', $3, $4)
           returning id, role, content ->> 'question' as question, citations, scope_topic_id as "scopeTopicId", created_at as "createdAt"`,
          [userId, workspaceId, JSON.stringify({ question }), topicId],
        );
        const a = await client.query<ChatMessage>(
          `insert into public.chat_messages (user_id, workspace_id, role, content, citations, scope_topic_id, created_at) values ($1, $2, 'tutor', $3, $4, $5, now() + interval '1 millisecond')
           returning id, role, content -> 'answer' as answer, content ->> 'kind' as kind, citations, scope_topic_id as "scopeTopicId", created_at as "createdAt"`,
          [userId, workspaceId, JSON.stringify({ answer, kind }), JSON.stringify(citations), topicId],
        );
        await client.query('commit');
        const result: ChatEnd = { question: q.rows[0]!, reply: a.rows[0]! };
        send('end', result);
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },

    /** The conversation of a course, oldest first (FR-70). */
    async history(userId: string, workspaceId: string, limit = 60): Promise<ChatMessage[] | null> {
      if (!(await ownsWorkspace(userId, workspaceId))) return null;
      const r = await pool.query<ChatMessage>(
        `select * from (
           select id, role, content ->> 'question' as question, content -> 'answer' as answer, content ->> 'kind' as kind, citations,
                  scope_topic_id as "scopeTopicId", created_at as "createdAt"
             from public.chat_messages where workspace_id = $1 and user_id = $2 order by created_at desc limit $3) m
         order by "createdAt"`,
        [workspaceId, userId, limit],
      );
      return r.rows.map((m) => ({ ...m, question: m.question ?? undefined, answer: m.answer ?? undefined, kind: m.kind ?? undefined }));
    },

    async recentTurns(userId: string, workspaceId: string): Promise<TutorInput['history']> {
      const r = await pool.query<{ role: 'student' | 'tutor'; question: string | null; answer: BilingualText | null }>(
        `select role, content ->> 'question' as question, content -> 'answer' as answer from public.chat_messages
          where workspace_id = $1 and user_id = $2 order by created_at desc limit $3`,
        [workspaceId, userId, HISTORY_TURNS],
      );
      return r.rows.reverse().map((m) => ({ role: m.role, text: m.role === 'student' ? (m.question ?? '') : `${richTextToPlain(m.answer?.ar)} / ${richTextToPlain(m.answer?.en)}` }));
    },

    // ------------------------------------------------------------ Writing practice (Arch §9.5; FR-38..FR-44)

    async writingQuestions(userId: string, topicId: string): Promise<WritingQuestionSummary[] | null> {
      const t = await pool.query(`select 1 from public.topics where id = $1 and user_id = $2`, [topicId, userId]);
      if (t.rowCount !== 1) return null;
      return (
        await pool.query<WritingQuestionSummary>(
          `select w.id, w.prompt, count(a.id)::int as attempts, max(a.submitted_at) as "lastSubmittedAt"
             from public.writing_questions w left join public.writing_attempts a on a.writing_question_id = w.id
            where w.topic_id = $1 and w.user_id = $2 group by w.id order by w.created_at`,
          [topicId, userId],
        )
      ).rows;
    },

    async writingQuestion(userId: string, questionId: string): Promise<WritingQuestionDetail | null> {
      const q = await pool.query<Omit<WritingQuestionDetail, 'attempts'>>(
        `select id, topic_id as "topicId", prompt, model_answer as "modelAnswer" from public.writing_questions where id = $1 and user_id = $2`,
        [questionId, userId],
      );
      if (!q.rows[0]) return null;
      const a = await pool.query<WritingAttempt>(
        `select id, answer, language_feedback as "languageFeedback", content_feedback as "contentFeedback", improvement,
                previous_attempt_id as "previousAttemptId", submitted_at as "submittedAt"
           from public.writing_attempts where writing_question_id = $1 and user_id = $2 order by submitted_at`,
        [questionId, userId],
      );
      return { ...q.rows[0], attempts: a.rows };
    },

    /** FR-39..FR-44: evaluates an answer against the material and keeps the attempt. */
    async submitWriting(userId: string, questionId: string, answer: string): Promise<WritingAttempt> {
      const q = await pool.query<{ workspaceId: string; topicId: string; prompt: RichText; modelAnswer: RichText }>(
        `select workspace_id as "workspaceId", topic_id as "topicId", prompt, model_answer as "modelAnswer" from public.writing_questions where id = $1 and user_id = $2`,
        [questionId, userId],
      );
      const question = q.rows[0];
      if (!question) throw new OnDemandError('not_found', 'question not found');
      const prompt = richTextToPlain(question.prompt);
      const scope: Scope = { userId, workspaceId: question.workspaceId, topicId: question.topicId };
      // The material relevant to the question: in its topic first, then anywhere in the course.
      const inTopic = await retrieval.findRelevant(scope, prompt, { limit: TUTOR_CHUNKS, minSimilarity: -1 });
      const elsewhere = await retrieval.findRelevant({ ...scope, topicId: null }, prompt, { limit: 3 });
      const chunks = [...inTopic, ...elsewhere.filter((e) => !inTopic.some((i) => i.id === e.id))];
      const prev = await pool.query<{ id: string; answer: string; language: RichText; content: RichText }>(
        `select id, answer, language_feedback -> 'summaryEn' as language, content_feedback -> 'summaryEn' as content
           from public.writing_attempts where writing_question_id = $1 and user_id = $2 order by submitted_at desc limit 1`,
        [questionId, userId],
      );
      const previous = prev.rows[0];
      let result: AgentResult<Evaluation>;
      try {
        result = await agents.evaluator.run({
          data: {
            question: prompt,
            modelAnswer: richTextToPlain(question.modelAnswer),
            material: chunks.map(toContext),
            answer,
            previous: previous ? { answer: previous.answer, languageSummary: richTextToPlain(previous.language), contentSummary: richTextToPlain(previous.content) } : null,
          },
          context: { chunks },
        });
      } catch (err) {
        if (err instanceof AgentFailed) throw new OnDemandError('internal', err.message);
        throw err;
      }
      if (result.status !== 'ok') throw new OnDemandError('internal', `guard returned ${result.status}`);
      const e = result.output;
      const saved = await pool.query<WritingAttempt>(
        `insert into public.writing_attempts (user_id, workspace_id, writing_question_id, previous_attempt_id, answer, language_feedback, content_feedback, improvement)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning id, answer, language_feedback as "languageFeedback", content_feedback as "contentFeedback", improvement,
                   previous_attempt_id as "previousAttemptId", submitted_at as "submittedAt"`,
        [userId, question.workspaceId, questionId, previous?.id ?? null, answer, JSON.stringify(e.language), JSON.stringify(e.content), e.improvement ? JSON.stringify(e.improvement) : null],
      );
      return saved.rows[0]!;
    },
  };
}

export type OnDemandService = ReturnType<typeof createOnDemandService>;
