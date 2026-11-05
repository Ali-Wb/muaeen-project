import { z } from 'zod';
import type { Depth, LearningStyle } from '@muaeen/shared';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { normaliseArabic, normalisedWords } from '../guard/arabicNormalise';
import { planViolations, type PlanFrame, type PlanTopic } from '../services/planning/planningService';
import { BaseAgent, type AgentInput } from './agent';
import { agentRichText } from './schemas';

/**
 * The batch agents of a processing run (Arch §5.3, Figure 4). Each is its own
 * class behind the common interface (NFR-31); BaseAgent sends every output
 * through the Content Integrity Guard. Their prompts are in server/prompts/
 * (NFR-33) and their models come from configuration (NFR-32, DECISIONS.md D4).
 * Rules a schema cannot express are checked in code here (FR-61): a broken rule
 * is invalid output and the model is asked again.
 */

export interface TopicMaterial {
  topicId: string;
  title: string;
  chunks: Array<{ id: string; content: string }>;
}

export type DepthMaterial = TopicMaterial & { depth: Depth };

const material = (t: TopicMaterial) => t.chunks.map((c) => `[chunk ${c.id}]\n${c.content}`).join('\n\n');

const DEPTH_WORDS: Record<Depth, string> = {
  quick_review: 'quick review (the essentials only)',
  standard: 'standard',
  deep: 'deep study (every point the material makes, with its evidence)',
};

const hasText = (blocks: Array<{ type: string; lang?: string }>, lang: 'ar' | 'en') => blocks.some((b) => b.type === 'text' && b.lang === lang);

// ---------------------------------------------------------------- Structure Extractor (FR-59, G5)

/**
 * One batch of a course's material. Topics and chunks are given short aliases
 * (t1, c1, …) so the model never has to copy long ids, and a mistyped id is
 * detected. services/orchestrator/structure.ts splits a large course into
 * batches and merges the answers (NFR-6).
 */
export interface StructureInput {
  /** Topics already known: from the database, and found in earlier batches of this run. */
  topics: Array<{ alias: string; title: string; parentAlias: string | null }>;
  chunks: Array<{ alias: string; fileName: string; location: string; preview: string; currentTopic: string | null }>;
}

export const structureSchema = z.strictObject({
  topics: z.array(
    z.strictObject({
      key: z.string().min(1),
      title: z.string().trim().min(1).max(200),
      parentKey: z.string().min(1).nullable(),
      estimatedMinutes: z.int().min(0).max(600),
      chunks: z.array(z.string()),
    }),
  ),
});
export type StructureOutput = z.infer<typeof structureSchema>;

