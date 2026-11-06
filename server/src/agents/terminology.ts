import { z } from 'zod';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { normaliseArabic, normalisedWords } from '../guard/arabicNormalise';
import { BaseAgent, type AgentInput } from './agent';
import { agentRichText } from './schemas';
import { type TopicMaterial, material, hasText } from './batchShared';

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
