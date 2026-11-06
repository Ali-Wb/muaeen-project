import { BaseAgent, type AgentInput } from './agent';
import { type ContextChunk, listChunks, streamed } from './onDemandShared';

// ---------------------------------------------------------------- Tutor (FR-66..FR-70)

export interface TutorInput {
  question: string;
  chunks: ContextChunk[];
  /** Recent turns, oldest first (FR-70). */
  history: Array<{ role: 'student' | 'tutor'; text: string }>;
}

export class Tutor extends BaseAgent<TutorInput, unknown> {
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
}
