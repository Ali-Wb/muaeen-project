import { z } from 'zod';

/**
 * Zod schemas shared by the agents. Agents may output only text, verse_ref and
 * source_quote blocks (G4); 'verse' and 'quote' are rejected by the Guard.
 * No other field in an agent's output may be called "type", so the Guard can
 * recognise RichText arrays wherever they appear.
 */
export const textBlock = z.strictObject({ type: z.literal('text'), lang: z.enum(['ar', 'en']), text: z.string().min(1) });
export const verseRefBlock = z
  .strictObject({ type: z.literal('verse_ref'), surah: z.int().min(1).max(114), ayahFrom: z.int().min(1).max(286), ayahTo: z.int().min(1).max(286) })
  .refine((b) => b.ayahTo >= b.ayahFrom, 'ayahTo must be >= ayahFrom');
export const sourceQuoteBlock = z.strictObject({ type: z.literal('source_quote'), chunkId: z.string().min(1), start: z.int().min(0), end: z.int().min(1) });

export const agentRichText = z.array(z.union([textBlock, verseRefBlock, sourceQuoteBlock])).min(1);

/** Text in simplified Arabic (blocks in 'ar', verse refs and quotes allowed). */
export const arabicRichText = agentRichText;
/** Text in English. */
export const englishRichText = agentRichText;
