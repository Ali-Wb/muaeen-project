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

export const agentRichText = z.array(z.union([textBlock, verseRefBlock, sourceQuoteBlock])).min(1);
