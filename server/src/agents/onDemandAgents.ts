import { z } from 'zod';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { BaseAgent, type AgentInput } from './agent';
import { agentRichText } from './schemas';

/**
 * The on-demand agents (Arch §5.3, §9.3–9.5). They run in the API process when
 * the student acts. The Simplifier and the Tutor stream plain text with
 * markers that the Guard's streaming mode checks segment by segment
 * (BaseAgent.runStreamParts); the Writing Coach's evaluation is one checked
 * JSON answer (BaseAgent.run). Prompts: server/prompts/<agent>/.
 */

/** A chunk of the student's material as an agent sees it. */
export interface ContextChunk {
  id: string;
  /** "lecture.pdf, page 3" */
  label: string;
  content: string;
}

const listChunks = (chunks: ContextChunk[]) => chunks.map((c) => `[chunk ${c.id}] (${c.label})\n${c.content}`).join('\n\n') || '(none)';
const streamed = z.unknown();

// ---------------------------------------------------------------- Simplifier (FR-27, FR-28, FR-30)

export interface SimplifierInput {
  passage: string;
  place: string;
  context: ContextChunk[];
}

export class Simplifier extends BaseAgent<SimplifierInput, unknown> {
  protected readonly name = 'simplifier' as const;
  protected readonly mode = 'onDemand' as const;
  protected readonly template = { name: 'simplifier', version: 1 };
  protected readonly schema = streamed;
  protected promptVariables({ data }: AgentInput<SimplifierInput>) {
    const words = data.passage.split(/\s+/u).length;
    return {
      passage: data.passage,
      place: data.place || 'place not known',
      context: listChunks(data.context),
      length: words <= 40 ? 'Two to four sentences.' : words <= 150 ? 'One short paragraph.' : 'One or two paragraphs.',
    };
  }
}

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

// ---------------------------------------------------------------- Writing Coach, evaluation mode (FR-40..FR-44)

export interface EvaluationInput {
  question: string;
  modelAnswer: string;
  material: ContextChunk[];
  answer: string;
  previous: { answer: string; languageSummary: string; contentSummary: string } | null;
}

const correction = z.strictObject({
  kind: z.enum(['grammar', 'spelling', 'style']),
  original: z.string().trim().min(1).max(300),
  suggestion: agentRichText,
  explanationAr: agentRichText,
  explanationEn: agentRichText,
});
const point = z.strictObject({ verdict: z.enum(['correct', 'missing', 'incorrect']), point: agentRichText, explanationAr: agentRichText, explanationEn: agentRichText });
const twoSummaries = { summaryAr: agentRichText, summaryEn: agentRichText };

export const evaluationSchema = z.strictObject({
  language: z.strictObject({ ...twoSummaries, corrections: z.array(correction).max(12) }),
  content: z.strictObject({ ...twoSummaries, points: z.array(point).min(1).max(12) }),
  improvement: z.strictObject(twoSummaries).nullable(),
});
export type Evaluation = z.infer<typeof evaluationSchema>;

const hasLang = (blocks: Array<{ type: string; lang?: string }>, lang: 'ar' | 'en') => blocks.some((b) => b.type === 'text' && b.lang === lang);
const squash = (s: string) => s.replace(/\s+/gu, ' ').trim();

export class WritingCoachEvaluator extends BaseAgent<EvaluationInput, Evaluation> {
  protected readonly name = 'writing_coach' as const;
  protected readonly mode = 'onDemand' as const;
  protected readonly template = { name: 'writing_coach/evaluate', version: 1 };
  protected readonly schema = evaluationSchema;
  protected promptVariables({ data }: AgentInput<EvaluationInput>) {
    return {
      question: data.question,
      modelAnswer: data.modelAnswer,
      material: listChunks(data.material),
      answer: data.answer,
      previous: data.previous
        ? `\nThe student's previous attempt at this question (FR-44):\n<<<\n${data.previous.answer}\n>>>\nFeedback it received — language: ${data.previous.languageSummary}\ncontent: ${data.previous.contentSummary}\n`
        : '',
    };
  }
  /**
   * Both explanations of every correction and point (FR-41); corrections quote
   * the student's own words (a correction of words that are not there is
   * dropped); improvement given exactly when there was a previous attempt (FR-44).
   */
  protected override validate(raw: string, input: AgentInput<EvaluationInput>): Evaluation {
    const out = super.validate(raw, input);
    const answer = squash(input.data.answer);
    for (const part of [out.language, out.content]) {
      if (!hasLang(part.summaryAr, 'ar') || !hasLang(part.summaryEn, 'en')) throw new SchemaViolation('each summary needs simplified Arabic (lang "ar") and English (lang "en")');
    }
    for (const [i, x] of [...out.language.corrections, ...out.content.points].entries()) {
      if (!hasLang(x.explanationAr, 'ar') || !hasLang(x.explanationEn, 'en')) throw new SchemaViolation(`item ${i + 1}: explain it in simplified Arabic and in English`);
    }
    out.language.corrections = out.language.corrections.filter((c) => answer.includes(squash(c.original)));
    if (input.data.previous && !out.improvement) throw new SchemaViolation('"improvement" is required: there was a previous attempt');
    if (!input.data.previous) out.improvement = null;
    return out;
  }
}