export class StructureExtractor extends BaseAgent<StructureInput, StructureOutput> {
  protected readonly name = 'structure_extractor' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'structure_extractor', version: 2 };
  protected readonly schema = structureSchema;
  protected promptVariables({ data }: AgentInput<StructureInput>) {
    return {
      topics: data.topics.length ? data.topics.map((t) => `${t.alias}: ${t.title}${t.parentAlias ? ` (in ${t.parentAlias})` : ''}`).join('\n') : '(none yet)',
      chunks: data.chunks.map((c) => `${c.alias} (${c.fileName}, ${c.location})${c.currentTopic ? ` [now in ${c.currentTopic}]` : ''}: ${c.preview}`).join('\n'),
    };
  }
  /**
   * Keys are known topic aliases or "new:…"; chunks are aliases of this batch,
   * each in one topic at most (a repeat is dropped); parents exist; no cycles.
   */
  protected override validate(raw: string, input: AgentInput<StructureInput>): StructureOutput {
    const out = super.validate(raw, input);
    const known = new Set(input.data.topics.map((t) => t.alias));
    const batch = new Set(input.data.chunks.map((c) => c.alias));
    const keys = new Set<string>();
    const placed = new Set<string>();
    for (const t of out.topics) {
      if (!known.has(t.key) && !/^new:[\w-]+$/u.test(t.key)) throw new SchemaViolation(`topic key "${t.key}" is neither a listed topic nor "new:<number>"`);
      if (keys.has(t.key)) throw new SchemaViolation(`topic key "${t.key}" is used twice`);
      keys.add(t.key);
      const unknown = t.chunks.filter((c) => !batch.has(c));
      if (unknown.length) throw new SchemaViolation(`unknown chunk ids ${unknown.slice(0, 5).join(', ')}: use only the chunk ids listed`);
      t.chunks = t.chunks.filter((c) => !placed.has(c) && placed.add(c));
    }
    const parentOf = new Map(out.topics.map((t) => [t.key, t.parentKey]));
    for (const t of input.data.topics) if (!parentOf.has(t.alias)) parentOf.set(t.alias, t.parentAlias);
    for (const t of out.topics) {
      if (t.parentKey && !keys.has(t.parentKey) && !known.has(t.parentKey)) throw new SchemaViolation(`parentKey ${t.parentKey} is not a topic`);
      const seen = new Set([t.key]);
      for (let p = t.parentKey; p; p = parentOf.get(p) ?? null) {
        if (seen.has(p)) throw new SchemaViolation(`topic ${t.key} is inside itself`);
        seen.add(p);
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------- Summariser (FR-29, FR-30, FR-53)

export const summarySchema = z.strictObject({
  summarySimplifiedAr: agentRichText,
  summaryEn: agentRichText,
  keyConcepts: z.array(z.strictObject({ term: z.string().trim().min(1).max(120), simplifiedAr: agentRichText, en: agentRichText })).min(1).max(15),
});

const SUMMARY_LENGTH: Record<Depth, string> = {
  quick_review: 'about 60 to 120 words in each language, and the 3 to 5 most important key concepts',
  standard: 'about 120 to 250 words in each language, and 4 to 8 key concepts',
  deep: 'about 250 to 450 words in each language, and 6 to 12 key concepts',
};

export class Summariser extends BaseAgent<DepthMaterial, z.infer<typeof summarySchema>> {
  protected readonly name = 'summariser' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'summariser', version: 2 };
  protected readonly schema = summarySchema;
  protected promptVariables({ data }: AgentInput<DepthMaterial>) {
    return { topic: data.title, depth: DEPTH_WORDS[data.depth], length: SUMMARY_LENGTH[data.depth], material: material(data) };
  }
  protected override validate(raw: string, input: AgentInput<DepthMaterial>) {
    const out = super.validate(raw, input);
    if (!hasText(out.summarySimplifiedAr, 'ar')) throw new SchemaViolation('summarySimplifiedAr must contain Arabic text blocks (lang "ar")');
    if (!hasText(out.summaryEn, 'en')) throw new SchemaViolation('summaryEn must contain English text blocks (lang "en")');
    for (const k of out.keyConcepts) {
      if (!hasText(k.simplifiedAr, 'ar') || !hasText(k.en, 'en')) throw new SchemaViolation(`key concept "${k.term}" needs a simplified Arabic and an English explanation`);
    }
    return out;
  }
}

// ---------------------------------------------------------------- Terminology (FR-32..FR-34)

export type TermsInput = TopicMaterial & { knownTerms: string[] };

export const terminologySchema = z.strictObject({
  terms: z.array(z.strictObject({ term: z.string().trim().min(1).max(120), simplifiedAr: agentRichText, english: agentRichText, chunkId: z.string() })),
});

/**
 * The term exactly as the material writes it (with its tashkeel, FR-34), or
 * null when the material does not contain it.
 */
export function termInMaterial(term: string, content: string): string | null {
  const want = normaliseArabic(term).split(' ').filter(Boolean);
  if (!want.length) return content.includes(term.trim()) ? term.trim() : null; // a non-Arabic term
  const words = normalisedWords(content);
  for (let i = 0; i + want.length <= words.length; i++) {
    if (want.every((w, j) => words[i + j]!.word === w)) return content.slice(words[i]!.start, words[i + want.length - 1]!.end);
  }
  // Written with a joined prefix (بالطهارة, والقياس): keep the term as given.
  return ` ${normaliseArabic(content)} `.includes(want.join(' ')) ? term.trim() : null;
}

export class TerminologyAgent extends BaseAgent<TermsInput, z.infer<typeof terminologySchema>> {
  protected readonly name = 'terminology' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'terminology', version: 2 };
  protected readonly schema = terminologySchema;
  protected promptVariables({ data }: AgentInput<TermsInput>) {
    return { topic: data.title, knownTerms: data.knownTerms.length ? data.knownTerms.join('، ') : '(none)', material: material(data) };
  }
  /**
   * Each term must come from the chunk it names; it is stored as the material
   * writes it. Terms not found in the material, and terms already in the
   * course glossary, are left out.
   */
  protected override validate(raw: string, input: AgentInput<TermsInput>) {
    const out = super.validate(raw, input);
    const chunks = new Map(input.data.chunks.map((c) => [c.id, c.content]));
    const seen = new Set(input.data.knownTerms.map((t) => normaliseArabic(t) || t.trim().toLowerCase()));
    const terms: typeof out.terms = [];
    for (const t of out.terms) {
      const content = chunks.get(t.chunkId);
      if (content === undefined) throw new SchemaViolation(`term "${t.term}": chunkId ${t.chunkId} is not one of this topic's chunks`);
      if (!hasText(t.simplifiedAr, 'ar') || !hasText(t.english, 'en')) throw new SchemaViolation(`term "${t.term}" needs a simplified Arabic and an English explanation`);
      const exact = termInMaterial(t.term, content);
      if (!exact) continue;
      const key = normaliseArabic(exact) || exact.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      terms.push({ ...t, term: exact });
    }
    return { terms };
  }
}

// ---------------------------------------------------------------- Study Planner (FR-54, FR-55, FR-60, G18)

export interface PlannerInput {
  frame: PlanFrame;
  today: string;
  examDate: string | null;
  depth: Depth;
  learningStyle: LearningStyle;
  /** Every topic, for the checks (excluded and completed ones too). */
  topics: PlanTopic[];
}

export const planSchema = z.strictObject({
  sessions: z.array(
    z.strictObject({
      date: z.iso.date(),
      minutes: z.int().min(1),
      topicIds: z.array(z.string()).min(1),
      activities: z.strictObject({ reading: z.int().min(0), video: z.int().min(0), practice: z.int().min(0) }),
    }),
  ),
});
export type PlanOutput = z.infer<typeof planSchema>;

export class StudyPlanner extends BaseAgent<PlannerInput, PlanOutput> {
  protected readonly name = 'study_planner' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'study_planner', version: 2 };
  protected readonly schema = planSchema;
  protected promptVariables({ data }: AgentInput<PlannerInput>) {
    const f = data.frame;
    return {
      today: data.today,
      lastDay: f.lastDay,
      examDate: data.examDate ?? 'not set (the plan covers four weeks)',
      depth: DEPTH_WORDS[data.depth],
      learningStyle: data.learningStyle,
      days: f.days.filter((d) => d.minutes > 0).map((d) => `${d.date}: ${d.minutes}`).join('\n') || '(no free time)',
      topics: f.toSchedule.map((t) => `${t.id} | ${t.title} | ${t.minutes} | ${t.priority}`).join('\n'),
      leftOut: f.unscheduled.length ? f.unscheduled.map((t) => `${t.id} | ${t.title}`).join('\n') : '(none)',
    };
  }
  /** G18: the Planning service checks every rule; a violation is invalid output (FR-61). */
  protected override validate(raw: string, input: AgentInput<PlannerInput>): PlanOutput {
    const plan = super.validate(raw, input);
    const problems = planViolations(plan.sessions, input.data.frame, { today: input.data.today, learningStyle: input.data.learningStyle, topics: input.data.topics });
    if (problems.length) throw new SchemaViolation(`The plan breaks the rules: ${problems.slice(0, 12).join('; ')}`);
    return plan;
  }
}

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

