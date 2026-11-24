import type { StreamPart } from '@muaeen/shared';
import type { StreamEnd } from '../guard/guardStream';
import { chunkLabel, type RetrievedChunk } from '../services/retrieval/retrievalService';
import { BaseAgent, type AgentInput } from './agent';
import { type ContextChunk, listChunks, streamed } from './onDemandShared';

// ---------------------------------------------------------------- Tutor (FR-66..FR-70)

export interface TutorInput {
  question: string;
  chunks: ContextChunk[];
  /** Recent turns, oldest first (FR-70). */
  history: Array<{ role: 'student' | 'tutor'; text: string }>;
}

export class TutorAgent extends BaseAgent<TutorInput, unknown> {
  protected readonly name = 'tutor' as const;
  protected readonly mode = 'onDemand' as const;
  protected readonly template = { name: 'tutor', version: 1 };
  protected readonly schema = streamed;
  protected promptVariables({ data }: AgentInput<TutorInput>) {
    return {
      question: data.question,
      chunks: listChunks(data.chunks),
      history: data.history.length ? data.history.map((h) => `${h.role === 'student' ? 'Student' : 'Tutor'}: ${h.text}`).join('\n') : '(this is the first question)',
    };
  }

  /**
   * 11: answer(question, chunks, history) of the Ask-the-tutor sequence diagram → 12: the
   * draft, streamed part by part; every part has already passed the Guard's streaming check.
   */
  answer(question: string, chunks: RetrievedChunk[], history: TutorInput['history'], signal?: AbortSignal): AsyncGenerator<{ parts: StreamPart[] } | { end: StreamEnd | 'ruling' }> {
    const context = chunks.map((c) => ({ id: c.id, label: chunkLabel(c), content: c.content }));
    return this.runStreamParts({ data: { question, chunks: context, history }, context: { chunks }, signal });
  }
}
