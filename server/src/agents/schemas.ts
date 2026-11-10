import { z } from 'zod';

/**
 * Zod schemas shared by the agents. Agents may output only text, verse_ref and
 * source_quote blocks (G4); 'verse' and 'quote' are rejected by the Guard.
 * No other field in an agent's output may be called "type", so the Guard can
 * recognise RichText arrays wherever they appear.
 *
 * Objects are not strict: a field the schema does not name is dropped, never
 * shown (models, the free ones especially, add fields of their own, e.g.
 * "source_quotes" beside a model answer). Every named field is still required
 * and checked, and the Guard looks for forbidden blocks in the raw output
 * before this schema runs, so nothing unchecked can get through.
 */
export const textBlock = z.object({ type: z.literal('text'), lang: z.enum(['ar', 'en']), text: z.string().min(1) });
export const verseRefBlock = z
  .strictObject({ type: z.literal('verse_ref'), surah: z.int().min(1).max(114), ayahFrom: z.int().min(1).max(286), ayahTo: z.int().min(1).max(286) })
  .refine((b) => b.ayahTo >= b.ayahFrom, 'ayahTo must be >= ayahFrom');
export const sourceQuoteBlock = z.object({ type: z.literal('source_quote'), chunkId: z.string().min(1), start: z.int().min(0), end: z.int().min(1) });

const ARABIC_LETTER = /[\u0600-\u06FF]/u;
const langOf = (text: string): 'ar' | 'en' => (ARABIC_LETTER.test(text) ? 'ar' : 'en');

/**
 * Repairs slips that leave no doubt about what was meant, before the schema
 * checks the output (models, the free ones especially, make them in long
 * replies): plain text where blocks are expected, one block not in a list, a
 * text block whose sentence landed in "lang" or that has no "lang". Anything
 * else is still rejected and the model is asked again (FR-61).
 */
export function repairRichText(value: unknown): unknown {
  if (typeof value === 'string') return value.trim() ? [{ type: 'text', lang: langOf(value), text: value }] : value;
  const list = value && typeof value === 'object' && !Array.isArray(value) && 'type' in value ? [value] : value;
  if (!Array.isArray(list)) return list;
  return list.map((b: unknown) => {
    if (typeof b === 'string') return { type: 'text', lang: langOf(b), text: b };
    if (!b || typeof b !== 'object' || (b as { type?: unknown }).type !== 'text') return b;
    const block = b as { type: 'text'; lang?: unknown; text?: unknown };
    if (typeof block.text !== 'string' && typeof block.lang === 'string' && block.lang.length > 2) return { ...block, lang: langOf(block.lang), text: block.lang };
    if (typeof block.text === 'string' && block.lang !== 'ar' && block.lang !== 'en') return { ...block, lang: langOf(block.text) };
    return block;
  });
}

export const agentRichText = z.preprocess(repairRichText, z.array(z.union([textBlock, verseRefBlock, sourceQuoteBlock])).min(1));
