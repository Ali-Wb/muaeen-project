import { z } from 'zod';
import type { Depth } from '@muaeen/shared';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { BaseAgent, type AgentInput } from './agent';
import { agentRichText } from './schemas';
import { type DepthMaterial, material, DEPTH_WORDS, hasText } from './batchShared';

// ---------------------------------------------------------------- Quiz Generator (FR-72, G7)

const QUIZ_SIZE: Record<Depth, { mcq: number; short: number; cards: number; level: string }> = {
  quick_review: { mcq: 4, short: 1, cards: 3, level: 'basic recall of the main points' },
  standard: { mcq: 6, short: 2, cards: 4, level: 'understanding, not only recall' },
  deep: { mcq: 8, short: 4, cards: 6, level: 'understanding, comparison and application, including the evidence and the differences of opinion the material gives' },
};

export const quizSchema = z.strictObject({
  questions: z
    .array(
      z
        .strictObject({
          kind: z.enum(['mcq', 'short_answer', 'flashcard']),
          prompt: agentRichText,
          options: z.array(agentRichText).min(3).max(5).optional(),
          correctIndex: z.int().min(0).optional(),
          answer: agentRichText.optional(),
          explanationAr: agentRichText,
          explanationEn: agentRichText,
        })
        .refine((q) => (q.kind === 'mcq' ? !!q.options && q.correctIndex !== undefined && q.correctIndex < q.options.length : !!q.answer && !q.options), {
          error: 'an mcq needs 3-5 options and a correctIndex inside them; short_answer and flashcard need an answer and no options',
        }),
    )
    .min(3)
    .max(30),
});

export class QuizGenerator extends BaseAgent<DepthMaterial, z.infer<typeof quizSchema>> {
  protected readonly name = 'quiz_generator' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'quiz_generator', version: 2 };
  protected readonly schema = quizSchema;
  protected promptVariables({ data }: AgentInput<DepthMaterial>) {
    const n = QUIZ_SIZE[data.depth];
    return { topic: data.title, depth: DEPTH_WORDS[data.depth], level: n.level, mcq: String(n.mcq), short: String(n.short), cards: String(n.cards), material: material(data) };
  }
  /** Every kind is present (FR-72), explanations in both languages, MCQ options distinct. */
  protected override validate(raw: string, input: AgentInput<DepthMaterial>) {
    const out = super.validate(raw, input);
    for (const kind of ['mcq', 'short_answer', 'flashcard'] as const) {
      if (!out.questions.some((q) => q.kind === kind)) throw new SchemaViolation(`the quiz has no ${kind} question; include every kind`);
    }
    for (const [i, q] of out.questions.entries()) {
      if (!hasText(q.explanationAr, 'ar') || !hasText(q.explanationEn, 'en')) throw new SchemaViolation(`question ${i + 1} needs an explanation in simplified Arabic and in English`);
      if (q.options) {
        const texts = q.options.map((o) => JSON.stringify(o));
        if (new Set(texts).size !== texts.length) throw new SchemaViolation(`question ${i + 1} has two identical options`);
      }
    }
    return out;
  }
}