// ---------------------------------------------------------------- Writing Coach, question mode (FR-38, FR-42)

const WRITING_COUNT: Record<Depth, string> = { quick_review: '1 or 2', standard: '2 or 3', deep: '3 to 5' };

export const writingQuestionsSchema = z.strictObject({
  questions: z.array(z.strictObject({ prompt: agentRichText, modelAnswer: agentRichText })).min(1).max(6),
});

export class WritingCoachQuestions extends BaseAgent<DepthMaterial, z.infer<typeof writingQuestionsSchema>> {
  protected readonly name = 'writing_coach' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'writing_coach', version: 2 };
  protected readonly schema = writingQuestionsSchema;
  protected promptVariables({ data }: AgentInput<DepthMaterial>) {
    return { topic: data.title, count: WRITING_COUNT[data.depth], material: material(data) };
  }
  /** Questions and model answers are in Arabic (FR-39, FR-42). */
  protected override validate(raw: string, input: AgentInput<DepthMaterial>) {
    const out = super.validate(raw, input);
    for (const [i, q] of out.questions.entries()) {
      if (!hasText(q.prompt, 'ar')) throw new SchemaViolation(`question ${i + 1} must be written in Arabic (lang "ar")`);
      if (!hasText(q.modelAnswer, 'ar') || hasText(q.modelAnswer, 'en')) throw new SchemaViolation(`the model answer of question ${i + 1} must be in academic Arabic only`);
    }
    return out;
  }
}
