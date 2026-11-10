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

const questionSchema = z
        .object({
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
        });

export const quizSchema = z.object({ questions: z.array(questionSchema).min(3).max(30) });

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
const EXPLANATION_KEYS = ['explanationAr', 'explanationEn'] as const;

/**
 * Some models write each question's explanations as a separate item (all the
 * questions, then all the explanations, or alternating). When the reply has
 * exactly as many explanation-only items as questions without explanations,
 * they are joined again in order. Any other shape is left as it is.
 */
export function joinSplitExplanations(questions: unknown[]): unknown[] {
  const needs = questions.filter((q) => isObj(q) && q.prompt !== undefined && EXPLANATION_KEYS.every((k) => q[k] === undefined));
  const parts = questions.filter((q) => isObj(q) && q.prompt === undefined && EXPLANATION_KEYS.some((k) => q[k] !== undefined));
  if (!needs.length || needs.length !== parts.length) return questions;
  const joined = new Map(needs.map((q, i) => [q, { ...(q as Loose), ...Object.fromEntries(EXPLANATION_KEYS.map((k) => [k, (parts[i] as Loose)[k]])) }]));
  return questions.filter((q) => !parts.includes(q)).map((q) => joined.get(q) ?? q);
}

/** Why one question cannot be used, or null when it can. */
function questionProblem(q: unknown): string | null {
  const r = questionSchema.safeParse(q);
  if (!r.success) return z.prettifyError(r.error).replace(/\s+/gu, ' ');
  if (!hasText(r.data.explanationAr, 'ar') || !hasText(r.data.explanationEn, 'en')) return 'it needs an explanation in simplified Arabic and in English';
  if (r.data.options) {
    const texts = r.data.options.map((o) => JSON.stringify(o));
    if (new Set(texts).size !== texts.length) return 'it has two identical options';
  }
  return null;
}

export class QuizGenerator extends BaseAgent<DepthMaterial, z.infer<typeof quizSchema>> {
  protected readonly name = 'quiz_generator' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'quiz_generator', version: 2 };
  protected readonly schema = quizSchema;
  protected promptVariables({ data }: AgentInput<DepthMaterial>) {
    const n = QUIZ_SIZE[data.depth];
    return { topic: data.title, depth: DEPTH_WORDS[data.depth], level: n.level, mcq: String(n.mcq), short: String(n.short), cards: String(n.cards), material: material(data) };
  }
  /**
   * Every kind is present (FR-72), explanations in both languages, MCQ options
   * distinct. A long quiz often has one broken question; it is left out rather
   * than failing the whole quiz, as long as at least 3 good questions of every
   * kind remain. Otherwise the model is asked again with the reasons (FR-61).
   */
  protected override validate(raw: string, input: AgentInput<DepthMaterial>) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, ''));
    } catch {
      return super.validate(raw, input); // reports "not valid JSON"
    }
    const questions = parsed && typeof parsed === 'object' ? (parsed as { questions?: unknown }).questions : undefined;
    if (Array.isArray(questions)) {
      const all = joinSplitExplanations(questions);
      const problems = all.map(questionProblem);
      const kept = all.filter((_, i) => problems[i] === null);
      const kinds = new Set(kept.map((q) => (q as { kind: string }).kind));
      if (kept.length < 3 || kinds.size < 3) {
        const reasons = problems.map((p, i) => (p ? `question ${i + 1}: ${p}` : null)).filter(Boolean);
        for (const kind of ['mcq', 'short_answer', 'flashcard']) if (!kinds.has(kind)) reasons.push(`the quiz has no ${kind} question that can be used; include every kind`);
        throw new SchemaViolation(reasons.join('\n'));
      }
      parsed = { ...(parsed as object), questions: kept };
    }
    return this.deps.guard.validateSchema(parsed, this.schema);
  }
}
