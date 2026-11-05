import { z } from 'zod';
import type { HoursPerWeekday, StudyConfig } from '@muaeen/shared';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { BaseAgent, type AgentInput } from './agent';
import { agentRichText } from './schemas';

/**
 * The batch agents of a processing run (Arch §5.3, Figure 4). Each is its own
 * class behind the common interface (NFR-31); BaseAgent sends every output
 * through the Content Integrity Guard. Their prompts are in server/prompts/.
 */

export interface TopicMaterial {
  topicId: string;
  title: string;
  chunks: Array<{ id: string; content: string }>;
}

const material = (t: TopicMaterial) => t.chunks.map((c) => `[chunk ${c.id}]\n${c.content}`).join('\n\n');

// ---------------------------------------------------------------- Structure Extractor (FR-59)

export interface StructureInput {
  existingTopics: Array<{ id: string; title: string; parentId: string | null }>;
  chunks: Array<{ id: string; fileName: string; location: string; preview: string }>;
}

export const structureSchema = z.strictObject({
  topics: z
    .array(
      z.strictObject({
        key: z.string().min(1),
        title: z.string().trim().min(1).max(200),
        parentKey: z.string().min(1).nullable(),
        estimatedMinutes: z.int().min(1).max(600),
        chunkIds: z.array(z.string()),
      }),
    )
    .min(1),
});
export type StructureOutput = z.infer<typeof structureSchema>;

export class StructureExtractor extends BaseAgent<StructureInput, StructureOutput> {
  protected readonly name = 'structure_extractor' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'structure_extractor', version: 1 };
  protected readonly schema = structureSchema;
  protected promptVariables({ data }: AgentInput<StructureInput>) {
    return {
      existingTopics: data.existingTopics.length ? data.existingTopics.map((t) => `${t.id}: ${t.title}${t.parentId ? ` (in ${t.parentId})` : ''}`).join('\n') : '(none yet)',
      chunks: data.chunks.map((c) => `chunk ${c.id} (${c.fileName}, ${c.location}): ${c.preview}`).join('\n'),
    };
  }
  /** Every listed chunk must be placed, and only listed chunks; parents must exist (retry on violation, FR-61). */
  protected override validate(raw: string, input: AgentInput<StructureInput>): StructureOutput {
    const out = super.validate(raw, input);
    const keys = new Set(out.topics.map((t) => t.key));
    for (const t of out.topics) if (t.parentKey && !keys.has(t.parentKey)) throw new SchemaViolation(`parentKey ${t.parentKey} is not a topic key`);
    return out;
  }
}

// ---------------------------------------------------------------- Summariser (FR-29)

export const summarySchema = z.strictObject({
  summarySimplifiedAr: agentRichText,
  summaryEn: agentRichText,
  keyConcepts: z.array(z.strictObject({ term: z.string().min(1), simplifiedAr: agentRichText, en: agentRichText })),
});

export class Summariser extends BaseAgent<TopicMaterial, z.infer<typeof summarySchema>> {
  protected readonly name = 'summariser' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'summariser', version: 1 };
  protected readonly schema = summarySchema;
  protected promptVariables({ data }: AgentInput<TopicMaterial>) {
    return { topic: data.title, material: material(data) };
  }
}

// ---------------------------------------------------------------- Terminology (FR-32..FR-36)

export const terminologySchema = z.strictObject({
  terms: z.array(z.strictObject({ term: z.string().trim().min(1).max(120), simplifiedAr: agentRichText, english: agentRichText, chunkId: z.string() })),
});

export class TerminologyAgent extends BaseAgent<TopicMaterial, z.infer<typeof terminologySchema>> {
  protected readonly name = 'terminology' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'terminology', version: 1 };
  protected readonly schema = terminologySchema;
  protected promptVariables({ data }: AgentInput<TopicMaterial>) {
    return { topic: data.title, material: material(data) };
  }
}

// ---------------------------------------------------------------- Study Planner (FR-60)

export interface PlannerInput {
  today: string;
  config: StudyConfig;
  topics: Array<{ id: string; title: string; estimatedMinutes: number; priority: string }>;
}

export const planSchema = z.strictObject({
  sessions: z.array(
    z.strictObject({
      date: z.iso.date(),
      minutes: z.int().min(5),
      topicIds: z.array(z.string()).min(1),
      activities: z.strictObject({ reading: z.int().min(0), video: z.int().min(0), practice: z.int().min(0) }),
    }),
  ),
});
export type PlanOutput = z.infer<typeof planSchema>;

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const weekdayOf = (iso: string): keyof HoursPerWeekday => WEEKDAY_KEYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]!;

