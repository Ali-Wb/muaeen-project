import { z } from 'zod';
import type { Depth } from '@muaeen/shared';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { BaseAgent, type AgentInput } from './agent';
import { agentRichText } from './schemas';
import { type DepthMaterial, material, DEPTH_WORDS, hasText } from './batchShared';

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
