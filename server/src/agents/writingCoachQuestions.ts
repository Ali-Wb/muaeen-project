import { z } from 'zod';
import type { Depth } from '@muaeen/shared';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { BaseAgent, type AgentInput } from './agent';
import { agentRichText } from './schemas';
import { type DepthMaterial, material, hasText } from './batchShared';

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