/** G18: FR-60 checked in code. A violation counts as invalid output and is retried (FR-61). */
export function planViolations(plan: PlanOutput, input: PlannerInput): string[] {
  const problems: string[] = [];
  const known = new Set(input.topics.map((t) => t.id));
  const perDay = new Map<string, number>();
  for (const s of plan.sessions) {
    if (s.date < input.today) problems.push(`session on ${s.date} is before today (${input.today})`);
    if (input.config.examDate && s.date > input.config.examDate) problems.push(`session on ${s.date} is after the exam date ${input.config.examDate}`);
    if (s.activities.reading + s.activities.video + s.activities.practice !== s.minutes) problems.push(`activities of ${s.date} do not add up to ${s.minutes}`);
    for (const id of s.topicIds) if (!known.has(id)) problems.push(`unknown topic id ${id}`);
    perDay.set(s.date, (perDay.get(s.date) ?? 0) + s.minutes);
  }
  for (const [date, minutes] of perDay) {
    const allowed = Math.round(input.config.hoursPerWeekday[weekdayOf(date)] * 60);
    if (minutes > allowed) problems.push(`${minutes} minutes planned on ${date}, only ${allowed} available`);
  }
  return problems;
}

export class StudyPlanner extends BaseAgent<PlannerInput, PlanOutput> {
  protected readonly name = 'study_planner' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'study_planner', version: 1 };
  protected readonly schema = planSchema;
  protected promptVariables({ data }: AgentInput<PlannerInput>) {
    return {
      today: data.today,
      examDate: data.config.examDate ?? 'not set (plan four weeks)',
      hours: JSON.stringify(data.config.hoursPerWeekday),
      depth: data.config.depth,
      learningStyle: data.config.learningStyle,
      topics: data.topics.map((t) => `${t.id} | ${t.title} | ${t.estimatedMinutes} | ${t.priority}`).join('\n'),
    };
  }
  protected override validate(raw: string, input: AgentInput<PlannerInput>): PlanOutput {
    const plan = super.validate(raw, input);
    const problems = planViolations(plan, input.data);
    if (problems.length) throw new SchemaViolation(`The plan breaks the rules: ${problems.slice(0, 10).join('; ')}`);
    return plan;
  }
}

// ---------------------------------------------------------------- Resource Finder (FR-64, FR-65)

export interface ResourceInput {
  title: string;
  results: Array<{ kind: 'video' | 'article'; title: string; url: string; language: 'ar' | 'en'; provider: 'youtube' | 'tavily' }>;
}

export const resourcesSchema = z.strictObject({
  resources: z.array(
    z.strictObject({ kind: z.enum(['video', 'article']), title: z.string().min(1), url: z.url(), language: z.enum(['ar', 'en']), relevance: z.number().min(0).max(1) }),
  ),
});

export class ResourceFinder extends BaseAgent<ResourceInput, z.infer<typeof resourcesSchema>> {
  protected readonly name = 'resource_finder' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'resource_finder', version: 1 };
  protected readonly schema = resourcesSchema;
  protected promptVariables({ data }: AgentInput<ResourceInput>) {
    return { topic: data.title, results: data.results.map((r) => `${r.kind} | ${r.language} | ${r.title} | ${r.url}`).join('\n') || '(no results)' };
  }
}

// ---------------------------------------------------------------- Quiz Generator (FR-72)

export const quizSchema = z.strictObject({
  questions: z
    .array(
      z
        .strictObject({
          kind: z.enum(['mcq', 'short_answer', 'flashcard']),
          prompt: agentRichText,
          options: z.array(agentRichText).min(2).max(6).optional(),
          correctIndex: z.int().min(0).optional(),
          answer: agentRichText.optional(),
          explanationAr: agentRichText,
          explanationEn: agentRichText,
        })
        .refine((q) => (q.kind === 'mcq' ? !!q.options && q.correctIndex !== undefined && q.correctIndex < q.options.length : !!q.answer), 'mcq needs options and correctIndex; others need answer'),
    )
    .min(1),
});

export class QuizGenerator extends BaseAgent<TopicMaterial & { depth: string }, z.infer<typeof quizSchema>> {
  protected readonly name = 'quiz_generator' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'quiz_generator', version: 1 };
  protected readonly schema = quizSchema;
  protected promptVariables({ data }: AgentInput<TopicMaterial & { depth: string }>) {
    return { topic: data.title, depth: data.depth, material: material(data) };
  }
}

// ---------------------------------------------------------------- Writing Coach, question mode (FR-38, FR-42)

export const writingQuestionsSchema = z.strictObject({
  questions: z.array(z.strictObject({ prompt: agentRichText, modelAnswer: agentRichText })).min(1),
});

export class WritingCoachQuestions extends BaseAgent<TopicMaterial, z.infer<typeof writingQuestionsSchema>> {
  protected readonly name = 'writing_coach' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'writing_coach', version: 1 };
  protected readonly schema = writingQuestionsSchema;
  protected promptVariables({ data }: AgentInput<TopicMaterial>) {
    return { topic: data.title, material: material(data) };
  }
}
