import { appendBlocks, type BilingualText, type RichText, type StreamPart } from '@muaeen/shared';
import type { TutorAgent } from '../agents/tutor';
import type { Database } from '../data/database';
import type { CheckedAnswer, IntegrityGuard, TutorDraft } from '../guard/integrityGuard';
import type { StreamEnd } from '../guard/guardStream';
import { NOT_COVERED_REPLY, RULING_REPLY } from '../guard/rulings';
import type { RetrievalService } from './retrieval/retrievalService';

export type Send = (event: 'part' | 'end' | 'error', data: unknown) => void;

/** FR-70: recent turns given to the tutor. */
export const HISTORY_TURNS = 6;
/** Chunks given to the tutor as related material. */
export const TUTOR_CHUNKS = 6;

const split = (r: RichText): BilingualText => ({ ar: r.filter((b) => b.type !== 'text' || b.lang === 'ar'), en: r.filter((b) => b.type === 'text' && b.lang === 'en') });

export interface ChatQuestion {
  userId: string;
  workspaceId: string;
  topicId: string | null;
  question: string;
}

/**
 * "api : Server" of the Ask-the-tutor sequence diagram (UML Figure 3): handles
 * 2: POST /chat(question) with the diagram's messages in the diagram's order.
 * Nothing reaches the student before the Guard has passed it (Arch §9.4).
 */
export class Server {
  constructor(
    private readonly guard: IntegrityGuard,
    private readonly retrieval: RetrievalService,
    private readonly tutor: Pick<TutorAgent, 'answer'>,
    private readonly db: Database,
    private readonly history: (userId: string, workspaceId: string) => Promise<Parameters<TutorAgent['answer']>[2]>,
  ) {}

  async postChat(q: ChatQuestion, send: Send, signal?: AbortSignal): Promise<void> {
    let checkedAnswer: CheckedAnswer;
    if (await this.guard.isRulingRequest(q.question)) {
      // 3–5: a personal ruling request gets the fixed reply; the model is not asked (FR-48, G16).
      checkedAnswer = { answer: this.fixedReply(RULING_REPLY, send), kind: 'ruling', citations: [] };
    } else {
      // 6–9: the student's own chunks most like the question, optionally in one topic (FR-71).
      const chunks = await this.retrieval.findRelevant({ userId: q.userId, workspaceId: q.workspaceId, topicId: q.topicId }, q.question, { limit: TUTOR_CHUNKS });
      if (!chunks.length) {
        // 10: nothing relevant — say so rather than answer from elsewhere (FR-68).
        checkedAnswer = { answer: this.fixedReply(NOT_COVERED_REPLY, send), kind: 'not_covered', citations: [] };
      } else {
        // 11–12: the tutor's draft, streamed to the student as each part passes the Guard (18).
        const history = await this.history(q.userId, q.workspaceId);
        const draft: TutorDraft = { ...(await this.stream(this.tutor.answer(q.question, chunks, history, signal), send)), chunks };
        if (signal?.aborted) return;
        // 13–16: the whole answer is checked.
        checkedAnswer = await this.guard.check(draft);
      }
    }
    // 17: the exchange is kept (FR-70), then the client receives it with its citations.
    const saved = await this.db.save({ userId: q.userId, workspaceId: q.workspaceId, topicId: q.topicId, question: q.question, ...checkedAnswer });
    send('end', saved);
  }

  /** 18: stream(answer, citations) — each checked part goes to the client as it is produced. */
  private async stream(parts: AsyncGenerator<{ parts: StreamPart[] } | { end: StreamEnd | 'ruling' }>, send: Send): Promise<Omit<TutorDraft, 'chunks'>> {
    const answer: BilingualText = { ar: [], en: [] };
    let end: TutorDraft['end'] = null;
    for await (const ev of parts) {
      if ('parts' in ev) {
        for (const part of ev.parts) {
          answer[part.section] = appendBlocks(answer[part.section], part.blocks);
          send('part', part);
        }
      } else end = ev.end;
    }
    return { answer, end };
  }

  private fixedReply(reply: RichText, send: Send): BilingualText {
    const b = split(reply);
    send('part', { section: 'ar', blocks: b.ar });
    send('part', { section: 'en', blocks: b.en });
    return b;
  }
}
